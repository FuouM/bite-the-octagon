// The SoulWindow theme / accent / density controller, created once per page (studio and player).
import { createSoulWindow, themeMenuItems } from 'soulwindow/runtime';
import { barMenu } from 'soulwindow/vanilla';
import { SW_OPTIONS } from './soulwindow-options';

export const sw = createSoulWindow(SW_OPTIONS);

/** The "Theme" menu for a `.daw-menubar`, shared by the studio and the player. */
export const themeMenu = () => barMenu({ label: 'Theme', items: () => themeMenuItems(sw, { system: false }) });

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
