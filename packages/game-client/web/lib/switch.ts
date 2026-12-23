/**
 * Switch between the game and the Studio from the browser (run.bat launcher: only one runs at a time).
 * Shows a full-page "Starting…" cover, waits until the other app answers, then opens it in this tab.
 */
/** Same host name as this page, so switching also works from another device on the network. */
export const GAME_URL = `http://${location.hostname}:7420/game.html`;
export const STUDIO_URL = `http://${location.hostname}:7430/studio.html`;

function cover(text: string): HTMLDivElement {
  const d = document.createElement('div');
  d.setAttribute('style', 'position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;'
    + 'background:#0d0f14f0;color:#e8e6e3;font:600 26px "Segoe UI",system-ui,sans-serif;text-align:center');
  d.innerHTML = `<div style="font-size:54px">⏳</div><div class="t"></div><div class="s" style="font-size:16px;color:#8b93a7"></div>`;
  (d.querySelector('.t') as HTMLElement).textContent = text;
  document.body.appendChild(d);
  return d;
}

/** Call after the current app accepted the switch. */
export async function waitAndGo(url: string, text: string, sub = ''): Promise<void> {
  const d = cover(text);
  const s = d.querySelector('.s') as HTMLElement;
  s.textContent = sub;
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, 900)); // let the old app close first
  while (Date.now() - t0 < 120_000) {
    try {
      await fetch(url, { mode: 'no-cors', cache: 'no-store' });
      location.href = url;
      return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
    s.textContent = `${sub} ${Math.round((Date.now() - t0) / 1000)} s`;
  }
  s.textContent = 'It is taking long: look at the run.bat window for messages.';
}
