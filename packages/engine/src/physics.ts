// Baked physics (Rapier, deterministic build): rigid bodies, joints between them, and soft bodies (cloth and
// ropes). A scene calls `bake` once in init(): the world steps at a fixed rate, every pose and every particle
// goes into a Float32Array, and the world is freed. After that a frame is a pure function of song time:
// `pose(i, t)` and `soft[i].positions(t)` sample the stored steps. No wall clock, no Math.random, fixed
// insertion order, so a bake gives the same bytes every run.
import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import * as THREE from 'three';
import { digest, memo } from './memo';
import { hash, lerp, noise2, noise3 } from './util';

type Vec3 = [number, number, number];
type Quat = [number, number, number, number];

export type ShapeSpec = (
  | { kind: 'box'; half: Vec3 }
  | { kind: 'ball'; r: number }
  | { kind: 'capsule'; halfHeight: number; r: number }
  | { kind: 'hull'; points: Float32Array }
) & {
  /** Offset of the shape in the body frame (compound bodies). */
  local?: Pose;
};

/** Position and rotation. `q` is x, y, z, w. */
export interface Pose {
  p: Vec3;
  q: Quat;
}

export interface BodySpec {
  /** One shape, or several for a compound body. */
  shape: ShapeSpec | ShapeSpec[];
  /** Pose at `t0`. */
  pose: Pose;
  /** Default `dynamic`. */
  type?: 'dynamic' | 'fixed' | 'kinematic';
  /** Kinematic bodies: the pose at song time t. Must be a pure function. */
  drive?: (t: number) => Pose;
  vel?: Vec3;
  spin?: Vec3;
  density?: number;
  friction?: number;
  restitution?: number;
  /** Linear, angular. */
  damping?: [number, number];
  gravityScale?: number;
  /**
   * A dynamic body stays kinematic (at `pose`, or on `drive`) until this song time. Then it is released
   * with the velocity of `drive` (finite difference) or `vel` and `spin`.
   */
  wakeAt?: number;
}

export interface BakeSpec {
  t0: number;
  t1: number;
  /** Simulation and storage rate. Default 120. */
  hz?: number;
  /** Default [0, -9.81, 0]. */
  gravity?: Vec3;
  bodies: BodySpec[];
  /** Joints between bodies. */
  joints?: JointSpec[];
  /** Cloth and ropes. They collide with the bodies and push the dynamic ones. */
  soft?: SoftSpec[];
}

/** A joint between bodies `a` and `b` (indices into `bodies`). Its places and its axis are in world space at `t0`. */
export interface JointSpec {
  /** `ball`: turns freely about `at`. `hinge`: turns about `axis` through `at`. `fixed`: welded as they stand.
   *  `rope`: keeps `at` on a and `atB` on b at most `length` apart. */
  kind: 'ball' | 'hinge' | 'fixed' | 'rope';
  a: number;
  b: number;
  at: Vec3;
  /** Rope: the place on b (default `at`). */
  atB?: Vec3;
  /** Rope: the longest distance (default: the distance at `t0`). */
  length?: number;
  /** Hinge: the axis (default z). */
  axis?: Vec3;
  /** Hinge: how far b can turn about `axis` against a from the pose at `t0` (rad, right-handed). Default: no limit. */
  limits?: [number, number];
  /** The two bodies also collide with each other (default false). */
  collide?: boolean;
}

