// The movie folder of a Flash scene. `pve swf init` and `pve swf import` register video/assets/swf/<movie>/ as a set of the
// project library with the id <movie>, so a clip param `movie` (or the `movie` of a shot) names an asset: the memo of the
// studio and the render segments then follow the content of the movie.
import type { SceneCtx } from '../scene';

const DOC = 'movie.json';

/** The URL of the folder of movie `movie`, with a trailing slash. */
export function movieUrl(ctx: SceneCtx, movie: string): string {
  try {
    return ctx.asset(movie, DOC).slice(0, -DOC.length);
  } catch (e) {
    throw new Error(`swf movie '${movie}': ${(e as Error).message} (a movie folder from before the library: pve assets adopt --set swf/${movie})`, { cause: e });
  }
}
