// Benchmark of the track sampler (figure/mocap.ts): 8 figures a frame each sample the pose (the fields of a Teto-sized
// rig, a choice among them), the root and the face of a 3 min track at 30 fps, on a 24 fps hold. CPU only: the
// retarget runs in the bake, not in a frame. Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from '../bench/kit';
import type { EffectBench } from '../bench/types';

export const bench: EffectBench[] = [
  defineBench({
    id: 'figure.mocap',
    kind: 'helper',
    async setup() {
      const m = await import('./mocap');
      const n = 5400, fields = [...m.MOCAP_BODY_FIELDS.map((f) => f.path), 'handR', 'handL', 'eyeOpenR', 'eyeOpenL', 'look.0', 'look.1', 'browLift', 'mouthShape.open'], faceCols = [...m.MOCAP_FACE, ...m.MOCAP_GAZE];
      const time = new Float64Array(n), pose = new Float32Array(n * fields.length), root = new Float32Array(n * 3), face = new Float32Array(n * faceCols.length);
      for (let i = 0; i < n; i++) time[i] = i / 29.97;
      for (let i = 0; i < pose.length; i++) pose[i] = Math.sin(i * 0.37) * 0.5;
      for (let i = 0; i < n; i++) pose[i * fields.length + fields.indexOf('handR')] = i % 7 < 3 ? 1 : 0;
      const sha = '0'.repeat(64), ch = (file: string, dims: number[], extra = {}) => ({ file, dims, sha256: sha, ...extra });
      const header = {
        v: 1, kind: m.TRACK_KIND, source: { asset: 'clip', file: 'clip.mp4', sha256: sha, fps: 29.97, frames: n, size: [1080, 1920], from: 0, to: n / 29.97 },
        sync: { offset: 0, speed: 1, from: 'manual' }, person: { id: 1, pick: 'largest' }, clean: { threshold: 0.3, gap: 0.25, smooth: 0.04 },
        channels: {
          time: ch('b.time.f64', [n]), root: ch('b.root.f32', [n, 3]), face: ch('b.face.f32', [n, faceCols.length], { fields: faceCols }),
          'pose.rig': ch('b.pose.rig.f32', [n, fields.length], { fields, rig: 'rig', choices: { handR: ['open', 'fist'], handL: ['open', 'fist'] } }),
        },
        models: [], use: 'unknown',
      };
      const v = m.validateTrack(header);
      if (!v.header) throw new Error(v.problems.join('; '));
      return { trk: new m.Mocap(v.header, { time, root, face, pose: { rig: pose } }), t: 0, sink: 0 };
    },
    run(_ctx, s) {
      s.t = (s.t + 1 / 60) % 170;
      for (let i = 0; i < 8; i++) {
        const u = s.t + i * 0.31, o = { hold: 24 };
        const p = s.trk.pose<{ yaw: number }>('rig', u, o);
        s.sink += p.yaw + s.trk.root(u, o)[0] + s.trk.face(u, o).open;
      }
    },
  }),
];