export type SoftSpec = (
  /** A sheet of `cols` x `rows` particles. Particle `i + j * cols` starts at `at + i * du + j * dv`. */
  | { kind: 'cloth'; at: Vec3; du: Vec3; dv: Vec3; cols: number; rows: number }
  /** `n` particles in a line. */
  | { kind: 'rope'; from: Vec3; to: Vec3; n: number }
) & {
  /** Particles held in place, or carried by `drive`. */
  pins?: readonly number[];
  /** Moves the pinned particles as one rigid piece: the pose at song time t, applied to their start places. The
   *  identity pose leaves them there. Must be a pure function. */
  drive?: (t: number) => Pose;
  /** Particles tied to a body where they stand at `t0`. The body feels the pull. */
  attach?: readonly { i: number; body: number }[];
  /** Song time at which every pin and every tie lets go. */
  release?: number;
  /** Total mass (kg, default 0.3). */
  mass?: number;
  /** Stiffness against stretch (Hz, default 240) and against bending (Hz, default 10). A sheet that swings in the wind from
   *  one side stretches about 7% at the corner that carries it, and under 3% in 99% of its edges. */
  stiffness?: number;
  bend?: number;
  /** Half the thickness in contacts (default: a value that Rapier takes from the spacing). */
  radius?: number;
  friction?: number;
  damping?: number;
  /** The sheet also collides with itself. It costs 3 to 5 times the bake (default false). */
  selfContact?: boolean;
  /** Wind velocity at song time t (units/s). Must be a pure function. It pushes a sheet along its normals. */
  wind?: (t: number) => Vec3;
  /** How fast the wind takes the particles with it (1/s, default 3). */
  drag?: number;
  /** Gusts that ride on the wind, as a part of its speed (default 0.5). A sheet parallel to an even wind never flaps. */
  gust?: number;
};

let ready: Promise<void> | null = null;

/** Axis-angle velocity that turns q0 into q1 in dt seconds. */
function spinBetween(q0: Quat, q1: Quat, dt: number): Vec3 {
  const a = new THREE.Quaternion(q0[0], q0[1], q0[2], q0[3]);
  const d = new THREE.Quaternion(q1[0], q1[1], q1[2], q1[3]).multiply(a.invert());
  if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w);
  const s = Math.hypot(d.x, d.y, d.z);
  if (s < 1e-12) return [0, 0, 0];
  const k = (2 * Math.atan2(s, d.w)) / (s * dt);
  return [d.x * k, d.y * k, d.z * k];
}

function colliderDesc(s: ShapeSpec): RAPIER.ColliderDesc {
  let d: RAPIER.ColliderDesc | null;
  switch (s.kind) {
    case 'box': d = RAPIER.ColliderDesc.cuboid(s.half[0], s.half[1], s.half[2]); break;
    case 'ball': d = RAPIER.ColliderDesc.ball(s.r); break;
    case 'capsule': d = RAPIER.ColliderDesc.capsule(s.halfHeight, s.r); break;
    case 'hull': d = RAPIER.ColliderDesc.convexHull(s.points); break;
  }
  if (!d) throw new Error('physics: convex hull of the given points failed');
  if (s.local) {
    d.setTranslation(s.local.p[0], s.local.p[1], s.local.p[2]);
    d.setRotation({ x: s.local.q[0], y: s.local.q[1], z: s.local.q[2], w: s.local.q[3] });
  }
  return d;
}

const vec = (v: Vec3) => ({ x: v[0], y: v[1], z: v[2] });

/** The joint of `j` and its hinge limits, from the poses pa and pb of its bodies at t0. */
function addJoint(world: RAPIER.World, j: JointSpec, A: RAPIER.RigidBody, B: RAPIER.RigidBody, pa: Pose, pb: Pose): void {
  const inv = (p: Pose) => new THREE.Quaternion(...p.q).normalize().invert();
  const place = (w: Vec3, p: Pose) => new THREE.Vector3(w[0] - p.p[0], w[1] - p.p[1], w[2] - p.p[2]).applyQuaternion(inv(p));
  const u = place(j.at, pa), to = j.kind === 'rope' ? j.atB ?? j.at : j.at, v = place(to, pb);
  const axis = new THREE.Vector3(...(j.axis ?? [0, 0, 1])).normalize();
  let d: RAPIER.JointData;
  switch (j.kind) {
    case 'ball': d = RAPIER.JointData.spherical(u, v); break;
    case 'hinge': d = RAPIER.JointData.revoluteWithAxes(u, v, axis.clone().applyQuaternion(inv(pa)), axis.clone().applyQuaternion(inv(pb))); break;
    case 'fixed': d = RAPIER.JointData.fixed(u, inv(pa), v, inv(pb)); break;
    case 'rope': d = RAPIER.JointData.rope(j.length ?? Math.hypot(to[0] - j.at[0], to[1] - j.at[1], to[2] - j.at[2]), u, v); break;
  }
  const J = world.createImpulseJoint(d, A, B, true);
  J.setContactsEnabled(j.collide ?? false);
  if (j.kind === 'hinge') {
    // Rapier takes the angle of a hinge from a frame that it picks for each body, so the angle at t0 is not 0 when the
    // bodies stand turned. One world frame for both (its x along the axis) makes the pose at t0 the angle 0.
    const F = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), axis);
    J.setFrameX1(inv(pa).multiply(F));
    J.setFrameX2(inv(pb).multiply(F));
    if (j.limits) (J as RAPIER.RevoluteImpulseJoint).setLimits(j.limits[0], j.limits[1]);
  }
}

