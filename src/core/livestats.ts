/* The numbers behind the status bar's live meters: reply speed, processor, memory and graphics card.
 *
 * Reply speed is an estimate for most agents. They do not report tokens as they stream, only text, so it is the
 * characters that arrived in the last few seconds divided by four (a token is about four characters of English).
 * Local llama.cpp models also print their own speed after each reply; that real figure is shown when no reply
 * is streaming. See features/livestats.ts for how these are wired up. */
import type { LiveStats } from './ipc.gen';

/** One arrival of text: when, and how many visible characters. */
export type Sample = [at: number, chars: number];

export const WINDOW_MS = 4000;
/** No text for this long means no reply is streaming. */
export const IDLE_MS = 2500;
const CHARS_PER_TOKEN = 4;

// colour and cursor sequences, OSC titles and bare control characters: none of them is text a person reads
// eslint-disable-next-line no-control-regex
const NOISE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]|[\x00-\x08\x0b-\x1f\x7f]/g;

/** The characters in a chunk of terminal output that a person would read. */
export function visibleChars(chunk: string): number {
  return chunk.replace(NOISE, '').replace(/\s+/g, ' ').trim().length;
}

/** Add an arrival and drop what fell out of the window. Returns the list to keep. */
export function addSample(samples: Sample[], now: number, chars: number): Sample[] {
  const kept = samples.filter((s) => now - s[0] <= WINDOW_MS);
  if (chars > 0) kept.push([now, chars]);
  return kept;
}

/** Tokens per second from the recent arrivals, or null when nothing is streaming. */
export function estimateTokensPerSecond(samples: Sample[], now: number): number | null {
  const recent = samples.filter((s) => now - s[0] <= WINDOW_MS);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (!first || !last || now - last[0] > IDLE_MS) return null;
  const chars = recent.reduce((n, s) => n + s[1], 0);
  // at least one second, so the first chunk of a reply does not read as a huge burst
  const seconds = Math.max(1, (now - first[0]) / 1000);
  return chars / CHARS_PER_TOKEN / seconds;
}

const gb = (mib: number) => (mib / 1024).toFixed(1);
const pct = (n: number) => `${Math.round(n)}%`;

export interface Meter {
  text: string;
  title: string;
  /** Over 90%: drawn in the warning colour. */
  hot: boolean;
}

export interface Meters {
  cpu: Meter | null;
  gpu: Meter | null;
  ram: Meter | null;
}

/** What to print for a reading; a part the machine could not report is null and is not drawn. */
export function meters(s: LiveStats | null): Meters {
  if (!s) return { cpu: null, gpu: null, ram: null };
  const cpu = s.cpuPct == null ? null : { text: pct(s.cpuPct), title: 'Processor load, all cores together', hot: s.cpuPct > 90 };
  const ram =
    s.ramUsedMib == null || !s.ramTotalMib
      ? null
      : {
          text: `${gb(s.ramUsedMib)}/${gb(s.ramTotalMib)} GB`,
          title: 'System memory in use by every program together',
          hot: s.ramUsedMib / s.ramTotalMib > 0.9
        };
  const gpu =
    s.gpuPct == null
      ? null
      : {
          text: pct(s.gpuPct),
          title: `Graphics card load${s.vramUsedMib != null && s.vramTotalMib ? `. Its own memory: ${gb(s.vramUsedMib)} of ${gb(s.vramTotalMib)} GB in use` : ''}`,
          hot: s.gpuPct > 90
        };
  return { cpu, gpu, ram };
}

/** The speed to print: a streaming estimate (with a tilde), else the last real figure, else nothing. */
export function speedText(estimate: number | null, lastReal: number | null): { text: string; title: string } | null {
  if (estimate != null) {
    return { text: `~${estimate >= 10 ? Math.round(estimate) : estimate.toFixed(1)} tok/s`, title: 'Reply speed, estimated from the text arriving (about four characters to a token)' };
  }
  if (lastReal) return { text: `${Math.round(lastReal * 10) / 10} tok/s`, title: "The model's own figure for its last reply" };
  return null;
}
