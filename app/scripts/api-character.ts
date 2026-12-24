// The server side of the character page (app/character.html): a page that shows the character rigs of the projects and
// loads a rig again when its code changes, without a page reload.
//   GET /api/character           the characters: every scene file whose default export is `rigBoard(...)`
//   GET /api/character/events    a stream of `CharacterEvent` (server-sent events)
//   GET /api/character/check     `?project=&board=`: the first file of a rig that does not compile, with the message
// The page and its frames carry no Vite client. Vite sends "full-reload" to every page that has one (a JSON file of a
// project or an engine file changed), and the page must keep its pose, its zoom and its settings through all of these.
import { normalizePath, type HmrContext, type ModuleNode, type Plugin, type ViteDevServer } from 'vite';
import type { ServerResponse } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { listProjects, PROJECTS, REPO } from '@pve/core/projects';
import { boardKey, type CharacterBoard, type CharacterEvent } from '../src/character/api';
import { errorText, json } from './api';

const SCENES = 'video/scenes';
const SCENE_FILE = /^([^/]+)\/video\/scenes\/([^/]+)\.ts$/;

/** The character boards of project `project` in the projects folder `root`. */
export function characterBoards(project: string, root = PROJECTS): CharacterBoard[] {
  const dir = path.join(root, project, SCENES);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.ts')).sort().flatMap((f) => {
    const src = readFileSync(path.join(dir, f), 'utf8');
    if (!/^export default rigBoard\b/m.test(src)) return [];
    const about = /^\/\/ (.*)/.exec(src)?.[1] ?? '';
    return [{ project, board: f.slice(0, -3), about: about.replace(/^The rig of /, '').replace(/ for `.*| \(.*|[.:]\s.*|[.:]$/, '') }];
  });
}

/** The files that reach `mods` through their imports, `mods` included. */
export function importersOf(mods: Iterable<ModuleNode>): Set<string> {
  const files = new Set<string>(), seen = new Set<ModuleNode>(), stack = [...mods];
  while (stack.length) {
    const m = stack.pop()!;
    if (seen.has(m)) continue;
    seen.add(m);
    if (m.file) files.add(normalizePath(m.file));
    stack.push(...m.importers);
  }
  return files;
}

/** Compiles the module at `url` and everything of this repository that it imports. The first error, or null. */
async function firstError(server: ViteDevServer, url: string): Promise<string | null> {
  const seen = new Set<string>(), queue = [url];
  while (queue.length) {
    const u = queue.shift()!;
    if (seen.has(u)) continue;
    seen.add(u);
    try {
      await server.transformRequest(u);
    } catch (err) {
      return stripVTControlCharacters(errorText(err));
    }
    const mod = await server.moduleGraph.getModuleByUrl(u);
    for (const m of mod?.importedModules ?? []) if (m.file?.endsWith('.ts') && !m.file.includes('/node_modules/')) queue.push(m.url);
  }
  return null;
}

export function characterPreview(): Plugin {
  const clients = new Set<ServerResponse>();
  const send = (e: CharacterEvent) => {
    for (const res of clients) res.write(`data: ${JSON.stringify(e)}\n\n`);
  };
  return {
    name: 'pve-character',
    apply: 'serve',
    configureServer(server) {
      const listChanged = (f: string) => {
        if (SCENE_FILE.test(normalizePath(path.relative(PROJECTS, f)))) send({ type: 'list' });
      };
      server.watcher.on('add', listChanged);
      server.watcher.on('unlink', listChanged);
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (req.method !== 'GET' || !url.pathname.startsWith('/api/character')) return next();
        res.setHeader('cache-control', 'no-store');
        try {
          if (url.pathname === '/api/character') return json(res, listProjects().flatMap((p) => characterBoards(p)));
          if (url.pathname === '/api/character/events') {
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            clients.add(res);
            req.on('close', () => clients.delete(res));
            res.write(`data: ${JSON.stringify({ type: 'hello' } satisfies CharacterEvent)}\n\n`);
            return;
          }
          if (url.pathname === '/api/character/check') {
            const project = url.searchParams.get('project') ?? '', board = url.searchParams.get('board') ?? '';
            // only a board of the list: the names go into a file path
            if (!listProjects().includes(project) || !characterBoards(project).some((b) => b.board === board)) {
              return json(res, { error: `no character '${project}/${board}': video/scenes/${board}.ts must default-export rigBoard(...)` });
            }
            const file = normalizePath(path.join(PROJECTS, project, SCENES, `${board}.ts`));
            return json(res, { error: await firstError(server, `/@fs/${file.replace(/^\//, '')}`) });
          }
          next();
        } catch (err) {
          json(res, { error: errorText(err) }, 500);
        }
      });
    },
    // before the `projects` plugin, which takes the modules of scene files out of the update
    handleHotUpdate(ctx: HmrContext) {
      if (!clients.size || !ctx.file.endsWith('.ts')) return;
      for (const m of ctx.modules) ctx.server.moduleGraph.invalidateModule(m, new Set(), ctx.timestamp, true);
      const boards: string[] = [];
      for (const f of importersOf(ctx.modules)) {
        const m = SCENE_FILE.exec(normalizePath(path.relative(PROJECTS, f)));
        if (m) boards.push(boardKey({ project: m[1]!, board: m[2]! }));
      }
      send({ type: 'change', file: normalizePath(path.relative(REPO, ctx.file)), boards });
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => (/^\/character(-frame)?\.html$/.test(ctx.path) ? html.replace(/\s*<script type="module" src="[^"]*\/@vite\/client"><\/script>/, '') : html),
    },
  };
}