/** The particles of a soft body as a grid (a rope is one row). */
const softGrid = (s: SoftSpec): [cols: number, rows: number] => (s.kind === 'cloth' ? [s.cols, s.rows] : [s.n, 1]);

/** A soft body in the world. `raw` maps particle i + j * cols of the spec to the particle of Rapier (column by column). */
function addSoft(world: RAPIER.World, s: SoftSpec, bodies: readonly RAPIER.RigidBody[]): { body: RAPIER.SoftBody; raw: Uint32Array } {
  const [cols, rows] = softGrid(s);
  const raw = new Uint32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) raw[i + j * cols] = i * rows + j;
  const d = s.kind === 'cloth' ? RAPIER.SoftBodyDesc.cloth(vec(s.at), vec(s.du), vec(s.dv), cols, rows) : RAPIER.SoftBodyDesc.rope(vec(s.from), vec(s.to), s.n);
  const m = new RAPIER.SoftBodyMaterial();
  m.edgeSoftness = { naturalFrequency: s.stiffness ?? 240, dampingRatio: 1 };
  m.bendSoftness = { naturalFrequency: s.bend ?? 10, dampingRatio: 1 };
  d.setMaterial(m).setMass(s.mass ?? 0.3).setSelfContacts(s.selfContact ?? false).setCanSleep(false);
  if (s.radius !== undefined) d.setParticleRadius(s.radius);
  if (s.damping !== undefined) d.setLinearDamping(s.damping);
  if (s.friction !== undefined) d.setSurfaceCollider(RAPIER.ColliderDesc.ball(1).setFriction(s.friction));
  if (s.pins?.length) d.setPinnedParticles(Uint32Array.from(s.pins, (i) => raw[i]!));
  const body = world.createSoftBody(d);
  for (const a of s.attach ?? []) body.attachParticle(raw[a.i]!, bodies[a.body]!);
  return { body, raw };
}

/** One step (dt) of the wind w on a soft body: a sheet takes the part along its normals, a rope all of it. The gusts are
 *  noise that moves with the wind. */
function blow(b: RAPIER.SoftBody, raw: Uint32Array, cols: number, rows: number, w: Vec3, t: number, dt: number, drag: number, gust: number): void {
  const P = b.particlePositions(), V = b.particleVelocities();
  const k = 1 - Math.exp(-drag * dt), speed = Math.hypot(w[0], w[1], w[2]) * gust;
  const at = (i: number, j: number, c: number) => P[raw[i + j * cols]! * 3 + c]!;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const r = raw[i + j * cols]!, o = r * 3;
    if (b.isParticlePinned(r)) continue;
    const x = P[o]! - w[0] * t, y = P[o + 1]! - w[1] * t, z = P[o + 2]! - w[2] * t;
    const d = [0, 1, 2].map((c) => w[c]! + speed * noise3(x * 1.5, y * 1.5, z * 1.5 + t, 31 * (c + 1)) - V[o + c]!);
    if (rows > 1) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(cols - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(rows - 1, j + 1);
      const e = [0, 1, 2].map((c) => at(i1, j, c) - at(i0, j, c)), f = [0, 1, 2].map((c) => at(i, j1, c) - at(i, j0, c));
      const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
      const l2 = n[0]! ** 2 + n[1]! ** 2 + n[2]! ** 2;
      const q = l2 > 0 ? (d[0]! * n[0]! + d[1]! * n[1]! + d[2]! * n[2]!) / l2 : 0;
      for (let c = 0; c < 3; c++) d[c] = n[c]! * q;
    }
    b.setParticleVelocity(r, { x: V[o]! + d[0]! * k, y: V[o + 1]! + d[1]! * k, z: V[o + 2]! + d[2]! * k });
  }
}

