// Offline support and screen wake lock.
export function registerOffline(done) {
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
  navigator.serviceWorker.register(new URL("../sw.js", import.meta.url)).then(() => navigator.serviceWorker.ready).then(() => done?.()).catch(() => {});
}
let lock = null;
let wanted = false;
export async function keepAwake(on) {
  wanted = on;
  try {
    if (on && !lock) { lock = await navigator.wakeLock?.request("screen"); lock?.addEventListener("release", () => { lock = null; }); }
    else if (!on && lock) { await lock.release(); lock = null; }
  } catch { /* not allowed right now */ }
}
document.addEventListener("visibilitychange", () => { if (wanted && document.visibilityState === "visible") keepAwake(true); });
