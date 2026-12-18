// `POST /api/project/<id>/render/webcodecs/<action>`: the page encodes H.264 with WebCodecs and uploads it here. ffmpeg
// muxes the stream with the mix into a preview MP4 (no re-encode): out/render/preview/<id>-<w>x<h>-f<f0>-<f1>-<run>.mp4
// (renderOutput in @pve/core). An upload never writes a master. ffmpeg writes a temporary sibling, and finish renames it to
// the preview only after ffprobe accepts it. A failed or cancelled upload leaves no file.
// start (?fps&from&to&scale) answers a session id. chunk, finish and cancel take ?session=<id>.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Subprocess } from 'bun';
import { newRunId, renderOutput, tempOutput } from '@pve/core';
import { loadSong } from '@pve/core/load';
import { REPO, projectDir } from '@pve/core/projects';
import { promoteOutput } from '@pve/core/renderfiles';
import { errorText, json } from './api';

interface Session {
  ff: Subprocess<'pipe', 'ignore', 'pipe'>;
  /** The temporary file that ffmpeg writes. */
  tmp: string;
  /** The preview MP4. */
  outFile: string;
}

/** The handler of the WebCodecs upload sessions. It returns false for an unknown action. `dirOf` finds the project folder. */
export function webcodecsApi(dirOf: (id: string) => string = projectDir) {
  const sessions = new Map<string, Session>();
  return async (req: IncomingMessage, res: ServerResponse, id: string, action: string | undefined, params: URLSearchParams): Promise<boolean> => {
    if (action === 'start') {
      try {
        const fps = Number(params.get('fps')) || 30;
        const from = Number(params.get('from')) || 0;
        const to = Number(params.get('to')) || 0;
        const dir = dirOf(id);
        const song = await loadSong(dir);
        const mixWav = song.prompt.mixPath;
        const absMixWav = path.isAbsolute(mixWav) ? mixWav : path.resolve(REPO, mixWav);
        const scale = parseFloat(params.get('scale') ?? '1') || 1;
        const f0 = Math.round(from * fps), f1 = Math.round(to * fps);
        const runId = newRunId();
        const out = renderOutput({ project: id, purpose: 'preview', scale, f0, f1, frames: f1, runId });
        const outFile = path.join(dir, out.file);
        const tmp = tempOutput(outFile, runId);
        mkdirSync(path.dirname(outFile), { recursive: true });

        const args = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'h264', '-r', String(fps), '-i', 'pipe:0'];
        if (existsSync(absMixWav)) {
          args.push('-ss', String(from));
          if (to > from) args.push('-t', String(to - from));
          args.push('-i', absMixWav, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '320k');
        } else {
          args.push('-map', '0:v');
        }
        args.push('-c:v', 'copy', '-movflags', '+faststart', tmp);

        const ff = Bun.spawn(args, { stdin: 'pipe', stdout: 'ignore', stderr: 'pipe' });
        const sessionId = `wc_${runId}`;
        sessions.set(sessionId, { ff, tmp, outFile });
        json(res, { ok: true, sessionId });
      } catch (err) {
        json(res, { error: errorText(err) }, 500);
      }
      return true;
    }

    const sessionId = params.get('session') ?? '';
    const session = sessions.get(sessionId);

    if (action === 'chunk') {
      if (!session) {
        json(res, { error: 'WebCodecs session not found or expired' }, 404);
        return true;
      }
      req.on('data', (chunk: Buffer) => {
        session.ff.stdin.write(chunk);
      });
      req.on('end', () => json(res, { ok: true }));
      req.on('error', (err) => json(res, { error: err.message }, 500));
      return true;
    }

    if (action === 'finish') {
      if (!session) {
        json(res, { error: 'WebCodecs session not found' }, 404);
        return true;
      }
      sessions.delete(sessionId);
      try {
        session.ff.stdin.end();
        const exitCode = await session.ff.exited;
        if (exitCode !== 0) {
          const errText = await new Response(session.ff.stderr).text();
          throw new Error(`ffmpeg stream copy failed: ${errText.trim() || `exit code ${exitCode}`}`);
        }
        promoteOutput(session.tmp, session.outFile);
        json(res, { ok: true, outputFile: path.relative(REPO, session.outFile).replace(/\\/g, '/'), size: statSync(session.outFile).size });
      } catch (err) {
        rmSync(session.tmp, { force: true });
        json(res, { error: errorText(err) }, 500);
      }
      return true;
    }

    if (action === 'cancel') {
      if (session) {
        sessions.delete(sessionId);
        try { session.ff.kill(); } catch {}
        await session.ff.exited.catch(() => {});
        rmSync(session.tmp, { force: true });
      }
      json(res, { ok: true, cancelled: true });
      return true;
    }
    return false;
  };
}