/** The stored particles of one soft body: `count` x 3 floats for each step, in the order of the spec. */
interface SoftData { data: Float32Array; cols: number; rows: number }

/** Every function that `simulate` runs: a part of the memo key. */
const code = () => [simulate, colliderDesc, spinBetween, addJoint, softGrid, addSoft, blow, noise3, noise2, hash, lerp].map(String).join('\n');

/** What `simulate` stores: the fields of a Baked (structured-clonable, for the memo). */
interface BakedData { soft: SoftData[]; data: Float32Array; base: Uint32Array; fixed: Uint8Array; hits: Float64Array; count: number; t0: number; t1: number; hz: number; steps: number }

/**
 * Simulate `spec` once and return the stored poses. Frees the Rapier world before it returns. With a memo store (the
 * studio) a spec seen before is not simulated again: the key is the whole input (every number of the spec, every pose
 * its drives give at the times the simulation asks for, the code of this module and the Rapier version).
 */
export async function bake(spec: BakeSpec): Promise<Baked> {
  const hz = spec.hz ?? 120;
  const { t0, t1 } = spec;
  if (!(t1 > t0)) throw new Error(`physics: t1 (${t1}) must be after t0 (${t0})`);
  const steps = Math.ceil((t1 - t0) * hz - 1e-9);
  checkSpec(spec);
  await (ready ??= RAPIER.init());
  const key = await digest([RAPIER.version(), code(), specNumbers(spec, hz, steps)]);
  const d = await memo(`physics|${t0}|${t1}|${hz}|${spec.bodies.length}`, key, () => simulate(spec, hz, steps));
  return new Baked(d.soft.map((x) => new BakedSoft(x.data, x.cols, x.rows, d.t0, d.hz, d.steps)), d.data, d.base, d.fixed, d.hits, d.count, d.t0, d.t1, d.hz, d.steps);
}

/** Fails on an index outside its list, with the name of the field: Rapier ignores such an index or stops with no reason. */
function checkSpec(spec: BakeSpec): void {
  const need = (what: string, i: number, n: number) => { if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error(`physics: ${what} is ${i}, outside 0..${n - 1}`); };
  spec.joints?.forEach((j, k) => {
    need(`joints[${k}].a`, j.a, spec.bodies.length);
    need(`joints[${k}].b`, j.b, spec.bodies.length);
  });
  spec.soft?.forEach((s, k) => {
    const [cols, rows] = softGrid(s), n = cols * rows;
    if (cols < 2 || (s.kind === 'cloth' && rows < 2)) throw new Error(`physics: soft[${k}] needs at least 2 particles each way`);
    s.pins?.forEach((i) => need(`a pin of soft[${k}]`, i, n));
    s.attach?.forEach((a) => { need(`attach.i of soft[${k}]`, a.i, n); need(`attach.body of soft[${k}]`, a.body, spec.bodies.length); });
  });
}

