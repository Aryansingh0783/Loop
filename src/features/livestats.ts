import { $, active, hooks, invoke } from '../app';
import { addSample, estimateTokensPerSecond, meters, speedText, visibleChars, type Sample } from '../core/livestats';
import type { LiveStats } from '../core/ipc.gen';
/* The status bar's live meters while a chat is running: reply speed, processor, graphics card and memory.
 * Numbers come from core/livestats.ts; the machine is read by the Rust `live_stats` command every two seconds, and only
 * while a running session is on screen and the window is visible, so an idle app costs nothing. */

let reading: LiveStats | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let ticks = 0;
let fetching = false;
/** Bumped whenever polling stops, so a read that was still in flight cannot repaint the next chat with old numbers. */
let generation = 0;

const set = (id: string, m: { text: string; title: string; hot?: boolean } | null) => {
  const el = $(id);
  if (!el) return;
  el.hidden = !m;
  if (!m) return;
  el.textContent = m.text;
  el.title = m.title;
  el.classList.toggle('hot', Boolean(m.hot));
};

function render() {
  const s = active();
  const box = $('liveStats');
  if (!box) return;
  const on = Boolean(s && s.status === 'running');
  box.hidden = !on;
  if (!on) return;
  const est = estimateTokensPerSecond((s.tokSamples as Sample[]) || [], performance.now());
  set('lsTok', speedText(est, s.genSpeed || null));
  const m = meters(reading);
  set('lsCpu', m.cpu && { ...m.cpu, text: `CPU ${m.cpu.text}` });
  set('lsGpu', m.gpu && { ...m.gpu, text: `GPU ${m.gpu.text}` });
  set('lsRam', m.ram && { ...m.ram, text: `RAM ${m.ram.text}` });
}

async function read() {
  if (fetching) return;
  fetching = true;
  const mine = generation;
  let got: LiveStats | null = null;
  try {
    got = (await invoke('live_stats')) as LiveStats;
  } catch {
    got = null;
  }
  fetching = false;
  if (mine !== generation) return;
  reading = got;
  render();
}

function sync() {
  const s = active();
  const want = Boolean(s && s.status === 'running') && !document.hidden;
  if (want && !timer) {
    ticks = 0;
    read();
    // redraw every second (the speed changes quickly), read the machine every second tick
    timer = setInterval(() => {
      if (++ticks % 2 === 0) read();
      else render();
    }, 1000);
  } else if (!want && timer) {
    clearInterval(timer);
    timer = null;
    reading = null;
    generation++;
  }
  render();
}

hooks.output.push((s, chunk) => {
  const n = visibleChars(String(chunk));
  if (n > 0) s.tokSamples = addSample((s.tokSamples as Sample[]) || [], performance.now(), n);
  // the first text of a session that has just started: make sure the meters are running
  if (s === active() && !timer) sync();
});
hooks.launched.push(sync);
hooks.boot.push(() => {
  document.addEventListener('visibilitychange', sync);
  sync();
});
hooks.view.push(sync);
hooks.tabs.push(sync);
hooks.exit.push(sync);
