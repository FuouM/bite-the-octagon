// `GET /api/project/<id>/pae` (no id: PVE_PROJECT): the playhead of Probable Audio Editor as server-sent `transport` events,
// for a studio that follows it (src/ui/pae.ts). The data is a PaeTransport, or null while no `pae open` runs for the project.
// The page does not connect to the audio editor itself: that server answers no other origin, and pae/cache/live.json is a file.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PAE_LIVE_FILE, parsePaeLive, parsePaeTransport } from '@pve/core/paelive';
import { projectDir } from '@pve/core/projects';
import { errorText, json, routeProject, type ApiHandler } from './api';

const PAE_ROUTE = /^\/api\/project(?:\/([^/?#]*))?\/pae(?:[?#].*)?$/;
/** The time between two looks for a server, in ms. */
const RETRY_MS = 1000;
/** The longest event that a reader keeps, in characters. A transport event has about 150. */
const EVENT_MAX = 4096;

/** The `transport` data of the server at `url`, until it ends the stream or `signal` aborts. */
async function* transports(url: string, signal: AbortSignal): AsyncGenerator<string> {
  const res = await fetch(new URL('api/live', url), { signal, redirect: 'error' });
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