/** Every number `simulate(spec)` reads, in a fixed order (with a presence flag for each optional field). */
function specNumbers(spec: BakeSpec, hz: number, steps: number): Float64Array {
  const out: number[] = [spec.t0, spec.t1, hz, steps];
  const opt = (x: number | undefined) => { if (x === undefined) out.push(0); else out.push(1, x); };
  const vec = (v: readonly number[] | undefined) => { if (v === undefined) out.push(0); else out.push(1, v.length, ...v); };
  const pose = (p: Pose) => out.push(...p.p, ...p.q);
  const KIND = { box: 1, ball: 2, capsule: 3, hull: 4 } as const;
  const TYPE = { dynamic: 1, fixed: 2, kinematic: 3 } as const;
  vec(spec.gravity);
  const dt = 1 / hz;
  for (const b of spec.bodies) {
    const shapes = Array.isArray(b.shape) ? b.shape : [b.shape];
    out.push(TYPE[b.type ?? 'dynamic'], shapes.length);
    for (const s of shapes) {
      out.push(KIND[s.kind]);
      if (s.kind === 'box') out.push(...s.half);
      else if (s.kind === 'ball') out.push(s.r);
      else if (s.kind === 'capsule') out.push(s.halfHeight, s.r);
      else out.push(s.points.length, ...s.points);
      if (s.local) { out.push(1); pose(s.local); } else out.push(0);
    }
    pose(b.pose);
    vec(b.vel); vec(b.spin); vec(b.damping);
    opt(b.density); opt(b.friction); opt(b.restitution); opt(b.gravityScale); opt(b.wakeAt);
    // the drive at every time simulate can call it, written as simulate writes them: t0 + k * dt, and that minus dt
    if (b.drive && b.type !== 'fixed') {
      out.push(1);
      for (let k = 0; k <= steps; k++) {
        const tk = spec.t0 + k * dt;
        pose(b.drive(tk));
        pose(b.drive(tk - dt));
      }
    } else out.push(0);
  }
  const JOINT = { ball: 1, hinge: 2, fixed: 3, rope: 4 } as const;
  out.push(spec.joints?.length ?? 0);
  for (const j of spec.joints ?? []) {
    out.push(JOINT[j.kind], j.a, j.b, ...j.at, j.collide ? 1 : 0);
    vec(j.atB); opt(j.length); vec(j.axis); vec(j.limits);
  }
  out.push(spec.soft?.length ?? 0);
  for (const s of spec.soft ?? []) {
    if (s.kind === 'cloth') out.push(1, ...s.at, ...s.du, ...s.dv, s.cols, s.rows);
    else out.push(2, ...s.from, ...s.to, s.n);
    vec(s.pins); vec(s.attach?.flatMap((a) => [a.i, a.body]));
    opt(s.release); opt(s.mass); opt(s.stiffness); opt(s.bend); opt(s.radius); opt(s.friction); opt(s.damping); opt(s.drag); opt(s.gust);
    out.push(s.selfContact ? 1 : 0, s.drive ? 1 : 0, s.wind ? 1 : 0);
    for (let k = 0; k <= steps; k++) {
      if (s.drive) pose(s.drive(spec.t0 + k * dt));
      if (s.wind) out.push(...s.wind(spec.t0 + k * dt));
    }
  }
  return new Float64Array(out);
}

