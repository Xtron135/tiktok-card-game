// Clean stop for long-running spikes on Windows.
// Putting the console in raw mode means Ctrl+C reaches us as a key press instead of a console-wide
// Ctrl+C event, so cmd.exe never asks "Terminate batch job (Y/N)?" and run.bat returns to its menu.

/** Calls onStop once when the user presses Q, Esc or Ctrl+C. Returns a function that restores the console. */
export function onStopKeys(onStop) {
  let fired = false;
  const fire = () => { if (!fired) { fired = true; restore(); onStop(); } };
  const handler = (buf) => {
    const k = buf.toString();
    if (k === '\u0003' || k === 'q' || k === 'Q' || k === '\u001b') fire();
  };
  const tty = process.stdin.isTTY;
  if (tty) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', handler);
  }
  process.on('SIGINT', fire);   // non-TTY fallback
  process.on('SIGTERM', fire);
  function restore() {
    if (tty) {
      process.stdin.off('data', handler);
      try { process.stdin.setRawMode(false); } catch { /* ignore */ }
      process.stdin.pause();
    }
  }
  return restore;
}
