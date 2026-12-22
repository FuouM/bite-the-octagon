// Board of the joints and the soft bodies of `@pve/engine/physics`: a flag in the wind, a curtain that lets go, a cloth
// that falls over boxes and a ball, a lantern on a rope that a ball hits, a sign on hinges and a jointed doll that falls.
// `bun run pve board video/scenes/physics-board.ts -p sardine --at 0.02,0.2,0.4,0.6,0.8,0.98 --sheet <png>`: one second of
// the board is `SECONDS` of the world. With `--video <mp4> --seconds 4` it moves at its own speed.
import * as THREE from 'three';
import { Scene, type Frame } from '@pve/engine/scene';
import { NO_FILM_POST } from '@pve/engine/post';
import { bake, type Baked, type BodySpec, type JointSpec, type Pose, type SoftSpec } from '@pve/engine/physics';

type V = [number, number, number];
const SECONDS = 4;
/** When the curtain lets go, and when the cloth and the doll start to fall (s). */
const LET_GO = 1.6, DROP = 0.4;
const at = (x: number, y: number, z: number): Pose => ({ p: [x, y, z], q: [0, 0, 0, 1] });

/** The bodies, each with its colour (null: not drawn). */
const bodies: BodySpec[] = [];
const colours: (string | null)[] = [];
const add = (b: BodySpec, colour: string | null) => { colours.push(colour); return bodies.push(b) - 1; };
const joints: JointSpec[] = [];

add({ shape: { kind: 'box', half: [12, 0.5, 8] }, pose: at(0, -0.5, 0), type: 'fixed' }, '#c9c2b0');
// what the cloth falls on
add({ shape: { kind: 'box', half: [0.35, 0.35, 0.35] }, pose: at(-0.55, 0.35, 1.5), type: 'fixed' }, '#3b6ea5');
add({ shape: { kind: 'ball', r: 0.45 }, pose: at(0.35, 0.45, 1.6), type: 'fixed' }, '#d9a520');
// the lantern on its rope, and the ball that hits it
const lantern = add({ shape: { kind: 'box', half: [0.16, 0.22, 0.16] }, pose: at(2.4, 1.18, 0.8), density: 60 }, '#e8593b');
add({ shape: { kind: 'ball', r: 0.14 }, pose: at(4.6, 1.25, 0.8), vel: [-5, 1.2, 0], density: 160, wakeAt: 0.8 }, '#2f2f38');
// the sign on its hinge, pushed open to its limit
const post = add({ shape: { kind: 'box', half: [0.06, 1.2, 0.06] }, pose: at(-3.4, 1.2, 2.2), type: 'fixed' }, '#6b4a2f');
const sign = add({ shape: { kind: 'box', half: [0.45, 0.28, 0.03] }, pose: at(-2.85, 1.9, 2.2), spin: [0, 5, 0], density: 80 }, '#efe6cf');
joints.push({ kind: 'hinge', a: post, b: sign, at: [-3.34, 1.9, 2.2], axis: [0, 1, 0], limits: [-1.2, 1.2] });
// the doll: a trunk, a head and four limbs of two parts. The elbows and the knees are hinges that bend one way.
{
  const X = 3.9, Y = 2.1, Z = 2.0, C = '#8a5a83';
  const part = (x: number, y: number, h: number, r: number) =>
    add({ shape: { kind: 'capsule', halfHeight: h, r }, pose: at(X + x, Y + y, Z), wakeAt: DROP, spin: [0.6, 0, 1.6], density: 200, damping: [0.05, 0.6] }, C);
  const trunk = part(0, 0, 0.2, 0.15);
  const head = add({ shape: { kind: 'ball', r: 0.15 }, pose: at(X, Y + 0.55, Z), wakeAt: DROP, density: 150 }, '#e6b89c');
  joints.push({ kind: 'ball', a: trunk, b: head, at: [X, Y + 0.38, Z] });
  for (const s of [-1, 1]) {
    const upper = part(s * 0.25, 0.08, 0.1, 0.06), fore = part(s * 0.25, -0.26, 0.1, 0.05);
    joints.push({ kind: 'ball', a: trunk, b: upper, at: [X + s * 0.22, Y + 0.24, Z] });
    joints.push({ kind: 'hinge', a: upper, b: fore, at: [X + s * 0.25, Y - 0.09, Z], axis: [1, 0, 0], limits: [-2.3, 0] });
    const thigh = part(s * 0.1, -0.5, 0.13, 0.07), shin = part(s * 0.1, -0.92, 0.13, 0.06);
    joints.push({ kind: 'ball', a: trunk, b: thigh, at: [X + s * 0.1, Y - 0.3, Z] });
    joints.push({ kind: 'hinge', a: thigh, b: shin, at: [X + s * 0.1, Y - 0.71, Z], axis: [1, 0, 0], limits: [0, 2.3] });
  }
}

