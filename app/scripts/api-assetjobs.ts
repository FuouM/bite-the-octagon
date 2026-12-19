// Dev-server routes of the asset jobs and of linked assets:
//   GET  /api/project/<id>/assets/linked/<asset>  the file of a linked asset (outside the project), with Range support
//   GET  /api/project/<id>/assets/jobs            the job that runs now (or null) and the jobs that wait
//   POST /api/project/<id>/assets/jobs/cache      { ids?: string[], prune?: boolean }: pve assets cache
//   POST /api/project/<id>/assets/jobs/rebake     { id: string }: pve assets rebake
//   POST /api/project/<id>/assets/jobs/relink     { search: string[] }: pve assets relink --search
//   POST /api/project/<id>/assets/jobs/intra      { ids: string[] }: pve assets intra (the intra pack of footage)
//   POST /api/project/<id>/assets/jobs/track      { id, name, from?, to?, person?, offset?, body?, face?, rigs? }: pve track
//   GET  /api/project/<id>/assets/people?asset=<footage>&at=<s>  pve track people: the people of a frame, left to right
//   POST /api/project/<id>/assets/jobs/cancel     stops the job that runs and drops the jobs that wait
// A job spawns the CLI with --progress-json (as the render route does) and sends each PROGRESS line to the page as
// the event `pve:asset-job`. One job runs at a time, the others wait in line, at below-normal priority
// (PVE_LOW_PRIORITY). Jobs and renders both need the GPU, so a render goes first (renderGate of api-render.ts): no job
// starts while a render runs (status `waiting`), and a render that begins suspends the job that runs, with all its
// processes (status `paused`), until the render ends. The last event of a job has the status `done`, `error` or `aborted`.
import { execSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import { readLibrary } from '@pve/core/versions';
import { assetPath } from '@pve/core/links';
import { REPO, projectDir } from '@pve/core/projects';
import { errorText, json, readBody, routeProject, type ApiHandler } from './api';
import { renderGate } from './api-render';
import { resumeTree, suspendTree } from './suspend';

/** The URL of linked asset `asset` of project `id`. */
export const linkedUrl = (id: string, asset: string) => `/api/project/${encodeURIComponent(id)}/assets/linked/${encodeURIComponent(asset)}`;

const LINKED_ROUTE = /^\/api\/project\/([^/?#]*)\/assets\/linked\/([^/?#]+)(?:[?#].*)?$/;
const JOBS_ROUTE = /^\/api\/project(?:\/([^/?#]*))?\/assets\/jobs(?:\/(cache|rebake|relink|intra|track|cancel))?(?:[?#].*)?$/;
const PEOPLE_ROUTE = /^\/api\/project\/([^/?#]*)\/assets\/people(?:\?(.*))?$/;

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.opus': 'audio/ogg',
};

export type AssetJobKind = 'cache' | 'rebake' | 'relink' | 'intra' | 'track';

/** The data of a job. `track`: the footage `id`, the track `name` and the options of `pve track`. */
export interface AssetJobData {
  ids?: string[];
  prune?: boolean;
  id?: string;
  search?: string[];
  name?: string;
  from?: number;
  to?: number;
  person?: 'largest' | number;
  offset?: number;
  body?: string;
  face?: string;
  rigs?: string[];
}

/** A track name and a model or rig id: lower-case letters, digits and dashes (it goes on a command line). */
const TRACK_ID = /^[a-z0-9][a-z0-9.-]*$/;

interface AssetJob {
  project: string;
  kind: AssetJobKind;
  /** The arguments of `pve assets`. */
  args: string[];
  proc: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | null;
  status: Record<string, unknown>;
}

export interface AssetJobsDeps {
  /** The project folder of an id (default projectDir). */
  dirOf?: (id: string) => string;
  /** The command that runs the CLI (default bun packages/cli/src/main.ts). */
  cli?: string[];
  /** After each job (done, error or aborted): the library or the cache of `project` can have changed. */
  onEnd?: (project: string, kind: AssetJobKind) => void;
}

export interface AssetJobsHandler extends ApiHandler {
  /** Puts a job in line. Returns an error text when the data is not valid. */
  start(project: string, kind: AssetJobKind, data: AssetJobData): string | undefined;
}

/** The arguments of the CLI (`pve assets <kind>`, `pve track`) for the data of a POST, or an error text. */
function jobArgs(project: string, kind: AssetJobKind, data: AssetJobData): string[] | string {
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : []);
  const base = ['assets', kind, '-p', project, '--progress-json'];
  switch (kind) {
    case 'track': {
      if (typeof data.id !== 'string' || !TRACK_ID.test(data.id)) return 'track needs { id }: a footage asset id';
      if (typeof data.name !== 'string' || !TRACK_ID.test(data.name)) return 'track needs { name }: lower-case letters, digits and dashes';
      // a bake of the studio is no benchmark run: no record in bench/results.jsonl
      const args = ['track', data.id, '-p', project, '--name', data.name, '--progress-json', '--no-record'];
      for (const k of ['from', 'to', 'offset'] as const) {
        const v = data[k];
        if (v === undefined) continue;
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return `track: ${k} is a number of seconds, 0 or more`;
        args.push(`--${k}`, String(v));
      }
      if (data.person !== undefined) {
        if (data.person !== 'largest' && !(Number.isInteger(data.person) && data.person >= 1)) return 'track: person is largest or a whole number from 1';
        args.push('--person', String(data.person));
      }
      for (const k of ['body', 'face'] as const) {
        const v = data[k];
        if (v === undefined) continue;
        if (typeof v !== 'string' || !TRACK_ID.test(v)) return `track: ${k} is a model id`;
        args.push(`--${k}`, v);
      }
      if (data.rigs !== undefined) {
        const rigs = strings(data.rigs);
        if (!rigs.length || rigs.some((r) => !TRACK_ID.test(r))) return 'track: rigs are rig names';
        args.push('--rigs', rigs.join(','));
      }
      return args;
    }
    case 'cache':
      return [...base, ...strings(data.ids), ...(data.prune === true ? ['--prune'] : [])];
    case 'rebake':
      return typeof data.id === 'string' && data.id ? [...base, data.id] : 'rebake needs { id }';
    case 'intra': {
      const ids = strings(data.ids);
      return ids.length ? [...base, ...ids] : 'intra needs { ids }';
    }
    case 'relink': {
      const dirs = strings(data.search);
      if (!dirs.length) return 'relink needs { search: [folders] }';
      if (dirs.some((d) => d.includes(','))) return 'a relink folder cannot hold a comma';
      return [...base, '--search', dirs.join(',')];
    }
  }
}

export function assetJobsApi(server: Pick<ViteDevServer, 'ws'>, deps: AssetJobsDeps = {}): AssetJobsHandler {
  const dirOf = deps.dirOf ?? projectDir;
  const cli = deps.cli ?? ['bun', path.join(REPO, 'packages/cli/src/main.ts')];
  let job: AssetJob | null = null;
  const queue: AssetJob[] = [];
  const send = (data: Record<string, unknown>) => server.ws.send({ type: 'custom', event: 'pve:asset-job', data });

  const finish = (j: AssetJob, last: Record<string, unknown>) => {
    send({ projectId: j.project, kind: j.kind, ...last });
    deps.onEnd?.(j.project, j.kind);
    if (job === j) job = null;
    void next();
  };

  /** Runs the next job of the line, after the render that runs now. */
  async function next(): Promise<void> {
    if (job || !queue.length) return;
    const j = queue.shift()!;
    job = j;
    while (renderGate.busy()) {
      j.status = { status: 'waiting', reason: 'a render runs' };
      send({ projectId: j.project, kind: j.kind, ...j.status });
      await renderGate.idle();
      if (job !== j) return; // canceled while it waited
    }
    const proc = Bun.spawn([...cli, ...j.args], { cwd: REPO, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, PVE_LOW_PRIORITY: '1' } });
    j.proc = proc;
    j.status = { status: 'running' };
    send({ projectId: j.project, kind: j.kind, status: 'running' });
    let held: Record<string, unknown> | null = null; // the last progress while paused, sent on resume
    const pause = async () => {
      if (job !== j || !suspendTree(proc.pid)) return; // ended in between
      held = j.status;
      j.status = { status: 'paused', reason: 'a render runs' };
      send({ projectId: j.project, kind: j.kind, ...j.status });
      await renderGate.idle();
      if (job !== j) return; // canceled while paused: the cancel route killed the processes
      resumeTree(proc.pid);
      j.status = held;
      held = null;
      send({ projectId: j.project, kind: j.kind, ...j.status });
    };
    const onRender = () => void pause();
    renderGate.onBegin.add(onRender);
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
          if (held) {
            held = p; // a line that the pipe held before the pause
            continue;
          }
          if (job === j) j.status = p;
          send({ projectId: j.project, kind: j.kind, ...p });
        } catch {}
      }
    }
    const code = await proc.exited;
    renderGate.onBegin.delete(onRender);
    const err = await errText;
    if (job !== j) return; // canceled: finish ran in the cancel route
    if (code === 0) finish(j, { status: 'done' });
    else finish(j, { status: 'error', error: `${j.kind} failed with exit code ${code}: ${err.trim().split('\n').slice(-2).join(' ')}` });
  }

  const start: AssetJobsHandler['start'] = (project, kind, data) => {
    const args = jobArgs(project, kind, data);
    if (typeof args === 'string') return args;
    queue.push({ project, kind, args, proc: null, status: { status: 'queued' } });
    send({ projectId: project, kind, status: 'queued' });
    void next();
    return undefined;
  };

  const handler: ApiHandler = async (req, res, url) => {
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

    const pm = PEOPLE_ROUTE.exec(url);
    if (pm && req.method === 'GET') {
      const id = routeProject(pm[1]), q = new URLSearchParams(pm[2] ?? '');
      const asset = q.get('asset') ?? '', at = Number(q.get('at') ?? 0);
      if (!TRACK_ID.test(asset) || !Number.isFinite(at) || at < 0) {
        json(res, { error: 'people needs ?asset=<footage id>&at=<seconds>' }, 400);
        return true;
      }
      const proc = Bun.spawn([...cli, 'track', 'people', asset, '-p', id, '--at', String(at), '--json'], { cwd: REPO, stdout: 'pipe', stderr: 'pipe' });
      const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      if (code === 0) {
        res.setHeader('content-type', 'application/json');
        res.end(out);
      } else json(res, { error: err.trim().split('\n').slice(-2).join(' ') || `pve track people exited with ${code}` }, 500);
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
    const view = (j: AssetJob) => ({ project: j.project, kind: j.kind, status: j.status });
    if (req.method === 'GET' && !action) {
      json(res, { job: job ? view(job) : null, queued: queue.map(view) });
      return true;
    }
    if (req.method !== 'POST' || !action) return false;
    if (action === 'cancel') {
      const dropped = queue.splice(0);
      for (const j of dropped) send({ projectId: j.project, kind: j.kind, status: 'aborted' });
      const j = job;
      if (j) {
        job = null;
        if (j.proc) {
          try {
            if (process.platform === 'win32') execSync(`taskkill /PID ${j.proc.pid} /T /F`);
            else j.proc.kill(9);
          } catch {}
        }
        finish(j, { status: 'aborted' });
      }
      json(res, { ok: true });
      return true;
    }
    try {
      const raw = await readBody(req);
      const data = (raw ? JSON.parse(raw) : {}) as AssetJobData;
      const error = start(id, action as AssetJobKind, data);
      if (error) json(res, { error }, 400);
      else json(res, { ok: true, queued: queue.length });
    } catch (e) {
      json(res, { error: errorText(e) }, 500);
    }
    return true;
  };
  return Object.assign(handler, { start });
}
