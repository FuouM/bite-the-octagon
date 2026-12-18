import { describe, expect, it } from 'bun:test';
import { parseRate, RATE_TOLERANCE, ratesMatch } from '../src/rate.ts';

describe('parseRate', () => {
  it('reads fractions, decimal fractions and decimals', () => {
    expect(parseRate('30/1')).toBe(30);
    expect(parseRate('2997/100')).toBeCloseTo(29.97, 12);
    expect(parseRate('29.97/1')).toBeCloseTo(29.97, 12);
    expect(parseRate('30000/1001')).toBeCloseTo(29.97002997, 8);
    expect(parseRate('29.97')).toBeCloseTo(29.97, 12);
    expect(parseRate(' 60 / 1 ')).toBe(60);
    expect(parseRate(24)).toBe(24);
  });

  it('gives undefined for a zero denominator, a rate <= 0 and text that is not a rate', () => {
    for (const bad of ['0/0', '30/0', '0/1', '-30/1', '30/-1', '', 'abc', '30/1/1', '30fps', '1/2/', 'NaN', 'Infinity']) {
      expect(parseRate(bad)).toBeUndefined();
    }
    expect(parseRate(undefined)).toBeUndefined();
    expect(parseRate(0)).toBeUndefined();
    expect(parseRate(Number.NaN)).toBeUndefined();
  });
});

describe('ratesMatch', () => {
  it('passes the same rate in other forms', () => {
    expect(ratesMatch('2997/100', 29.97)).toBe(true);
    expect(ratesMatch('29.97/1', 29.97)).toBe(true);
    expect(ratesMatch('30/1', 30)).toBe(true);
    expect(ratesMatch('60000/1000', 60)).toBe(true);
    // The exact NTSC rates against the decimal fps of video.json: 1.0e-6 relative.
    expect(ratesMatch('30000/1001', 29.97)).toBe(true);
    expect(ratesMatch('24000/1001', 23.976)).toBe(true);
    expect(ratesMatch('60000/1001', 59.94)).toBe(true);
    expect(ratesMatch('2997/100', 30000 / 1001)).toBe(true);
  });

  it('fails a different rate', () => {
    expect(ratesMatch('30/1', 29.97)).toBe(false);
    expect(ratesMatch('2997/100', 30)).toBe(false);
    expect(ratesMatch('30000/1001', 30)).toBe(false);
    expect(ratesMatch('25/1', 24)).toBe(false);
    expect(ratesMatch('2398/100', 23.976)).toBe(false);
  });

  it('fails an unknown rate', () => {
    expect(ratesMatch('0/0', 30)).toBe(false);
    expect(ratesMatch(undefined, 30)).toBe(false);
    expect(ratesMatch('30/1', 0)).toBe(false);
  });

  it('has a tolerance between the NTSC approximation and a real mismatch', () => {
    const ntsc = Math.abs(30000 / 1001 - 29.97) / 29.97;
    const mismatch = Math.abs(30 - 29.97) / 29.97;
    expect(ntsc).toBeLessThan(RATE_TOLERANCE / 5);
    expect(mismatch).toBeGreaterThan(RATE_TOLERANCE * 50);
  });
});