const row = (n: number, step = 1) => Array.from({ length: n }, (_, i) => i * step);
const soft: SoftSpec[] = [
  { kind: 'cloth', at: [-4.6, 3.1, 0], du: [0.07, 0, 0], dv: [0, -0.07, 0], cols: 27, rows: 17, pins: row(17, 27), wind: (t) => [6 + 2 * Math.sin(t * 2), 0.5, 1.5] },
  { kind: 'cloth', at: [-0.9, 3.2, -2], du: [0.08, 0, 0], dv: [0, -0.08, 0], cols: 25, rows: 22, pins: row(25, 4).filter((i) => i < 25), release: LET_GO, selfContact: true, wind: () => [0.4, 0, 0.8] },
  { kind: 'cloth', at: [-1.15, 1.75, 0.6], du: [0.07, 0, 0], dv: [0, 0, 0.07], cols: 31, rows: 28, pins: [0, 30, 31 * 27, 31 * 28 - 1], release: DROP, selfContact: true, friction: 0.8 },
  { kind: 'rope', from: [2.4, 3, 0.8], to: [2.4, 1.4, 0.8], n: 17, pins: [0], attach: [{ i: 16, body: lantern }], mass: 0.1 },
];
const SOFT_COLOURS = ['#c8372d', '#2e7d6b', '#e9dcc0', '#4a3626'];

export default class PhysicsBoard extends Scene {
  private baked!: Baked;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 60);
  private meshes: (THREE.Object3D | null)[] = [];
  private cloths: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[] = [];
  private rope!: THREE.InstancedMesh;

  override async init() {
    this.baked = await bake({ t0: 0, t1: SECONDS, bodies, joints, soft });
    const r = this.ctx.renderer;
    r.shadowMap.enabled = true;
    const mat = (c: string, side: THREE.Side = THREE.FrontSide) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, side });
    this.meshes = bodies.map((b, i) => {
      const c = colours[i];
      if (!c) return null;
      const s = Array.isArray(b.shape) ? b.shape[0]! : b.shape;
      const g = s.kind === 'box' ? new THREE.BoxGeometry(...(s.half.map((x) => x * 2) as V))
        : s.kind === 'ball' ? new THREE.SphereGeometry(s.r, 32, 20)
        : s.kind === 'capsule' ? new THREE.CapsuleGeometry(s.r, s.halfHeight * 2, 8, 20) : new THREE.BufferGeometry();
      return this.put(new THREE.Mesh(g, mat(c)));
    });
    this.baked.soft.forEach((s, i) => {
      if (s.rows > 1) this.cloths[i] = this.put(new THREE.Mesh(s.geometry(), mat(SOFT_COLOURS[i]!, THREE.DoubleSide)));
      else this.rope = this.put(new THREE.InstancedMesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 8), mat(SOFT_COLOURS[i]!), s.count - 1));
    });
    const pole = this.put(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.3), mat('#6b6b70')));
    pole.position.set(-4.64, 1.65, 0);
    const bar = this.put(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4), mat('#6b6b70')));
    bar.position.set(0.06, 3.23, -2);
    bar.rotation.z = Math.PI / 2;
    const sun = new THREE.DirectionalLight('#fff2dc', 3);
    sun.position.set(-4, 8, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.03;
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 6, bottom: -6, far: 25 });
    this.scene.add(sun, new THREE.HemisphereLight('#bcd4f2', '#8a7a62', 1.1));
    this.scene.background = new THREE.Color('#a9c4d8');
    this.cam.position.set(0.1, 4.6, 9.4);
    this.cam.lookAt(0.1, 1.2, 0);
  }

  private put<T extends THREE.Mesh>(m: T): T {
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    this.scene.add(m);
    return m;
  }

  render(f: Frame, out: THREE.WebGLRenderTarget) {
    // a still board is one second long, a video one has the length of the world
    const t = f.end - f.start > 1.5 ? f.lt : f.lt * SECONDS;
    this.meshes.forEach((m, i) => { if (m) this.baked.pose(i, t, m.position, m.quaternion); });
    this.baked.soft.forEach((s, i) => {
      if (this.cloths[i]) { s.update(this.cloths[i]!.geometry, t); return; }
      const p = s.positions(t), a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4();
      for (let k = 0; k < s.count - 1; k++) {
        a.fromArray(p, k * 3); b.fromArray(p, k * 3 + 3);
        const l = a.distanceTo(b);
        q.setFromUnitVectors(up, b.clone().sub(a).divideScalar(l || 1));
        this.rope.setMatrixAt(k, m.compose(a.add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, l, 1)));
      }
      this.rope.instanceMatrix.needsUpdate = true;
    });
    const r = this.ctx.renderer;
    r.setRenderTarget(out);
    r.render(this.scene, this.cam);
    r.setRenderTarget(null);
    return NO_FILM_POST;
  }

  override dispose() {
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}
