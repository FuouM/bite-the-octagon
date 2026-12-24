import { describe, expect, test } from 'bun:test';
import { Lyrics } from '@pve/engine/lyrics';
import {
  EASE, EXPRESSION, HAND, Lathe, Skeleton, Xf, autoBlink, autoGaze, blend, expression, handPose, ik2, keyed,
  limbFrame, lipSync, solveHand, spring, springs, squash, syllableViseme, visemeShape, type Keyframe,
} from '@pve/engine/puppet';

describe('puppet engine', () => {
  test('exact spring solver stays stable at high natural frequency and matches analytical step', () => {
    // High frequency (hz=25) would blow up forward Euler at rate=60 (w*dt = 2.62 > 2); exact solver stays bounded
    const v = spring((t) => (t >= 0 ? 100 : 0), 0.1, { hz: 25, zeta: 0.35, rate: 60, window: 1 });
    expect(Number.isFinite(v)).toBe(true);
    expect(v).toBeGreaterThan(95);
    expect(v).toBeLessThan(105);

    // Critically damped (zeta=1) never overshoots a step input
    for (const t of [0.02, 0.05, 0.1, 0.25, 0.5]) {
      const vc = spring((u) => (u >= 0 ? 100 : 0), t, { hz: 4, zeta: 1, rate: 60, window: 1 });
      expect(vc).toBeGreaterThanOrEqual(0);
      expect(vc).toBeLessThanOrEqual(100.001);
    }

    // Overdamped (zeta=2) approaches monotonically and stays finite
    const vo = spring((u) => (u >= 0 ? 50 : 0), 0.15, { hz: 3, zeta: 2, rate: 60, window: 1.5 });
    expect(vo).toBeGreaterThan(20);
    expect(vo).toBeLessThan(50);

    // Determinism: same time produces identical values across calls
    const a = springs((u) => [Math.sin(u * 4), Math.cos(u * 2)], 1.234, [{ hz: 3, zeta: 0.3 }, { hz: 6, zeta: 0.8 }]);
    const b = springs((u) => [Math.sin(u * 4), Math.cos(u * 2)], 1.234, [{ hz: 3, zeta: 0.3 }, { hz: 6, zeta: 0.8 }]);
    expect(a).toEqual(b);
  });

  test('blend with rest defaults avoids pops on omitted keys', () => {
    const rest = { squash: 1, pitch: 0, hip: [0, 0, 0] as [number, number, number] };
    const a: Partial<typeof rest> = { pitch: 0.2 };
    const b: Partial<typeof rest> = { squash: 1.2, hip: [0, 40, 0] };
    const mid = blend(a, b, 0.5, rest);
    expect(mid.squash).toBeCloseTo(1.1, 6);
    expect(mid.pitch).toBeCloseTo(0.1, 6);
    expect(mid.hip).toEqual([0, 20, 0]);
  });

  test('keyed evaluates easing curves and rest defaults cleanly', () => {
    const rest = { x: 0, y: 0 };
    const track: Keyframe<{ x: number; y?: number }>[] = [
      { at: 0, pose: { x: 0 } },
      { at: 0.5, pose: { x: 100, y: 50 }, ease: 'snap' },
      { at: 1, pose: { x: 0 }, ease: 'in' },
    ];
    const early = keyed(0.1, track, rest);
    // snap launches fast: at 20% through 0..0.5, snap(0.2) = 1 - 0.8^5 = 0.67232
    expect(early.x).toBeCloseTo(67.232, 2);
    expect(early.y).toBeCloseTo(50 * EASE.snap(0.2), 2);
    // hold curve stays at start key until u === 1
    expect(EASE.hold(0.99)).toBe(0);
    expect(EASE.hold(1)).toBe(1);
    // back curve overshoots > 1 before settling at 1
    expect(EASE.back(0.7)).toBeGreaterThan(1);
    expect(EASE.back(1)).toBeCloseTo(1, 6);
  });

  test('Skeleton, ik2 and Lathe basics stay consistent', () => {
    const sk = new Skeleton([
      { name: 'root', at: [0, 0, 0] },
      { name: 'child', parent: 'root', at: [0, -100, 0] },
    ]);
    const b = sk.solve({ root: { scale: squash(1) }, child: { move: [10, 0, 0] } });
    expect(b.child!.apply([0, -100, 0])[0]).toBeCloseTo(10, 6);

    const r = ik2({ root: [0, 0, 0], target: [0, 140, 0], l1: 100, l2: 100, pole: [0, 70, 100] });
    expect(r.mid[2]).toBeGreaterThan(0);

    const lathe = new Lathe([{ y: -100, a: 50, b: 50 }, { y: 0, a: 50, b: 50 }]);
    expect(lathe.facing(Xf.I, 0, -50)).toBeCloseTo(1, 6);
  });

  test('syllableViseme and lipSync map romaji, kana, bilabial onsets, and ghosts cleanly', () => {
    expect(syllableViseme('ka')).toEqual({ onset: null, vowel: 'a' });
    expect(syllableViseme('ma')).toEqual({ onset: 'closed', vowel: 'a' });
    expect(syllableViseme('shi')).toEqual({ onset: null, vowel: 'i' });
    expect(syllableViseme('fu')).toEqual({ onset: 'fv', vowel: 'u' });
    expect(syllableViseme('te')).toEqual({ onset: null, vowel: 'e' });
    expect(syllableViseme('to')).toEqual({ onset: null, vowel: 'o' });
    expect(syllableViseme('n')).toEqual({ onset: 'closed', vowel: 'n' });
    expect(syllableViseme('(o)')).toEqual({ onset: null, vowel: 'closed' });
    expect(syllableViseme('ぱ')).toEqual({ onset: 'closed', vowel: 'a' });
    expect(syllableViseme('キ')).toEqual({ onset: null, vowel: 'i' });

    const lyrics = new Lyrics({
      lines: [{
        i: 0, text: 'ma-te', start: 1.0, end: 1.8,
        words: [{ w: 'mate', start: 1.0, end: 1.8, syl: [[1.0, 1.4], [1.4, 1.8]], sylText: ['ma', 'te'] }],
      }],
    });
    // At syllable 'ma' onset (t = 1.0), bilabial closure pulls opening down
    const onset = lipSync(lyrics, 1.0, 0.9);
    const nucleus = lipSync(lyrics, 1.2, 0.9);
    expect(nucleus.viseme).toBe('a');
    expect(nucleus.open).toBeGreaterThan(onset.open);
    expect(lipSync(lyrics, 1.6, 0.9).viseme).toBe('e');
    // Outside lyrics with zero vocal -> closed
    expect(lipSync(lyrics, 5.0, 0).open).toBe(0);
    expect(visemeShape('u', 1).round).toBeGreaterThan(0.8);
    expect(visemeShape('i', 1).teeth).toBeGreaterThan(0.8);
  });

  test('expression presets, blending, autoBlink, and autoGaze are pure and bounded', () => {
    const mid = expression('neutral', 'happy', 0.5);
    expect(mid.smile).toBeCloseTo((EXPRESSION.neutral.smile + EXPRESSION.happy.smile) / 2, 6);
    expect(expression('blank').shine).toBe(0);
    expect(expression('shock').pupil).toBeLessThan(0.5);

    for (let t = 0; t < 10; t += 0.13) {
      const b = autoBlink(t, 1);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
      const [gx, gy] = autoGaze(t, 1);
      expect(Math.abs(gx)).toBeLessThanOrEqual(1);
      expect(Math.abs(gy)).toBeLessThanOrEqual(1);
    }
  });

  test('limbFrame and solveHand articulate 5 3D fingers and blend presets cleanly', () => {
    const f = limbFrame([0, 0, 0], [0, 100, 0], [0, 0, 1]);
    const open = solveHand(f, -1, handPose('open'), 1.2);
    const fist = solveHand(f, -1, handPose('fist'), 1.2);
    const peace = solveHand(f, -1, handPose('peace'), 1.2);
    expect(open.fingers.length).toBe(5);
    expect(open.palm.length).toBe(6);
    expect(fist.fingers[2]!.pts[2][2]).toBeGreaterThan(open.fingers[2]!.pts[2][2]);
    expect(peace.fingers[1]!.pts[2][1]).toBeGreaterThan(peace.fingers[3]!.pts[2][1]);
    const mid = handPose('open', 'fist', 0.5);
    expect(mid.curl[2]).toBeCloseTo((HAND.open.curl[2] + HAND.fist.curl[2]) / 2, 6);
  });
});