async function simulate(spec: BakeSpec, hz: number, steps: number): Promise<BakedData> {
  const dt = 1 / hz;
  const { t0 } = spec;
  const g = spec.gravity ?? [0, -9.81, 0];
  const world = new RAPIER.World({ x: g[0], y: g[1], z: g[2] });
  world.integrationParameters.dt = dt;
  const events = new RAPIER.EventQueue(true);
  const n = spec.bodies.length;
  const bodies: RAPIER.RigidBody[] = [];
  const owner = new Map<number, number>(); // collider handle -> body index
  const held = new Uint8Array(n); // body is kinematic now, becomes dynamic at wakeAt
  const fixed = new Uint8Array(n);
  const hit = new Float64Array(n).fill(Infinity);

  for (let i = 0; i < n; i++) {
    const b = spec.bodies[i];
    const type = b.type ?? 'dynamic';
    const start = b.drive && type !== 'fixed' ? b.drive(t0) : b.pose;
    let desc: RAPIER.RigidBodyDesc;
    if (type === 'fixed') { desc = RAPIER.RigidBodyDesc.fixed(); fixed[i] = 1; }
    else if (type === 'kinematic') desc = RAPIER.RigidBodyDesc.kinematicPositionBased();
    else if (b.wakeAt !== undefined) { desc = RAPIER.RigidBodyDesc.kinematicPositionBased(); held[i] = 1; }
    else desc = RAPIER.RigidBodyDesc.dynamic();
    desc.setTranslation(start.p[0], start.p[1], start.p[2]);
    desc.setRotation({ x: start.q[0], y: start.q[1], z: start.q[2], w: start.q[3] });
    if (type === 'dynamic') {
      if (b.vel && b.wakeAt === undefined) desc.setLinvel(b.vel[0], b.vel[1], b.vel[2]);
      if (b.spin && b.wakeAt === undefined) desc.setAngvel({ x: b.spin[0], y: b.spin[1], z: b.spin[2] });
      if (b.damping) desc.setLinearDamping(b.damping[0]).setAngularDamping(b.damping[1]);
      if (b.gravityScale !== undefined) desc.setGravityScale(b.gravityScale);
    }
    const body = world.createRigidBody(desc);
    bodies.push(body);
    for (const s of Array.isArray(b.shape) ? b.shape : [b.shape]) {
      const cd = colliderDesc(s).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      if (b.density !== undefined) cd.setDensity(b.density);
      if (b.friction !== undefined) cd.setFriction(b.friction);
      if (b.restitution !== undefined) cd.setRestitution(b.restitution);
      owner.set(world.createCollider(cd, body).handle, i);
    }
  }

  const startOf = (i: number): Pose => { const b = spec.bodies[i]!; return b.drive && b.type !== 'fixed' ? b.drive(t0) : b.pose; };
  for (const j of spec.joints ?? []) addJoint(world, j, bodies[j.a]!, bodies[j.b]!, startOf(j.a), startOf(j.b));
  const softs = (spec.soft ?? []).map((s) => {
    const [cols, rows] = softGrid(s);
    const { body, raw } = addSoft(world, s, bodies);
    return { s, body, raw, cols, rows, rest: body.particlePositions(), held: true, data: new Float32Array(3 * cols * rows * (steps + 1)) };
  });
  /** Pinned particles where the drive has them at time t: on their way there for the step, or at once (the start). */
  const carry = (x: (typeof softs)[number], t: number, now: boolean) => {
    const at = x.s.drive!(t), q = new THREE.Quaternion(...at.q).normalize(), v = new THREE.Vector3();
    for (const i of x.s.pins ?? []) {
      const r = x.raw[i]!;
      v.fromArray(x.rest, r * 3).applyQuaternion(q);
      const to = { x: v.x + at.p[0], y: v.y + at.p[1], z: v.z + at.p[2] };
      if (now) x.body.setParticlePosition(r, to); else x.body.setParticleKinematicTarget(r, to);
    }
  };
  const storeSoft = (k: number) => {
    for (const x of softs) {
      const p = x.body.particlePositions(), n = x.raw.length, o = 3 * n * k;
      for (let i = 0; i < n; i++) { const r = x.raw[i]! * 3; x.data[o + 3 * i] = p[r]!; x.data[o + 3 * i + 1] = p[r + 1]!; x.data[o + 3 * i + 2] = p[r + 2]!; }
    }
  };

  // Storage: a fixed body keeps one sample, every other body one per step (steps + 1 samples).
  const samples = steps + 1;
  const base = new Uint32Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) { base[i] = total; total += fixed[i] ? 7 : 7 * samples; }
  const data = new Float32Array(total);
  const store = (i: number, k: number) => {
    const body = bodies[i];
    const p = body.translation(), q = body.rotation();
    const o = base[i] + (fixed[i] ? 0 : 7 * k);
    data[o] = p.x; data[o + 1] = p.y; data[o + 2] = p.z;
    data[o + 3] = q.x; data[o + 4] = q.y; data[o + 5] = q.z; data[o + 6] = q.w;
  };

  try {
    for (const x of softs) if (x.s.drive) carry(x, t0, true);
    for (let i = 0; i < n; i++) store(i, 0);
    storeSoft(0);
    for (let k = 0; k < steps; k++) {
      const tk = t0 + k * dt, tn = t0 + (k + 1) * dt;
      for (let i = 0; i < n; i++) {
        const b = spec.bodies[i], body = bodies[i];
        if (held[i] && tk >= b.wakeAt!) {
          // Release with the velocity the body has now: drive's backward difference, or vel and spin.
          let v: Vec3 = b.vel ?? [0, 0, 0], w: Vec3 = b.spin ?? [0, 0, 0];
          if (b.drive) {
            const a = b.drive(tk - dt), c = b.drive(tk);
            v = [(c.p[0] - a.p[0]) / dt, (c.p[1] - a.p[1]) / dt, (c.p[2] - a.p[2]) / dt];
            w = spinBetween(a.q, c.q, dt);
          }
          held[i] = 0;
          body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
          if (b.damping) { body.setLinearDamping(b.damping[0]); body.setAngularDamping(b.damping[1]); }
          if (b.gravityScale !== undefined) body.setGravityScale(b.gravityScale, true);
          body.setLinvel({ x: v[0], y: v[1], z: v[2] }, true);
          body.setAngvel({ x: w[0], y: w[1], z: w[2] }, true);
        } else if (held[i] || b.type === 'kinematic') {
          const pz = b.drive ? b.drive(tn) : b.pose;
          body.setNextKinematicTranslation({ x: pz.p[0], y: pz.p[1], z: pz.p[2] });
          body.setNextKinematicRotation({ x: pz.q[0], y: pz.q[1], z: pz.q[2], w: pz.q[3] });
        }
      }
      for (const x of softs) {
        if (x.held && x.s.release !== undefined && tk >= x.s.release) {
          x.held = false;
          for (const i of x.s.pins ?? []) x.body.setParticlePinned(x.raw[i]!, false);
          for (const a of x.s.attach ?? []) x.body.detachParticle(x.raw[a.i]!);
        }
        if (x.held && x.s.drive) carry(x, tn, false);
        if (x.s.wind) blow(x.body, x.raw, x.cols, x.rows, x.s.wind(tk), tk, dt, x.s.drag ?? 3, x.s.gust ?? 0.5);
      }
      world.step(events);
      events.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        for (const h of [h1, h2]) {
          const i = owner.get(h);
          if (i !== undefined && !held[i] && tn < hit[i]) hit[i] = tn;
        }
      });
      for (let i = 0; i < n; i++) if (!fixed[i]) store(i, k + 1);
      storeSoft(k + 1);
    }
  } finally {
    events.free();
    world.free();
  }
  return { soft: softs.map((x) => ({ data: x.data, cols: x.cols, rows: x.rows })), data, base, fixed, hits: hit, count: n, t0, t1: spec.t1, hz, steps };
}

