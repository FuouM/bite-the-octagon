// The ONNX models of `pve track`: packages/mocap/models.json lists each model with its source (the zip of its
// authors' ONNX export), the SHA-256 and size of the zip and of the model file in it, its licence and the date the
// licence was checked. `pve models fetch` downloads a zip from its source, checks it, takes the model file out and
// checks that too. The models live in out/cache/models/ (git ignores out/): the weights are never in the repository.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import manifest from '../models.json' with { type: 'json' };

export interface ModelEntry {
  id: string;
  role: 'detector' | 'pose';
  about: string;
  /** Model input: width, height. */
  input: [number, number];
  /** Pose models: the SimCC maxima of a model are not probabilities, and each model has its own scale. The scores of
   *  a bake are divided by this, so a threshold means the same for every model. Measured: the quantiles of the scores
   *  of RTMW-l over a clip against those of RTMW-m (rtmw-m 1). */
  scoreScale?: number;
  licence: string;
  use: 'commercial-ok' | 'non-commercial';
  /** The project page of the model. */
  home: string;
  /** The day the licence was read on `home`. */
  checked: string;
  /** The zip of the authors' ONNX export. */
  url: string;
  sha256: string;
  size: number;
  /** The model file inside the zip. */
  member: string;
  /** The model file in the models folder. */
  file: string;
  fileSha256: string;
  fileSize: number;
}

export const MODELS: readonly ModelEntry[] = manifest.models as ModelEntry[];

/** The repository root: packages/mocap/src -> ../../.. */
const ROOT = path.resolve(import.meta.dir, '../../..');
export const MODELS_DIR = path.join(ROOT, manifest.dir);

/** The entry of model `id`. */
export function modelEntry(id: string): ModelEntry {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`no model '${id}' in packages/mocap/models.json (models: ${MODELS.map((x) => x.id).join(', ')})`);
  return m;
}

/** The path of the model file of `id`. Throws when it is not fetched or its size is wrong. */
export function modelPath(id: string): string {
  const m = modelEntry(id), f = path.join(MODELS_DIR, m.file);
  if (!existsSync(f)) throw new Error(`model ${id} is not fetched: run pve models fetch ${id}`);
  if (statSync(f).size !== m.fileSize) throw new Error(`model ${id}: ${f} has ${statSync(f).size} bytes, models.json says ${m.fileSize}: run pve models fetch ${id}`);
  return f;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** The bytes of file `name` in a zip (stored or deflated; no zip64). */
export function unzipMember(zip: Uint8Array, name: string): Uint8Array {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file (no end of central directory)');
  const count = dv.getUint16(eocd + 10, true);
  let at = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(at, true) !== 0x02014b50) throw new Error('broken zip central directory');
    const method = dv.getUint16(at + 10, true), csize = dv.getUint32(at + 20, true);
    const nlen = dv.getUint16(at + 28, true), xlen = dv.getUint16(at + 30, true), clen = dv.getUint16(at + 32, true);
    const local = dv.getUint32(at + 42, true);
    const entry = dec.decode(zip.subarray(at + 46, at + 46 + nlen));
    if (entry === name) {
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const data = zip.subarray(start, start + csize);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data);
      throw new Error(`zip entry ${name}: compression method ${method} is not supported`);
    }
    at += 46 + nlen + xlen + clen;
  }
  throw new Error(`the zip has no file ${name}`);
}

/** Fetches model `id` when its file is missing or differs from models.json: downloads the zip, checks its SHA-256 and
 *  size, takes the model out and checks it. Returns false when the file was already there and right. */
export async function fetchModel(id: string, log: (line: string) => void = () => {}): Promise<boolean> {
  const m = modelEntry(id), out = path.join(MODELS_DIR, m.file);
  if (existsSync(out) && statSync(out).size === m.fileSize && sha256(readFileSync(out)) === m.fileSha256) return false;
  mkdirSync(MODELS_DIR, { recursive: true });
  log(`${id}: downloading ${m.url} (${(m.size / 2 ** 20).toFixed(1)} MB)`);
  const r = await fetch(m.url);
  if (!r.ok || !r.body) throw new Error(`${id}: ${m.url}: HTTP ${r.status}`);
  const chunks: Uint8Array[] = [];
  let got = 0, shown = 0;
  for await (const c of r.body) {
    chunks.push(c);
    got += c.length;
    if (got - shown > 32 * 2 ** 20) { shown = got; log(`${id}: ${(got / 2 ** 20).toFixed(0)} of ${(m.size / 2 ** 20).toFixed(0)} MB`); }
  }
  const zip = Buffer.concat(chunks);
  if (zip.length !== m.size || sha256(zip) !== m.sha256) throw new Error(`${id}: the download has ${zip.length} bytes and SHA-256 ${sha256(zip)}, models.json says ${m.size} and ${m.sha256}`);
  const file = unzipMember(zip, m.member);
  if (file.length !== m.fileSize || sha256(file) !== m.fileSha256) throw new Error(`${id}: ${m.member} in the zip differs from models.json`);
  const part = `${out}.part`;
  await Bun.write(part, file);
  rmSync(out, { force: true });
  renameSync(part, out);
  log(`${id}: ${path.relative(ROOT, out).replaceAll('\\', '/')} ok`);
  return true;
}
