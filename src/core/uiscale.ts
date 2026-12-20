/* Interface size. CSS pixels already follow the display's scale (100%, 150%, 200%), but two things do not:
 * the desktop's text-size setting (Cinnamon/GNOME text scaling, Windows "Make text bigger") and how much
 * room the screen has. The window is laid out for a 1440 x 900 logical screen; a smaller one (a 1366 x 768
 * laptop, or 1920 x 1080 at 150%) gets a slightly smaller interface so it fits, a larger one a slightly
 * larger interface so text is not tiny. The user's own Ctrl + / Ctrl - choice multiplies on top. */

const DESIGN_W = 1440;
const DESIGN_H = 900;

/** The automatic zoom for a screen of `w` x `h` logical px and a desktop text scale. */
export function fitZoom(w: number, h: number, textScale = 1): number {
  if (!(w > 0 && h > 0)) return 1;
  const ratio = Math.min(w / DESIGN_W, h / DESIGN_H);
  // follow the screen part of the way: a 1366 x 768 laptop gets 0.91, a 2560 x 1440 monitor 1.2
  const fit = Math.min(1.2, Math.max(0.88, 1 + (ratio - 1) * 0.6));
  const text = Number.isFinite(textScale) && textScale > 0 ? Math.min(2, Math.max(0.75, textScale)) : 1;
  return Math.round(Math.min(2, Math.max(0.8, fit * text)) * 100) / 100;
}

/** The zoom applied: automatic size times the user's own multiplier, within what stays usable. */
export function totalZoom(auto: number, user: number): number {
  const u = Number.isFinite(user) && user > 0 ? user : 1;
  return Math.round(Math.min(2.5, Math.max(0.6, auto * u)) * 100) / 100;
}
