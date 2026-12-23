// What the character page (character.html) and the dev server (scripts/api-character.ts) tell each other.

/** A character that the page can show: a scene module whose default export is `rigBoard(...)` of @pve/engine/rig. */
export interface CharacterBoard {
  project: string;
  /** The file name of the module in `video/scenes/`, without `.ts`. */
  board: string;
  /** What the first comment line of the file says it is. */
  about: string;
}

/** An event of `GET /api/character/events`. */
export type CharacterEvent =
  /** The first event of a connection. */
  | { type: 'hello' }
  /** A source file changed: `boards` are the `<project>/<board>` whose code reaches it. */
  | { type: 'change'; file: string; boards: string[] }
  /** A scene file came or went: the list of characters can be another one. */
  | { type: 'list' };

export const boardKey = (b: Pick<CharacterBoard, 'project' | 'board'>) => `${b.project}/${b.board}`;
