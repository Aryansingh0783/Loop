import { describe, expect, it } from 'vitest';
import { fitZoom, totalZoom } from './uiscale';

describe('interface size', () => {
  it('is 1 on the screen the layout was designed for', () => {
    expect(fitZoom(1440, 900)).toBe(1);
  });
  it('shrinks a little on small laptop screens, never below 0.88 of the design', () => {
    expect(fitZoom(1366, 768)).toBeCloseTo(0.91, 2);
    expect(fitZoom(1280, 720)).toBe(0.88);
    expect(fitZoom(1024, 600)).toBe(0.88);
  });
  it('grows on large screens, up to 1.2', () => {
    expect(fitZoom(1920, 1080)).toBeCloseTo(1.12, 2);
    expect(fitZoom(3840, 2160)).toBe(1.2);
  });
  it('follows the desktop text scale', () => {
    expect(fitZoom(1440, 900, 1.25)).toBe(1.25);
    expect(fitZoom(1366, 768, 1.5)).toBeCloseTo(1.37, 2);
  });
  it('ignores nonsense input', () => {
    expect(fitZoom(0, 0)).toBe(1);
    expect(fitZoom(1440, 900, NaN)).toBe(1);
    expect(totalZoom(1.1, NaN)).toBe(1.1);
  });
  it('multiplies the user choice on top, within limits', () => {
    expect(totalZoom(1.12, 1.1)).toBe(1.23);
    expect(totalZoom(0.88, 0.5)).toBe(0.6);
  });
});
