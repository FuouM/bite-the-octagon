// pve api: finds an engine export by its job ("ease out", "cross product", "random with a seed"), so an agent does
// not have to know the name that the engine gives it. It searches the names, signatures, docs and modules of the
// exports of the engine, the functions of exported objects (`ease.outCubic`) and the GLSL functions of the exported
// shader texts. The engine sources are read at each run: the answer is never out of date.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ENGINE_SRC, engineModules, REPO, sourceFiles, type EngineModule } from './engine-index';

export interface ApiEntry {
  /** `lerp`, `ease.outCubic`, or the name of a GLSL function. */
  name: string;
  kind: 'fn' | 'class' | 'const' | 'type' | 'glsl';
  sig: string;
  module: string;
  /** The name to import: the object of a member (`ease`), the shader text of a GLSL function. */
  export: string;
  /** Path from the repository root, and the line. */
  file: string;
  line: number;
  doc?: string;
  members: string[];
  /** Searched, not printed: the whole doc comment and the header of the module. */
  about: string;
  header: string;
}

export interface ApiUse { file: string; line: number; code: string; files: number }
export interface ApiHit extends Omit<ApiEntry, 'about' | 'header'> {
  /** What to write in the scene. */
  use: string;
  score: number;
  /** The words of the query that the export does not match. */
  missing: string[];
  /** A real call in a project, and the number of project files that use the export. */
  example?: ApiUse;
}

/** The text that `FSPass` puts before every fragment shader: its functions need no import. */
const COMMON = 'GLSL_COMMON';

/** Words that say nothing about the job. */
const STOP = new Set('a an the of to in on at for from by and or with without that this is are be as it its into my i need want how do does get function helper engine value values use between two given'.split(' '));

/** Words for the same thing. A word of a query also finds the other words of its groups, with less weight. */
const SYNONYMS = [
  'lerp mix interpolate interpolation tween blend',
  'clamp saturate limit bound',
  'random rnd rand rng hash mulberry32 prng',
  'seed seeded mulberry32',
  'noise perlin simplex value fbm turbulence',
  'ease easing curve smooth smoothstep smoother',
  'length len magnitude',
  'normalize normalise norm unit',
  'cross product cross3', 'dot product dot3', 'add plus sum', 'sub subtract minus difference', 'mul multiply scale times',
  'colour color rgb rgba hex palette',
  'linear lin linearise linearize srgb',
  'text type typography font glyph word letter string label',
  'measure width size fit',
  'wrap break line lines layout block',
  'render target rt framebuffer buffer fbo',
  'fullscreen pass fragment shader quad fspass',
  'canvas 2d layer2d context',
  'copy blit',
  'spring bounce overshoot damped elastic wobble',
  'pulse impulse beat hit kick',
  'rounded round roundrect',
  'rect rectangle box',
  'polygon poly shape hull',
  'polyline path stroke line',
  'point points dots position',
  'distance dist sdf',
  'cloth fabric drape garment dress',
  'ik limb joint arm leg reach',
  'camera cam lens',
  'project projection screen',
  'rotate rotation turn euler angle',
  'degrees deg radians',
  'cursor mouse pointer hand',
  'physics rigid body collision fall gravity rapier bake',
  'glow bloom halation', 'grain dither halftone', 'blur defocus',
  'keyframe keyframes keys keyed track',
  'time clock timecode duration format',
  'frame step stepped fps twos hold',
  'progress prog fraction ratio',
  'lyric lyrics line syllable syl sung word',
  'kana romaji katakana hiragana japanese',
  'explode explosion burst shatter crack fracture shard',
  'glitch datamosh mosh',
  'walk gait run stride step',
  'mouth lip lipsync viseme',
  'blink gaze eye eyes',
  'repeat tile modulo mod wrap periodic loop',
  'instance instanced instances many batch',
  'typing typewriter type',
  'window dialog ui button menu interface',
  'video footage clip movie',
  'triangle mesh geometry geo',
  'memo cache once',
  'number digits pad format',
  'fract fraction fractional remainder',
  'glsl shader',
].map((g) => g.split(' '));

const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, '') : w).replace(/(.{3,})e$/, '$1');

/** `outCubic of toLinear3` → out, cubic, linear, linear3, ... as stems. */
function words(text: string): string[] {
  const parts = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/);
  return parts.flatMap((p) => {
    const m = p.match(/^([a-z]{2,})(\d+)$/);
    return m ? [p, m[1]!] : [p];
  }).filter((p) => p && !STOP.has(p)).map(stem);
}

