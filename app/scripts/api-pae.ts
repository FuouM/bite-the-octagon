// `GET /api/project/<id>/pae` (no id: PVE_PROJECT): the playhead of Probable Audio Editor as server-sent `transport` events,
// for a studio that follows it (src/ui/pae.ts). The data is a PaeTransport, or null while no `pae open` runs for the project.
// The page does not connect to the audio editor itself: that server answers no other origin, and pae/cache/live.json is a file.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PAE_LIVE_FILE, parsePaeLive, parsePaeTransport } from '@pve/core/paelive';
import { listProjects, projectDir } from '@pve/core/projects';
import type { ViteDevServer } from 'vite';
import { errorText, json, routeProject, type ApiHandler } from './api';

const PAE_ROUTE = /^\/api\/project(?:\/([^/?#]*))?\/pae(?:[?#].*)?$/;
/** The time between two looks for a server, in ms. */
const RETRY_MS = 1000;
/** The longest event that a reader keeps, in characters. A transport event has about 150. */
const EVENT_MAX = 4096;

/** The `transport` data of the server at `url`, until it ends the stream or `signal` aborts. */
async function* transports(url: string, signal: AbortSignal, headers?: Record<string, string>): AsyncGenerator<string> {
  const res = await fetch(new URL('api/live', url), { signal, redirect: 'error', headers });
  if (!res.ok || !res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const events = (text + value).split('\n\n');
    text = events.pop()!;
    if (text.length > EVENT_MAX) return;
    for (const event of events) {
      const data = /^event: transport\ndata: (.*)$/.exec(event)?.[1];
      if (data !== undefined) yield data;
    }
  }
}

/** The address where the audio editor finds the picture of project `id` (?view=picture, src/main.ts). */
export const pictureUrl = (server: string, id: string) => `${server}?project=${encodeURIComponent(id)}&view=picture`;

/**
 * Tells each running `pae open` where this studio shows the picture of its project, so that it can embed it. One open
 * connection per audio editor, with the address in the header `x-pve`: when it closes, the audio editor drops the picture.
 */
export function announcePicture(server: ViteDevServer) {
  const links = new Map<string, AbortController>();
  const look = async () => {
    const here = server.resolvedUrls?.local[0];
    if (!here) return;
    for (const id of listProjects()) {
      const file = path.join(projectDir(id), PAE_LIVE_FILE);
      if (links.has(id) || !existsSync(file)) continue;
      const live = parsePaeLive(await readFile(file, 'utf8').catch(() => ''));
      if (!live) continue;
      const link = new AbortController();
      links.set(id, link);
      void (async () => {
        try {
          for await (const _ of transports(live, link.signal, { 'x-pve': pictureUrl(here, id) })) { /* only the connection counts */ }
        } catch {
          // no server at that address, or it closed: the next look tries again
        }
        links.delete(id);
      })();
    }
  };
  const timer = setInterval(() => void look(), 2 * RETRY_MS);
  timer.unref();
  server.httpServer?.on('close', () => {
    clearInterval(timer);
    for (const link of links.values()) link.abort();
  });
}

export const paeApi: ApiHandler = async (req, res, url) => {
  const m = PAE_ROUTE.exec(url);
  if (!m || req.method !== 'GET') return false;
  let file: string;
  try {
    file = path.join(projectDir(routeProject(m[1])), PAE_LIVE_FILE);
  } catch (e) {
    json(res, { error: errorText(e) }, 404);
    return true;
  }
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  res.setHeader('content-type', 'text/event-stream');
  const send = (data: unknown) => { if (!gone.signal.aborted) res.write(`event: transport\ndata: ${JSON.stringify(data)}\n\n`); };
  send(null);
  while (!gone.signal.aborted) {
    const live = parsePaeLive(await readFile(file, 'utf8').catch(() => ''));
    if (live) {
      let connected = false;
      try {
        for await (const data of transports(live, gone.signal)) {
          const state = parsePaeTransport(data);
          if (!state) continue;
          connected = true;
          send(state);
        }
      } catch {
        // no server at that address (a crash leaves the file behind), or the connection broke: look again
      }
      if (connected) send(null);
    }
    await new Promise((r) => setTimeout(r, RETRY_MS));
  }
  return true;
};
