// Dev-server routes of the asset jobs and of linked assets:
//   GET  /api/project/<id>/assets/linked/<asset>  the file of a linked asset (outside the project), with Range support
//   GET  /api/project/<id>/assets/jobs            the job that runs now, or null
//   POST /api/project/<id>/assets/jobs/cache      { ids?: string[], prune?: boolean }: pve assets cache
//   POST /api/project/<id>/assets/jobs/rebake     { id: string }: pve assets rebake
//   POST /api/project/<id>/assets/jobs/cancel     stops the job
// A job spawns the CLI with --progress-json (as the render route does) and sends each PROGRESS line to the page as
// the event `pve:asset-job`. One job runs at a time.
import { execSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import { readLibrary } from '@pve/core/versions';
import { assetPath } from '@pve/core/links';
import { REPO, projectDir } from '@pve/core/projects';
import { errorText, json, readBody, routeProject, type ApiHandler } from './api';

/** The URL of linked asset `asset` of project `id`. */
export const linkedUrl = (id: string, asset: string) => `/api/project/${encodeURIComponent(id)}/assets/linked/${encodeURIComponent(asset)}`;

const LINKED_ROUTE = /^\/api\/project\/([^/?#]*)\/assets\/linked\/([^/?#]+)(?:[?#].*)?$/;
const JOBS_ROUTE = /^\/api\/project(?:\/([^/?#]*))?\/assets\/jobs(?:\/(cache|rebake|cancel))?(?:[?#].*)?$/;

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.opus': 'audio/ogg',
};

interface AssetJob {
  proc: Bun.Subprocess<'ignore', 'pipe', 'pipe'>;
  project: string;
  kind: 'cache' | 'rebake';
  status: Record<string, unknown>;
}

export interface AssetJobsDeps {
  /** The project folder of an id (default projectDir). */
  dirOf?: (id: string) => string;
  /** The command that runs the CLI (default bun packages/cli/src/main.ts). */
  cli?: string[];
}

export function assetJobsApi(server: Pick<ViteDevServer, 'ws'>, deps: AssetJobsDeps = {}): ApiHandler {
  const dirOf = deps.dirOf ?? projectDir;
  const cli = deps.cli ?? ['bun', path.join(REPO, 'packages/cli/src/main.ts')];
  let job: AssetJob | null = null;
  const send = (data: Record<string, unknown>) => server.ws.send({ type: 'custom', event: 'pve:asset-job', data });

  return async (req, res, url) => {
    const lm = LINKED_ROUTE.exec(url);
    if (lm && (req.method === 'GET' || req.method === 'HEAD')) {
      const id = routeProject(lm[1]), assetId = decodeURIComponent(lm[2]!);
      const dir = dirOf(id);
      const a = readLibrary(dir).assets.find((x) => x.id === assetId && x.linked);
      const file = a ? assetPath(dir, a) : undefined;
      if (!file || !existsSync(file)) {
        json(res, { error: a ? `linked asset '${assetId}' has no file on this machine: pve assets relink --search <folder> -p ${id}` : `no linked asset '${assetId}'` }, 404);
        return true;
      }
      const size = statSync(file).size;
      res.setHeader('accept-ranges', 'bytes');
      res.setHeader('content-type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      let start = 0, end = size - 1;
      if (range && (range[1] || range[2])) {
        if (range[1]) {
          start = Number(range[1]);
          if (range[2]) end = Math.min(Number(range[2]), size - 1);
        } else start = Math.max(0, size - Number(range[2]));
        if (start > end || start >= size) {
          res.statusCode = 416;
          res.setHeader('content-range', `bytes */${size}`);
          res.end();
          return true;
        }
        res.statusCode = 206;
        res.setHeader('content-range', `bytes ${start}-${end}/${size}`);
      }
      res.setHeader('content-length', String(end - start + 1));
      if (req.method === 'HEAD' || size === 0) {
        res.end();
        return true;
      }
      createReadStream(file, { start, end }).pipe(res);
      return true;
    }

    const m = JOBS_ROUTE.exec(url);
    if (!m) return false;
    const id = routeProject(m[1]);
    const action = m[2];
    if (!id) {
      json(res, { error: 'project id required' }, 400);
      return true;
    }
    if (req.method === 'GET' && !action) {
      json(res, { job: job ? { project: job.project, kind: job.kind, status: job.status } : null });
      return true;
    }
    if (req.method !== 'POST' || !action) return false;
    if (action === 'cancel') {
      if (job) {
        try {
          if (process.platform === 'win32') execSync(`taskkill /PID ${job.proc.pid} /T /F`);
          else job.proc.kill(9);
        } catch {}
        send({ projectId: job.project, kind: job.kind, status: 'aborted' });
        job = null;
      }
      json(res, { ok: true });
      return true;
    }
    if (job) {
      json(res, { error: `an asset job (${job.kind} of ${job.project}) is running` }, 409);
      return true;
    }
    try {
      const raw = await readBody(req);
      const data = (raw ? JSON.parse(raw) : {}) as { ids?: string[]; prune?: boolean; id?: string };
      const args = [...cli, 'assets', action, '-p', id, '--progress-json'];
      if (action === 'cache') {
        args.push(...(data.ids ?? []));
        if (data.prune) args.push('--prune');
      } else {
        if (!data.id) {
          json(res, { error: 'rebake needs { id }' }, 400);
          return true;
        }
        args.push(data.id);
      }
      const proc = Bun.spawn(args, { cwd: REPO, stdout: 'pipe', stderr: 'pipe' });
      const kind = action as AssetJob['kind'];
      job = { proc, project: id, kind, status: { status: 'starting' } };
      void (async () => {
        let buf = '';
        const dec = new TextDecoder();
        const errText = new Response(proc.stderr).text();
        for await (const chunk of proc.stdout) {
          buf += dec.decode(chunk, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith('PROGRESS: ')) continue;
            try {
              const p = JSON.parse(t.slice('PROGRESS: '.length)) as Record<string, unknown>;
              if (job?.proc === proc) job.status = p;
              send({ projectId: id, kind, ...p });
            } catch {}
          }
        }
        const code = await proc.exited;
        const err = await errText;
        if (job?.proc === proc) {
          if (code !== 0) send({ projectId: id, kind, status: 'error', error: `${kind} failed with exit code ${code}: ${err.trim().split('\n').slice(-2).join(' ')}` });
          job = null;
        }
      })();
      json(res, { ok: true, started: true });
    } catch (e) {
      json(res, { error: errorText(e) }, 500);
    }
    return true;
  };
}
