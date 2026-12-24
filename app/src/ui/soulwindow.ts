// The SoulWindow theme / accent / density controller, created once per page (studio and player).
import { createSoulWindow, themeMenuItems, type LayoutPref } from 'soulwindow/runtime';
import { barMenu } from 'soulwindow/vanilla';
import { PLAYER_OPTIONS, SW_OPTIONS } from './soulwindow-options';

/** The site build sets VITE_PVE_DATA (vite.site.config.ts). */
const PLAYER = import.meta.env.VITE_PVE_DATA !== undefined;

export const sw = createSoulWindow(PLAYER ? PLAYER_OPTIONS : SW_OPTIONS);

const LAYOUTS: { pref: LayoutPref; label: string }[] = [
  { pref: 'auto', label: 'Layout: Auto' },
  { pref: 'desktop', label: 'Layout: Desktop' },
  { pref: 'mobile', label: 'Layout: Mobile' },
];

/** The "Theme" menu for a `.daw-menubar`, shared by the studio and the player. The player's also sets the layout. */
export const themeMenu = () => barMenu({ label: 'Theme', items: () => themeMenuItems(sw, { system: false, layouts: PLAYER ? LAYOUTS : [] }) });

/**
 * Calls `fn` after each theme or accent change. Canvas code reads its colours with `readTokens()` at
 * start and again here: readTokens walks every stylesheet, so never per frame.
 */
export function onTheme(fn: () => void): () => void {
  let key = `${sw.theme()}|${sw.accent()}`;
  return sw.subscribe((s) => {
    const next = `${s.theme}|${s.accent}`;
    if (next === key) return;
    key = next;
    fn();
  });
}
