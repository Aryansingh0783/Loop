import { describe, expect, it } from 'vitest';
import { addSample, estimateTokensPerSecond, meters, speedText, visibleChars } from './livestats';

describe('visibleChars', () => {
  it('counts the text, not the colours or cursor moves', () => {
    expect(visibleChars('\x1b[38;2;1;2;3mhello\x1b[0m world')).toBe(11);
    expect(visibleChars('\x1b[2K\x1b[1G\r\n')).toBe(0);
    expect(visibleChars('\x1b]0;title\x07abc')).toBe(3);
  });
  it('collapses runs of whitespace', () => {
    expect(visibleChars('a      b\r\n\r\n c')).toBe(5);
  });
});

describe('estimateTokensPerSecond', () => {
  it('is chars over four, per second of the window', () => {
    let s = addSample([], 1000, 40);
    s = addSample(s, 2000, 40);
    s = addSample(s, 3000, 40);
    // 120 chars = 30 tokens over 2 s (first arrival to now)
    expect(estimateTokensPerSecond(s, 3000)).toBe(15);
  });
  it('does not read a first small chunk as a burst', () => {
    expect(estimateTokensPerSecond(addSample([], 5000, 40), 5000)).toBe(10); // 10 tokens over a floor of 1 s
  });
  it('is null once the text stopped, and forgets old arrivals', () => {
    const s = addSample([], 1000, 100);
    expect(estimateTokensPerSecond(s, 1000 + 2600)).toBeNull();
    expect(addSample(s, 9000, 4)).toEqual([[9000, 4]]);
  });
});

describe('meters', () => {
  it('prints what the machine reported and leaves out the rest', () => {
    const m = meters({ cpuPct: 37.4, ramUsedMib: 11468, ramTotalMib: 32768, gpuPct: null, vramUsedMib: null, vramTotalMib: null });
    expect(m.cpu?.text).toBe('37%');
    expect(m.ram?.text).toBe('11.2/32.0 GB');
    expect(m.gpu).toBeNull();
    expect(meters(null)).toEqual({ cpu: null, gpu: null, ram: null });
  });
  it('marks a nearly full resource', () => {
    const m = meters({ cpuPct: 95, ramUsedMib: 31000, ramTotalMib: 32768, gpuPct: 99, vramUsedMib: 11000, vramTotalMib: 12288 });
    expect([m.cpu?.hot, m.ram?.hot, m.gpu?.hot]).toEqual([true, true, true]);
    expect(m.gpu?.title).toContain('10.7 of 12.0 GB');
  });
});

describe('speedText', () => {
  it('prefers the streaming estimate, marked with a tilde, then the real last figure', () => {
    expect(speedText(42.4, 18.8)?.text).toBe('~42 tok/s');
    expect(speedText(7.26, null)?.text).toBe('~7.3 tok/s');
    expect(speedText(null, 18.84)?.text).toBe('18.8 tok/s');
    expect(speedText(null, null)).toBeNull();
  });
});
