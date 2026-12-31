// Turns decoder numbers into one line of advice, and works out camera exposure steps. Pure functions.

/** s: averaged view of the last second. */
export function advice(s) {
  if (!s.found) return s.waited > 4 ? "Looking for the code. Point the camera at the sender's screen and fill the picture with it." : "Looking for the code…";
  if (s.white < 85) return "The picture is dark. Turn the sending screen's brightness up.";
  const g = s.ok[0], b = s.planes === 3 ? s.ok[2] : s.ok[0];
  if (g < 0.5) {
    if (s.fill < 0.7) return `Move closer: the code fills only ${Math.round(s.fill * 100)}% of the picture.`;
    if (s.blend) return "Many frames are caught mid-change. Choose fewer frames a second on the sender.";
    return "Hard to read. Hold still, or choose a lower density on the sender.";
  }
  if (b < 0.6) return s.fill < 0.75 ? `Receiving. Move closer for more speed: the code fills ${Math.round(s.fill * 100)}% of the picture.` : "Receiving, but some colour layers are lost. A lower density may be faster.";
  if (b > 0.97 && g > 0.97 && s.px > 3.2) return "Reading cleanly. You can try a higher density on the sender.";
  return "Receiving. Hold still.";
}

/** Share of the picture that the code fills, from its four corner points (order TL TR BL BR). */
export function fillShare(c, w, h) {
  const xs = [c[0], c[2], c[4], c[6]], ys = [c[1], c[3], c[5], c[7]];
  return Math.max((Math.max(...xs) - Math.min(...xs)) / w, (Math.max(...ys) - Math.min(...ys)) / h);
}

/**
 * Next manual exposure for cameras that allow it. A capture that spans a frame change is a blend of two
 * frames, so exposure is held to a sixteenth of a sender frame and brightness comes from the gain instead.
 * Times are in 100 microsecond units, as in the Image Capture API.
 */
export function nextExposure(cur, caps, senderFps, white) {
  const clamp = (v, c) => Math.min(c.max, Math.max(c.min, v));
  const short = clamp(10000 / (senderFps * 16), caps.exposureTime);
  const long = clamp(10000 / (senderFps * 6), caps.exposureTime);
  let { time, iso } = cur ?? { time: short, iso: caps.iso ? clamp(800, caps.iso) : 0 };
  if (cur) {
    const f = white > 242 ? 0.75 : white < 60 ? 1.6 : white < 150 ? 1.25 : white < 185 ? 1.1 : 1;
    if (f === 1) return cur;
    if (f < 1) { if (time > short) time = Math.max(short, time * f); else if (caps.iso) iso = clamp(iso * f, caps.iso); else time = clamp(time * f, caps.exposureTime); }
    else if (caps.iso && iso < caps.iso.max * 0.98) iso = clamp(iso * f, caps.iso);
    else time = Math.min(long, time * f);
  }
  const step = caps.exposureTime.step || 1;
  return { time: Math.max(caps.exposureTime.min, Math.round(time / step) * step), iso: Math.round(iso) };
}
