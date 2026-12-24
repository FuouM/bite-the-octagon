// SoulWindow options, shared by the runtime controller (soulwindow.ts) and the Vite plugin's pre-paint boot script
// (vite.config.ts, vite.site.config.ts). The studio and the player share the saved theme and accent.
import type { SoulWindowOptions } from 'soulwindow/runtime';

export const SW_OPTIONS: SoulWindowOptions = { storagePrefix: 'pve-', defaultTheme: 'dark', density: 'compact' };

/** The player also has a phone layout (`data-layout` on <html>): Auto takes it on a phone, the Theme menu can set one. The studio has none. */
export const PLAYER_OPTIONS: SoulWindowOptions = { ...SW_OPTIONS, layout: 'auto', autoMobile: 'mobile', legacyLayoutKey: null };