const RELATED = new Map<string, Set<string>>();
for (const group of SYNONYMS) {
  const stems = group.map(stem);
  for (const a of stems) {
    const set = RELATED.get(a) ?? new Set<string>();
    for (const b of stems) if (b !== a) set.add(b);
    RELATED.set(a, set);
  }
}

/** Everything that a scene can import from the engine modules (or call in GLSL). */
export function apiEntries(mods: EngineModule[] = engineModules()): ApiEntry[] {
  const out: ApiEntry[] = [];
  for (const m of mods) {
    const base = { module: m.module, file: `${ENGINE_SRC}/${m.file}`, header: m.scan.header };
    const owners = new Set<string>();
    for (const d of m.scan.decls) {
      if (!d.exported || d.kind === 're-export') continue;
      owners.add(d.name);
      out.push({
        ...base, name: d.name, kind: d.fn ? 'fn' : d.kind === 'function' ? 'fn' : d.kind, sig: d.sig, export: d.name.split('.')[0]!,
        line: d.line, ...(d.doc ? { doc: d.doc } : {}), members: d.kind === 'class' ? d.members : [], about: d.about ?? '',
      });
    }
    const seen = new Set<string>();
    for (const g of m.scan.glsl) {
      if (!g.owner || !owners.has(g.owner) || seen.has(g.sig) || g.name.startsWith('_')) continue;
      seen.add(g.sig);
      out.push({ ...base, name: g.name, kind: 'glsl', sig: g.sig, export: g.owner, line: g.line, members: [], about: '' });
    }
  }
  return out;
}

interface Doc { entry: ApiEntry; joined: string; name: string[]; fields: [Set<string>, number][] }

function docOf(entry: ApiEntry): Doc {
  const name = words(entry.name);
  const about = words(entry.about);
  return {
    entry, name, joined: entry.name.toLowerCase().replace(/[^a-z0-9]/g, ''),
    // a long doc names many things: its words count less
    fields: [
      [new Set(name), 3], [new Set(about), 1.6 / (1 + about.length / 60)], [new Set(words(entry.doc ?? '')), 0.8],
      [new Set(words(entry.members.join(' '))), 0.6], [new Set(words(entry.sig)), 0.5],
      [new Set(words(entry.module.replace('@pve/engine/', ''))), 0.9], [new Set(words(entry.header)), 0.2],
      // what the signature works on: GLSL, or vectors
      [new Set([...(entry.kind === 'glsl' ? ['glsl'] : []), ...(/\b(?:V[23]|Vec[23]|Vector[23])\b/.test(entry.sig) ? ['vector'] : [])]), 1],
    ],
  };
}

/** What a scene writes to use the entry. */
function useOf(e: ApiEntry): string {
  if (e.kind === 'glsl') return e.export === COMMON ? 'every FSPass has it: call it in the fragment shader' : `import { ${e.export} } from '${e.module}', then \${${e.export}} in the shader text`;
  return `import { ${e.kind === 'type' ? 'type ' : ''}${e.export} } from '${e.module}';`;
}

/** The scripts of the projects of the repository, with their text. */
function projectSources(root: string): { file: string; text: string }[] {
  const dir = path.join(root, 'projects');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((id) => {
    const video = path.join(dir, id, 'video');
    return existsSync(video) ? sourceFiles(video).map((f) => ({ file: `projects/${id}/video/${f}`, text: readFileSync(path.join(video, f), 'utf8') })) : [];
  });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The number of project files that import each export (`module name`). */
function importCounts(sources: { text: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sources) {
    for (const m of s.text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'(@pve\/engine\/[^']+)'/g)) {
      for (const part of m[1]!.split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s/)[0];
        if (name) out.set(`${m[2]} ${name}`, (out.get(`${m[2]} ${name}`) ?? 0) + 1);
      }
    }
  }
  return out;
}

