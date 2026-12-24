// The assets of a project as a scene asks for them. The project lists its files in video/library.json (`pve assets`),
// each with a stable id. A scene asks for the URL of an id (`ctx.asset('teto-dance')`), never for a path, so a moved or
// renamed file breaks no scene and the tools know which clip uses which file. A set is one asset for a folder of
// files of one family (a glyph per file): `ctx.asset('kanjivg', '06f22.svg')` picks a file inside it.

/** What an asset holds. A `set` is a folder of files. */
export type AssetKind = 'footage' | 'image' | 'audio' | 'font' | 'model' | 'data' | 'text' | 'code' | 'set';

/** Stream facts of a media file (from ffprobe when the file was added). */
export interface MediaInfo {
  /** Seconds. */
  duration?: number;
  /** Frame rate as an exact fraction [num, den]. */
  fps?: [number, number];
  /** The frames are not evenly spaced (the average rate differs from the base rate). */
  vfr?: boolean;
  width?: number;
  height?: number;
  codec?: string;
  audio?: { codec: string; rate: number; channels: number };
}

/** The URLs of the intra pack of a footage asset (`pve assets intra`, engine footage.ts): its index and its stream. */
export interface AssetIntra {
  /** intra.json (IntraIndex). */
  index: string;
  /** intra.h264: the H.264 stream (key frames every IntraIndex.gop frames); the server answers range requests. */
  stream: string;
  /** A pack of the static site: it streams over the internet, and any decoder of the browser may play it. */
  web?: boolean;
  /** A smaller pack for the output scale 0.5x (static site only). */
  small?: AssetIntra;
}

/** An asset as the page sees it. */
export interface AssetInfo {
  kind: AssetKind;
  /** Path under video/assets/: the file, or the folder of a set. */
  path: string;
  /** The files of a set, relative to its folder, sorted. */
  files?: string[];
  media?: MediaInfo;
  /** The URL of a linked asset (a file outside the project, served by id): it replaces the base URL + path. */
  url?: string;
  /** Footage only: the intra pack, when it exists and is made by the current recipe. On the static site, the web pack (app/scripts/site-data.ts). */
  intra?: AssetIntra;
}

/** Asset id -> asset. */
export type AssetMap = Record<string, AssetInfo>;

/** URL of asset `id`; `file` picks a file inside a set. */
export type AssetUrl = (id: string, file?: string) => string;

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/** The assets of the open project: the URL of its video/assets/ folder and its library. */
export class Assets {
  constructor(
    /** URL of video/assets/, with a trailing slash. */
    readonly base: string,
    readonly map: AssetMap,
  ) {}

  /** The asset `id`. Throws for an id that the library does not have. */
  info(id: string): AssetInfo {
    const a = Object.hasOwn(this.map, id) ? this.map[id] : undefined;
    if (!a) throw new Error(`asset '${id}': video/library.json has no such id (pve assets list)`);
    return a;
  }

  /**
   * The URL of asset `id`, or of `file` inside the set `id`. `named`: the ids that the code of the scene names as
   * strings. The studio passes it for a clip with a code version (SceneCtx.memo): the version hashes those assets
   * only, so an id outside it is an error.
   */
  url(id: string, file?: string, named?: readonly string[]): string {
    if (named && !named.includes(id)) {
      throw new Error(`asset '${id}' is not a string in the code of this scene: write the whole id as a string literal (a table of ids is fine), so that the memo of the studio sees the asset`);
    }
    const a = this.info(id);
    if (a.kind !== 'set') {
      if (file !== undefined) throw new Error(`asset '${id}' is one file (${a.kind}), not a set: ask for it without '${file}'`);
      return a.url ?? this.base + encodePath(a.path);
    }
    if (file === undefined) throw new Error(`asset '${id}' is a set (folder ${a.path}/): name a file inside it`);
    if (!a.files?.includes(file)) throw new Error(`asset '${id}': the set has no file '${file}'`);
    return `${this.base}${encodePath(a.path)}/${encodePath(file)}`;
  }
}