/** The stored motion of one soft body. Particle `i + j * cols` is the one of the spec (a rope is one row). */
export class BakedSoft {
  /** The number of particles. */
  readonly count: number;

  /** @internal Use `bake`. */
  constructor(readonly data: Float32Array, readonly cols: number, readonly rows: number, readonly t0: number, readonly hz: number, readonly steps: number) {
    this.count = cols * rows;
  }

  /** The particles at song time t (x, y, z each), linear between the stored steps. Clamps outside the baked range. */
  positions(t: number, out: Float32Array = new Float32Array(this.count * 3)): Float32Array {
    const d = this.data, m = this.count * 3;
    const s = Math.min(Math.max((t - this.t0) * this.hz, 0), this.steps);
    const k = Math.min(Math.floor(s), this.steps - 1), f = s - k, a = m * k, b = a + m;
    for (let i = 0; i < m; i++) out[i] = f === 0 ? d[a + i]! : d[a + i]! + (d[b + i]! - d[a + i]!) * f;
    return out;
  }

  /** A mesh geometry of a cloth: uv (0, 1) at particle 0, u along the columns and v down the rows, as `PlaneGeometry`.
   *  Move it with `update`. The caller disposes it. */
  geometry(): THREE.BufferGeometry {
    const { cols, rows } = this;
    if (rows < 2) throw new Error('physics: a rope has no geometry. Draw a line through `positions(t)`');
    const uv = new Float32Array(this.count * 2), index: number[] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = i + j * cols;
      uv[a * 2] = i / (cols - 1); uv[a * 2 + 1] = 1 - j / (rows - 1);
      if (i < cols - 1 && j < rows - 1) index.push(a, a + cols, a + 1, a + cols, a + cols + 1, a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(index);
    this.update(g, this.t0);
    return g;
  }

  /** Put a geometry of `geometry()` at song time t, with its normals and its bounds. */
  update(g: THREE.BufferGeometry, t: number): void {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    this.positions(t, p.array as Float32Array);
    p.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
}

/** Stored result of `bake`. Sampling is a pure function of song time. */
export class Baked {
  readonly count: number;
  readonly t0: number;
  readonly t1: number;
  /** Stored rate in Hz. */
  readonly hz: number;
  /** Steps stored after the first sample. Each moving body has `steps + 1` poses of 7 floats. */
  readonly steps: number;
  /** x, y, z, qx, qy, qz, qw for each stored pose. Fixed bodies keep one pose. */
  readonly data: Float32Array;
  private readonly base: Uint32Array;
  private readonly fixed: Uint8Array;
  private readonly hits: Float64Array;

  /** The cloths and ropes of `BakeSpec.soft`, in its order. */
  readonly soft: readonly BakedSoft[];

  /** @internal Use `bake`. */
  constructor(soft: readonly BakedSoft[], data: Float32Array, base: Uint32Array, fixed: Uint8Array, hits: Float64Array, count: number, t0: number, t1: number, hz: number, steps: number) {
    this.soft = soft; this.data = data; this.base = base; this.fixed = fixed; this.hits = hits;
    this.count = count; this.t0 = t0; this.t1 = t1; this.hz = hz; this.steps = steps;
  }

  /** Pose of body i at song time t: linear in position, normalised linear in rotation. Clamps outside the baked range. */
  pose(i: number, t: number, p: THREE.Vector3, q: THREE.Quaternion): void {
    const d = this.data, o = this.base[i];
    if (this.fixed[i]) {
      p.set(d[o], d[o + 1], d[o + 2]);
      q.set(d[o + 3], d[o + 4], d[o + 5], d[o + 6]);
      return;
    }
    let s = (t - this.t0) * this.hz;
    if (!(s > 0)) s = 0; else if (s > this.steps) s = this.steps;
    let k = Math.floor(s);
    if (k >= this.steps) k = this.steps - 1;
    const f = s - k;
    const a = o + 7 * k;
    if (f === 0) {
      p.set(d[a], d[a + 1], d[a + 2]);
      q.set(d[a + 3], d[a + 4], d[a + 5], d[a + 6]);
      return;
    }
    const b = a + 7;
    p.set(d[a] + (d[b] - d[a]) * f, d[a + 1] + (d[b + 1] - d[a + 1]) * f, d[a + 2] + (d[b + 2] - d[a + 2]) * f);
    const dot = d[a + 3] * d[b + 3] + d[a + 4] * d[b + 4] + d[a + 5] * d[b + 5] + d[a + 6] * d[b + 6];
    const sg = dot < 0 ? -1 : 1;
    const x = d[a + 3] + (sg * d[b + 3] - d[a + 3]) * f;
    const y = d[a + 4] + (sg * d[b + 4] - d[a + 4]) * f;
    const z = d[a + 5] + (sg * d[b + 5] - d[a + 5]) * f;
    const w = d[a + 6] + (sg * d[b + 6] - d[a + 6]) * f;
    const l = 1 / Math.hypot(x, y, z, w);
    q.set(x * l, y * l, z * l, w * l);
  }

  matrix(i: number, t: number, m: THREE.Matrix4, scale: THREE.Vector3 = ONE): THREE.Matrix4 {
    this.pose(i, t, P, Q);
    return m.compose(P, Q, scale);
  }

  /** Write bodies `first` to `first + mesh.count - 1` into the instance matrices and flag the upload. */
  instances(mesh: THREE.InstancedMesh, t: number, first = 0): void {
    const n = mesh.count;
    if (first < 0 || first + n > this.count) throw new Error(`physics: instances ${first}..${first + n} outside ${this.count} bodies`);
    for (let j = 0; j < n; j++) mesh.setMatrixAt(j, this.matrix(first + j, t, M));
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Song time of the first contact of body i with another collider. Infinity if none. */
  hit(i: number): number {
    return this.hits[i];
  }
}

const ONE = new THREE.Vector3(1, 1, 1);
const P = new THREE.Vector3();
const Q = new THREE.Quaternion();
const M = new THREE.Matrix4();