/** The first real use of an entry in the projects: a file that imports it (a GLSL function: any file that calls it). */
function exampleOf(e: ApiEntry, sources: { file: string; text: string }[]): ApiUse | undefined {
  const imported = new RegExp(`import\\s+(?:type\\s+)?\\{[^}]*\\b${escape(e.export)}\\b[^}]*\\}\\s+from\\s+'${escape(e.module)}'`);
  const call = new RegExp(`(?<![\\w.])${escape(e.name)}${e.kind === 'fn' || e.kind === 'glsl' ? '(?:<[^>]*>)?\\(|(?<![\\w.])' + escape(e.name) + '(?=[,)])' : '\\b'}`);
  let first: ApiUse | undefined;
  let files = 0;
  for (const s of sources) {
    if (e.kind === 'glsl' ? s.text.match(new RegExp(`\\b(?:float|vec[234]|mat[234]|int|bool|void)\\s+${escape(e.name)}\\s*\\(`)) : !imported.test(s.text)) continue;
    const lines = s.text.split(/\r?\n/);
    const k = lines.findIndex((l) => call.test(l) && !/^\s*(?:import|\/\/|\*|\/\*)/.test(l) && !/\bfrom '/.test(l));
    if (k < 0) continue;
    files++;
    first ??= { file: s.file, line: k + 1, code: lines[k]!.trim().slice(0, 140), files: 0 };
  }
  return first && { ...first, files };
}

/** The exports that fit the query, best first. */
export function searchApi(query: string, o: { max?: number; entries?: ApiEntry[]; root?: string } = {}): ApiHit[] {
  const asked = [...new Set(words(query))];
  if (!asked.length) return [];
  const docs = (o.entries ?? apiEntries()).map(docOf);
  // a word that few exports have says more than a common one
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d.fields.slice(0, 2).flatMap(([s]) => [...s]))) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w: string) => Math.log(1 + docs.length / (1 + (df.get(w) ?? 0)));
  const sources = projectSources(o.root ?? REPO);
  const imports = importCounts(sources);
  const joined = query.toLowerCase().replace(/[^a-z0-9]/g, '');
  const scored = docs.map((d) => {
    let score = 0;
    const missing: string[] = [];
    const named = new Set<string>();
    for (const q of asked) {
      let best = 0;
      for (const [w, k] of [[q, 1], ...[...(RELATED.get(q) ?? [])].map((r) => [r, 0.55])] as [string, number][]) {
        let s = 0;
        for (const [set, weight] of d.fields) if (set.has(w)) s += weight;
        if (d.fields[0]![0].has(w)) named.add(w);
        // a name that is just the other word (`mod` for modulo) is as good as a match
        const whole = d.name.every((n) => n === w || n.startsWith(w)) ? Math.max(k, 0.9) : k;
        best = Math.max(best, s * whole * Math.min(idf(q), idf(w)));
      }
      if (best < 0.8) missing.push(q);
      score += best;
    }
    // a name that the query covers whole beats a long name with one word in common
    score *= 0.6 + 0.4 * (named.size / Math.max(1, new Set(d.name).size));
    score *= 0.4 + 0.6 * (1 - missing.length / asked.length);
    if (d.joined === joined || d.joined.endsWith(joined) && d.entry.name.includes('.')) score += 30;
    else if (joined.length >= 4 && d.joined.startsWith(joined)) score += 6;
    // an export that many scenes use is more probably the one that is meant
    score *= 1 + 0.12 * Math.log2(1 + (imports.get(`${d.entry.module} ${d.entry.export}`) ?? 0));
    if (d.entry.kind === 'type') score *= 0.5;
    return { d, score, missing };
  }).filter((s) => s.score > 1 && s.missing.length < asked.length)
    .sort((a, b) => b.score - a.score || a.d.entry.name.localeCompare(b.d.entry.name))
    .slice(0, o.max ?? 5);
  return scored.map(({ d, score, missing }) => {
    const { about: _about, header: _header, ...e } = d.entry;
    const example = exampleOf(d.entry, sources);
    return { ...e, use: useOf(d.entry), score: Math.round(score * 10) / 10, missing, ...(example ? { example } : {}) };
  });
}

/** Three or four lines per hit: signature and place, how to use it, doc, a real use. */
export function formatHit(h: ApiHit): string {
  const lines = [`${h.kind} ${h.sig}  (${h.file}:${h.line})`, `  ${h.use}`];
  if (h.doc) lines.push(`  ${h.doc}`);
  if (h.members.length) lines.push(`  members: ${h.members.join(', ')}`);
  if (h.example) lines.push(`  used in ${h.example.files} project file${h.example.files === 1 ? '' : 's'}, such as ${h.example.file}:${h.example.line}: ${h.example.code}`);
  if (h.missing.length) lines.push(`  no match for: ${h.missing.join(', ')}`);
  return lines.join('\n');
}
