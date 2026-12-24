// What the web player does for sardine (app/site/player.ts reads this module). The video draws no English line of its own: the
// player's subtitles carry it, in the look of the game (Silkscreen at 8 px, capitals, an outline and a dark strip, low and centred).
import type { PlayerOption, SubtitleStyle } from '@pve/engine/options';

export const options: PlayerOption[] = [];

/** No motion blur: the picture is pixel art at 640 x 360, and a sub-frame average smears its pixels. The player hides BLUR. */
export const motionBlur = false;

/** The player's automatic quality (RES: Auto) keeps every pixel, for the same reason: it lowers the frame rate only. */
export const autoResolution = false;

export const subtitles: SubtitleStyle = {
  fonts: [
    { family: 'Silkscreen', asset: 'silkscreen-regular' },
    { family: 'DotGothic16', asset: 'dot-gothic16-regular' },
  ],
  family: "'Silkscreen', 'DotGothic16', monospace",
  size: 8,
  row: 12,
  bottom: 26,
  upper: true,
  ink: '#f4efe2',
  edge: '#0c0c14',
  back: '#0a0c14',
  on: true,
  jaWords: true,
};
