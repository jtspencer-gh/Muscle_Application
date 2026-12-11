import * as THREE from 'three';

// Muscles: loading, joint rig, deformation and playback.
//
// How a muscle deforms (the important part)
// ------------------------------------------
// Each muscle part (for example the long head of the biceps) has a centreline from origin
// to insertion. At load time every vertex is stored relative to that line: which point of
// the line it belongs to, and its offset in the line's local frame.
//
// When the joints move, the line is rebuilt:
//   * The proximal tendon follows the bones it lies on. Where it wraps the humeral head it
//     turns about the shoulder centre by a share of the shoulder angle, so it stays wrapped.
//   * From the start of the belly to the insertion, the line is a smooth curve that leaves
//     the humerus along its rest direction and reaches the insertion on the radius. Its rest
//     bowing is stored as an offset and put back, so at rest the shape is exactly the source mesh.
//   * Tendons keep their length. Only the belly shortens, and it shortens most in its middle.
// Each cross-section of the belly then keeps its area times its length constant (muscle is
// incompressible), so a belly that is 30 % shorter is about 1.4 times wider in cross-section.
// The extra width goes mostly to the front: the back of the biceps lies on brachialis and
// stays in place, which gives the peaked look of a contracting biceps instead of a balloon.
// Finally, the distal tendon winds around the radius as the forearm pronates.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, left is +X.

const DEG = Math.PI / 180;

// Concentric actions per muscle. Angles in degrees: shoulder flexion, elbow flexion, and
// forearm pronation (0 = fully supinated, the anatomical position).
export const MUSCLE_ACTIONS = {
  biceps_brachii: [
    { id: 'elbow_flexion', label: 'Elbow flexion', start: { shoulder: 0, elbow: 0, pron: 0 }, end: { shoulder: 0, elbow: 130, pron: 0 } },
    { id: 'supination', label: 'Forearm supination', start: { shoulder: 0, elbow: 90, pron: 130 }, end: { shoulder: 0, elbow: 90, pron: 0 } },
    // both heads cross the shoulder in front; the long head does more of the flexing
    { id: 'shoulder_flexion', label: 'Shoulder flexion', work: { long: 1, short: 0.6 }, start: { shoulder: 0, elbow: 0, pron: 0 }, end: { shoulder: 60, elbow: 0, pron: 0 } },
  ],
  // All three heads extend the elbow; the long head also crosses the shoulder.
  triceps_brachii: [
    { id: 'elbow_extension', label: 'Elbow extension', start: { shoulder: 0, elbow: 130, pron: 0 }, end: { shoulder: 0, elbow: 0, pron: 0 } },
    // only the long head crosses the shoulder: the lateral and medial heads are carried along
    { id: 'shoulder_extension', label: 'Shoulder extension', work: { long: 1 }, start: { shoulder: 60, elbow: 0, pron: 0 }, end: { shoulder: -40, elbow: 0, pron: 0 } },
    { id: 'shoulder_adduction', label: 'Shoulder adduction', work: { long: 1 }, start: { abd: 60, elbow: 0, pron: 0 }, end: { abd: 0, elbow: 0, pron: 0 } },
  ],
  // The latissimus dorsi pulls the raised arm down and back, and turns it in. When the arm is
  // raised the scapula is turned upward with it; the latissimus also brings the scapula back down.
  latissimus_dorsi: [
    { id: 'shoulder_extension', label: 'Shoulder extension', start: { shoulder: 100, upRot: 22, elev: 6 }, end: { shoulder: 0 } },
    { id: 'shoulder_adduction', label: 'Shoulder adduction', start: { abd: 90, upRot: 25, elev: 6 }, end: { abd: 0 } },
    { id: 'internal_rotation', label: 'Shoulder internal rotation', start: { elbow: 90, rot: -40 }, end: { elbow: 90, rot: 60 } },
    { id: 'depression', label: 'Shoulder girdle depression', start: { elev: 14 }, end: { elev: -6 } },
  ],
  // The trapezius is one muscle that moves the shoulder girdle. Each action says how hard its
  // upper (descending), middle (transverse) and lower (ascending) fibres work; the rest are
  // carried along passively.
  trapezius: [
    { id: 'elevation', label: 'Elevation (shrug)', work: { upper: 1 }, start: {}, end: { elev: 22 } },
    { id: 'retraction', label: 'Retraction', work: { middle: 1, upper: 0.5, lower: 0.6 }, start: { retr: -12 }, end: { retr: 12 } },
    { id: 'depression', label: 'Depression', work: { lower: 1 }, start: { elev: 14 }, end: { elev: -6 } },
    { id: 'upward_rotation', label: 'Upward rotation', work: { upper: 1, lower: 1, middle: 0.3 }, start: { abd: 60 }, end: { abd: 60, upRot: 32, elev: 8 } },
  ],
  // The deltoid's front, middle and back fibres each do their own actions; the rest of the muscle
  // is carried along passively. The scapula turns upward as the arm rises above the shoulder.
  deltoid: [
    { id: 'shoulder_flexion', label: 'Shoulder flexion', work: { front: 1 }, start: {}, end: { shoulder: 90, upRot: 15 } },
    { id: 'shoulder_abduction', label: 'Shoulder abduction', work: { middle: 1 }, start: {}, end: { abd: 90, upRot: 25, elev: 6 } },
    { id: 'shoulder_extension', label: 'Shoulder extension', work: { back: 1 }, start: { shoulder: 60 }, end: { shoulder: -40 } },
    { id: 'horizontal_abduction', label: 'Shoulder horizontal abduction', work: { back: 1 }, start: { abd: 90, hAbd: -30, upRot: 25, elev: 6 }, end: { abd: 90, hAbd: 30, upRot: 25, elev: 6 } },
  ],
  // The rotator cuff. The supraspinatus starts abduction; the others turn the humerus.
  supraspinatus: [
    { id: 'shoulder_abduction', label: 'Shoulder abduction', start: {}, end: { abd: 90, upRot: 25, elev: 6 } },
  ],
  infraspinatus: [
    { id: 'external_rotation', label: 'Shoulder external rotation', start: { elbow: 90, rot: 60 }, end: { elbow: 90, rot: -45 } },
  ],
  teres_minor: [
    { id: 'external_rotation', label: 'Shoulder external rotation', start: { elbow: 90, rot: 60 }, end: { elbow: 90, rot: -45 } },
  ],
  subscapularis: [
    { id: 'internal_rotation', label: 'Shoulder internal rotation', start: { elbow: 90, rot: -45 }, end: { elbow: 90, rot: 60 } },
  ],
  teres_major: [
    { id: 'internal_rotation', label: 'Shoulder internal rotation', start: { elbow: 90, rot: -45 }, end: { elbow: 90, rot: 60 } },
    { id: 'shoulder_extension', label: 'Shoulder extension', start: { shoulder: 100, upRot: 22, elev: 6 }, end: { shoulder: 0 } },
    { id: 'shoulder_adduction', label: 'Shoulder adduction', start: { abd: 90, upRot: 25, elev: 6 }, end: { abd: 0 } },
  ],
  // The chest. The pectoralis major's clavicular fibres flex the shoulder, its sternal and
  // abdominal fibres bring a raised arm down; the whole muscle does the rest.
  pectoralis_major: [
    { id: 'shoulder_flexion', label: 'Shoulder flexion', work: { clavicular: 1 }, start: {}, end: { shoulder: 90, upRot: 15 } },
    { id: 'shoulder_extension', label: 'Shoulder extension', work: { sternal: 1, abdominal: 1 }, start: { shoulder: 100, upRot: 22, elev: 6 }, end: { shoulder: 0 } },
    { id: 'horizontal_adduction', label: 'Shoulder horizontal adduction', work: { clavicular: 1, sternal: 1, abdominal: 1 }, start: { abd: 90, hAbd: 20, upRot: 25, elev: 6 }, end: { abd: 90, hAbd: -40, upRot: 25, elev: 6 } },
    { id: 'internal_rotation', label: 'Shoulder internal rotation', work: { clavicular: 1, sternal: 1, abdominal: 1 }, start: { elbow: 90, rot: -45 }, end: { elbow: 90, rot: 60 } },
    { id: 'shoulder_adduction', label: 'Shoulder adduction', work: { clavicular: 1, sternal: 1, abdominal: 1 }, start: { abd: 90, upRot: 25, elev: 6 }, end: { abd: 0 } },
  ],
  pectoralis_minor: [
    { id: 'protraction', label: 'Scapular protraction', start: { retr: 12 }, end: { retr: -12 } },
    { id: 'depression', label: 'Scapular depression', start: { elev: 14 }, end: { elev: -6 } },
  ],
  subclavius: [
    { id: 'clavicle_depression', label: 'Clavicle depression', start: { elev: 14 }, end: { elev: -6 } },
  ],
  serratus_anterior: [
    { id: 'protraction', label: 'Scapular protraction', start: { retr: 12 }, end: { retr: -12 } },
    { id: 'upward_rotation', label: 'Upward rotation', start: { abd: 60 }, end: { abd: 60, upRot: 32, elev: 8 } },
  ],
  // The deep muscles that hang the scapula from the spine. Only each muscle's primary action.
  levator_scapulae: [
    { id: 'elevation', label: 'Scapular elevation', start: {}, end: { elev: 22 } },
  ],
  rhomboid_minor: [
    { id: 'retraction', label: 'Scapular retraction', start: { retr: -12 }, end: { retr: 12 } },
  ],
  rhomboid_major: [
    { id: 'retraction', label: 'Scapular retraction', start: { retr: -12 }, end: { retr: 12 } },
  ],
};

// Pose keys, all in degrees:
//   shoulder  flexion (+) / extension (-) of the glenohumeral joint
//   abd       abduction of the glenohumeral joint
//   hAbd      horizontal abduction (+, the raised arm swings back) / adduction (-), about the vertical
//   rot       internal (+) / external (-) rotation of the humerus
//   elbow     elbow flexion
//   pron      forearm pronation (0 = fully supinated)
//   elev      elevation (+) / depression (-) of the shoulder girdle, at the sternoclavicular joint
//   retr      retraction (+) / protraction (-) of the shoulder girdle
//   upRot     upward rotation of the scapula
export const POSE_KEYS = ['shoulder', 'abd', 'hAbd', 'rot', 'elbow', 'pron', 'elev', 'retr', 'upRot'];
const REST_POSE = Object.fromEntries(POSE_KEYS.map((k) => [k, 0]));
const fullPose = (p) => ({ ...REST_POSE, ...p });

const COLORS = {
  belly: new THREE.Color(0xa3323a),
  bellyActive: new THREE.Color(0xd2434c),
  tendon: new THREE.Color(0xe4dccb),
  tendonActive: new THREE.Color(0xf2ebde),
};

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function rotAbout(point, axis, angle) {
  const m = new THREE.Matrix4().makeTranslation(point.x, point.y, point.z);
  m.multiply(new THREE.Matrix4().makeRotationAxis(axis, angle));
  m.multiply(new THREE.Matrix4().makeTranslation(-point.x, -point.y, -point.z));
  return m;
}

// Rotation-minimising frames along a polyline (double reflection method).
function rmf(P, n0, out) {
  const n = P.length;
  const T = out.T, N = out.N, B = out.B;
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
    T[i].subVectors(b, a).normalize();
  }
  N[0].copy(n0).addScaledVector(T[0], -n0.dot(T[0])).normalize();
  B[0].crossVectors(T[0], N[0]);
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), rL = new THREE.Vector3(), tL = new THREE.Vector3();
  for (let i = 0; i < n - 1; i++) {
    v1.subVectors(P[i + 1], P[i]);
    const c1 = v1.dot(v1);
    if (c1 < 1e-14) { N[i + 1].copy(N[i]); B[i + 1].copy(B[i]); continue; }
    rL.copy(N[i]).addScaledVector(v1, (-2 / c1) * v1.dot(N[i]));
    tL.copy(T[i]).addScaledVector(v1, (-2 / c1) * v1.dot(T[i]));
    v2.subVectors(T[i + 1], tL);
    const c2 = v2.dot(v2);
    N[i + 1].copy(rL);
    if (c2 > 1e-14) N[i + 1].addScaledVector(v2, (-2 / c2) * v2.dot(rL));
    N[i + 1].addScaledVector(T[i + 1], -N[i + 1].dot(T[i + 1])).normalize();
    B[i + 1].crossVectors(T[i + 1], N[i + 1]);
  }
}
const makeFrames = (n) => ({
  T: Array.from({ length: n }, () => new THREE.Vector3()),
  N: Array.from({ length: n }, () => new THREE.Vector3()),
  B: Array.from({ length: n }, () => new THREE.Vector3()),
});

// Ease the polyline H (fixed ends) onto the shortest path around a cylinder (point p, axis a,
// radius R) when it passes inside it. `side`: direction the path goes round (back of the arm).
function wrapOverCylinder(H, cyl, R, side) {
  const n = H.length, { p, a } = cyl;
  const e1 = new THREE.Vector3(1, 0, 0).addScaledVector(a, -a.x);
  if (e1.lengthSq() < 1e-6) e1.set(0, 1, 0).addScaledVector(a, -a.y);
  e1.normalize();
  const e2 = new THREE.Vector3().crossVectors(a, e1);
  const q = new THREE.Vector3();
  const to2 = (v) => { q.subVectors(v, p); return [q.dot(e1), q.dot(e2), q.dot(a)]; };
  // how far the curve dips inside, and on which side
  let minR = Infinity;
  for (let k = 1; k < Math.floor(n * 0.85); k++) { // the last part ends on the olecranon itself
    const [x, y] = to2(H[k]);
    minR = Math.min(minR, Math.hypot(x, y));
  }
  const deep = Math.atan2(side.dot(e2), side.dot(e1)); // the path goes round this side of the bone
  const w = smooth(0, 0.006, R - minR);
  if (w <= 0) return;
  const A = to2(H[0]), B = to2(H[n - 1]);
  const rA = Math.hypot(A[0], A[1]), rB = Math.hypot(B[0], B[1]);
  if (rA <= R || rB <= R) return;
  const tA = Math.atan2(A[1], A[0]), tB = Math.atan2(B[1], B[0]);
  const al = Math.acos(R / rA), be = Math.acos(R / rB);
  const TWO = Math.PI * 2;
  const mod = (x) => ((x % TWO) + TWO) % TWO;
  // the two ways round; keep the one that passes the muscle's own side of the bone
  let best = null;
  for (const dir of [1, -1]) {
    const t0 = tA + dir * al, t1 = tB - dir * be;
    const sweep = dir > 0 ? mod(t1 - t0) : mod(t0 - t1);
    const mid = t0 + dir * sweep / 2;
    const off = Math.abs(Math.atan2(Math.sin(mid - deep), Math.cos(mid - deep)));
    if (!best || off < best.off) best = { dir, t0, sweep, off };
  }
  const { dir, t0, sweep } = best;
  const T0 = [R * Math.cos(t0), R * Math.sin(t0)];
  const t1 = t0 + dir * sweep;
  const T1 = [R * Math.cos(t1), R * Math.sin(t1)];
  const l1 = Math.hypot(T0[0] - A[0], T0[1] - A[1]), l2 = R * sweep, l3 = Math.hypot(B[0] - T1[0], B[1] - T1[1]);
  const Ltot = l1 + l2 + l3;
  const out = new THREE.Vector3();
  for (let k = 1; k < n - 1; k++) {
    const d = (Ltot * k) / (n - 1);
    let x, y;
    if (d < l1) { const f = d / l1; x = A[0] + (T0[0] - A[0]) * f; y = A[1] + (T0[1] - A[1]) * f; }
    else if (d < l1 + l2) { const t = t0 + dir * (d - l1) / R; x = R * Math.cos(t); y = R * Math.sin(t); }
    else { const f = (d - l1 - l2) / l3; x = T1[0] + (B[0] - T1[0]) * f; y = T1[1] + (B[1] - T1[1]) * f; }
    const z = A[2] + (B[2] - A[2]) * (d / Ltot);
    out.copy(p).addScaledVector(e1, x).addScaledVector(e2, y).addScaledVector(a, z);
    H[k].lerp(out, w);
  }
  // round the corner where the run leaves the bone it lay on
  const tmp = H.map((h) => h.clone());
  for (let it = 0; it < 30; it++) {
    for (let k = 1; k < n - 1; k++) tmp[k].copy(H[k - 1]).add(H[k + 1]).multiplyScalar(0.5);
    for (let k = 1; k < n - 1; k++) H[k].lerp(tmp[k], 0.5 * w * (1 - smooth(0.2, 0.4, k / (n - 1))));
  }
}

function smoothPolyline(P, passes) {
  const n = P.length;
  let A = P.map((p) => p.clone());
  for (let it = 0; it < passes; it++) {
    const B = A.map((p) => p.clone());
    for (let i = 1; i < n - 1; i++) B[i].copy(A[i - 1]).add(A[i + 1]).multiplyScalar(0.25).addScaledVector(A[i], 0.5);
    A = B;
  }
  // even spacing again
  const s = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + A[i].distanceTo(A[i - 1]));
  const out = [];
  for (let k = 0; k < n; k++) {
    const target = (s[n - 1] * k) / (n - 1);
    let i = 1;
    while (i < n - 1 && s[i] < target) i++;
    out.push(new THREE.Vector3().lerpVectors(A[i - 1], A[i], (target - s[i - 1]) / Math.max(1e-12, s[i] - s[i - 1])));
  }
  return out;
}

function hermite(p0, m0, p1, m1, u, out) {
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  return out.set(0, 0, 0).addScaledVector(p0, h00).addScaledVector(m0, h10).addScaledVector(p1, h01).addScaledVector(m1, h11);
}

const FREE_SAMPLES = 96;
const APONEUROSIS_SHARE = 0.28;
const DENSE = 160;

// Keep a point of an arm muscle off the bones it lies on, and wind the biceps' distal tendon
// round the radius with the forearm. `inBelly`: the point is in the fleshy part; `w`: how much
// it winds with the tendon.
function contactAndWrap(muscle, rig, x, y, z, inBelly, w, out) {
  const wrap = rig.wrapAngle;
  const wp = rig.wrapPoint, wa = rig.wrapAxis;
  const cap = muscle.contact === 'forearm' ? rig.forearmCapsule : null;
  const cyl = muscle.contact === 'elbow' ? rig.elbowCylinder : null;
  // the belly cannot pass through the forearm: push it out of a capsule round the ulna
  if (cap && inBelly) {
    const dx = x - cap.a.x, dy = y - cap.a.y, dz = z - cap.a.z;
    let t = (dx * cap.d.x + dy * cap.d.y + dz * cap.d.z) / cap.len;
    t = Math.min(1, Math.max(0, t));
    const qx = cap.a.x + cap.d.x * cap.len * t, qy = cap.a.y + cap.d.y * cap.len * t, qz = cap.a.z + cap.d.z * cap.len * t;
    const rx = x - qx, ry = y - qy, rz = z - qz;
    const r = Math.hypot(rx, ry, rz);
    // soft contact: flattens smoothly over a few millimetres instead of a hard edge
    const R = cap.r, soft = 0.008;
    if (r < R + soft && r > 1e-6) {
      const e = r - R;
      const nr = Math.max(r, e < -soft ? R : R + (e + soft) * (e + soft) / (4 * soft));
      x = qx + (rx / r) * nr; y = qy + (ry / r) * nr; z = qz + (rz / r) * nr;
    }
  }
  // ...and its deep fibres rest on the bone there rather than sinking into it
  if (cyl) {
    const dx = x - cyl.p.x, dy = y - cyl.p.y, dz = z - cyl.p.z;
    const along = dx * cyl.a.x + dy * cyl.a.y + dz * cyl.a.z;
    const rx = dx - cyl.a.x * along, ry = dy - cyl.a.y * along, rz = dz - cyl.a.z * along;
    const r = Math.hypot(rx, ry, rz);
    const R = 0.014, soft = 0.006;
    if (r < R + soft && r > 1e-6 && Math.abs(along) < 0.035) {
      const e = r - R;
      const nr = Math.max(r, e < -soft ? R : R + (e + soft) * (e + soft) / (4 * soft));
      x += (rx / r) * (nr - r); y += (ry / r) * (nr - r); z += (rz / r) * (nr - r);
    }
  }
  if (w > 0 && wrap !== 0) {
    // the distal tendon winds around the radius with the forearm (Rodrigues rotation)
    const ang = wrap * w, cs = Math.cos(ang), sn = Math.sin(ang);
    const px = x - wp.x, py = y - wp.y, pz = z - wp.z;
    const dot = px * wa.x + py * wa.y + pz * wa.z;
    const cx = wa.y * pz - wa.z * py, cy = wa.z * px - wa.x * pz, cz = wa.x * py - wa.y * px;
    x = wp.x + px * cs + cx * sn + wa.x * dot * (1 - cs);
    y = wp.y + py * cs + cy * sn + wa.y * dot * (1 - cs);
    z = wp.z + pz * cs + cz * sn + wa.z * dot * (1 - cs);
  }
  out[0] = x; out[1] = y; out[2] = z;
  return out;
}

// ------------------------------------------------------------------ one muscle part
class MusclePart {
  constructor(def, buf, side, label, muscle) {
    this.def = def;
    this.muscle = muscle;
    this.originOnHumerus = def.origin_bone === 'Humerus';
    this.side = side;
    this.label = label;
    this.rest = readArray(buf, def.positions);
    const index = readArray(buf, def.indices);
    // The build's centreline follows small bumps in the mesh. The muscle slides along this line
    // as it lengthens or shortens, so smooth it first or the bumps would ripple the surface.
    this.C0 = smoothPolyline(def.centreline.map((p) => new THREE.Vector3(...p)), 40);
    this.s0 = [0];
    for (let i = 1; i < this.C0.length; i++) this.s0.push(this.s0[i - 1] + this.C0[i].distanceTo(this.C0[i - 1]));
    this.L = this.s0[this.s0.length - 1];
    this.sA = def.belly_start_m;
    this.sB = def.belly_end_m;
    this.prof = def.radius_profile_m;

    // Material parameters of the curve samples: centreline points of the proximal tendon,
    // then even steps from the start of the belly to the end.
    const S = this.s0.filter((s) => s < this.sA - 1e-4);
    const nProx = S.length + 1;
    for (let j = 0; j < FREE_SAMPLES; j++) S.push(this.sA + ((this.L - this.sA) * j) / (FREE_SAMPLES - 1));
    this.S = S;
    this.nProx = nProx; // index of the first free sample (at sA)
    this.n = S.length;

    // Shortening profile: 0 in tendons, 1 in the middle of the belly, smooth in between.
    const Lb = this.sB - this.sA;
    this.m = S.map((s) => smooth(this.sA, this.sA + 0.1 * Lb, s) * (1 - smooth(this.sB - 0.1 * Lb, this.sB, s)));
    this.Mcum = new Float64Array(this.n);
    for (let j = 1; j < this.n; j++) this.Mcum[j] = this.Mcum[j - 1] + 0.5 * (this.m[j] + this.m[j - 1]) * (S[j] - S[j - 1]);
    this.Mint = this.Mcum[this.n - 1];

    this.P = Array.from({ length: this.n }, () => new THREE.Vector3());
    this.F = makeFrames(this.n);
    this.g = new Float64Array(this.n).fill(1);
    this.work = 1; // how hard this head works in the current action (0 = carried along passively)
    this.dense = Array.from({ length: DENSE }, () => new THREE.Vector3());
    this.denseLen = new Float64Array(DENSE);
    this.hermiteRest = null;
    this.residual = null;

    this.geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(this.rest), 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.position);
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.colors = new THREE.BufferAttribute(new Float32Array(this.rest.length), 3);
    this.geometry.setAttribute('color', this.colors);
  }

  restAt(s, out) {
    const s0 = this.s0, C = this.C0;
    let i = 1;
    while (i < s0.length - 1 && s0[i] < s) i++;
    const t = Math.min(1, Math.max(0, (s - s0[i - 1]) / (s0[i] - s0[i - 1])));
    return out.lerpVectors(C[i - 1], C[i], t);
  }
  restTangentAt(s, out) {
    const a = this.restAt(Math.max(0, s - 0.006), new THREE.Vector3());
    const b = this.restAt(Math.min(this.L, s + 0.006), new THREE.Vector3());
    return out.subVectors(b, a).normalize();
  }
  profileAt(s) {
    const k = (s / this.L) * (this.prof.length - 1);
    const i = Math.min(this.prof.length - 2, Math.floor(k));
    return this.prof[i] + (this.prof[i + 1] - this.prof[i]) * (k - i);
  }

  // Build the current centreline. `rig` gives the bone transforms for this side.
  // `end` = { point, tangent } of the insertion (or of the junction, for a head that joins another).
  //
  // The line of action is a path; the muscle's material slides along it. Down to `sF` the path
  // lies on the bones as at rest. From there to the insertion it is a smooth curve with the
  // rest shape's bowing put back on. Tendons keep their length and the belly takes up the
  // change, so a muscle that lengthens slides distally along its path, like a real one.
  buildCurve(rig, end, pose, isRest) {
    const { S, P, nProx } = this;
    if (this.sF === undefined) {
      // Biceps: free from the start of the belly (it bowstrings in front of the elbow).
      // Triceps: the path stays on the humerus until about 13 cm from the elbow axis, then
      // wraps over the end of the humerus to the olecranon.
      this.sF = this.sA;
      if (this.muscle.contact === 'elbow') {
        const q = new THREE.Vector3();
        for (let i = 0; i < this.C0.length; i++) {
          q.subVectors(this.C0[i], rig.elbowPoint);
          q.addScaledVector(rig.elbowAxis, -q.dot(rig.elbowAxis));
          if (q.length() < 0.13 && this.s0[i] > this.sA) { this.sF = this.s0[i]; break; }
        }
      }
    }
    const sF = this.sF;
    const wAt = (sv) => (this.originOnHumerus || this.sA <= 0 ? 1 : smooth(0, this.sA, sv));
    // fixed part of the path: rest centreline turned with the shoulder
    const fixed = this.fixedPts || (this.fixedPts = []);
    const fixedArc = this.fixedArc || (this.fixedArc = []);
    fixed.length = 0; fixedArc.length = 0;
    for (let i = 0; i < this.s0.length && this.s0[i] < sF - 1e-5; i++) {
      fixed.push(this.C0[i].clone().applyMatrix4(rig.shoulderPartial(wAt(this.s0[i]))));
      fixedArc.push(this.s0[i]);
    }
    const PA = this.restAt(sF, new THREE.Vector3()).applyMatrix4(rig.shoulderPartial(wAt(sF)));
    fixed.push(PA); fixedArc.push(sF);
    // free part: a Hermite curve to the insertion, with the rest bowing as offsets
    const tA = this.restTangentAt(sF, new THREE.Vector3()).transformDirection(rig.shoulderPartial(wAt(sF)));
    const chord = PA.distanceTo(end.point);
    const m0 = tA.clone().multiplyScalar(chord);
    const m1 = end.tangent.clone().multiplyScalar(chord);
    const H = this.dense;
    for (let k = 0; k < DENSE; k++) hermite(PA, m0, end.point, m1, k / (DENSE - 1), H[k]);
    if (!this.n0F) {
      const t = this.restTangentAt(sF, new THREE.Vector3());
      this.n0F = new THREE.Vector3(1, 0, 0).addScaledVector(t, -t.x).normalize();
    }
    const fr = this.denseFrames || (this.denseFrames = makeFrames(DENSE));
    rmf(H, this.n0F.clone().transformDirection(rig.shoulderPartial(wAt(sF))), fr);
    if (isRest) {
      this.res = [];
      for (let k = 0; k < DENSE; k++) {
        const r = this.restAt(sF + ((this.L - sF) * k) / (DENSE - 1), new THREE.Vector3()).sub(H[k]);
        this.res.push(new THREE.Vector3(r.dot(fr.T[k]), r.dot(fr.N[k]), r.dot(fr.B[k])));
      }
    }
    for (let k = 1; k < DENSE - 1; k++) {
      const r = this.res[k];
      H[k].addScaledVector(fr.T[k], r.x).addScaledVector(fr.N[k], r.y).addScaledVector(fr.B[k], r.z);
    }
    // A muscle that crosses the back of the elbow (triceps) wraps over the end of the humerus
    // and the olecranon instead of cutting through them. When the curve would pass inside a
    // cylinder on the elbow axis, it eases over to the taut path around that cylinder: a
    // straight run onto the bone, an arc over it, and a straight run to the insertion.
    if (this.muscle.contact === 'elbow') {
      const side = new THREE.Vector3(0, 0, this.muscle.outward === 'posterior' ? -1 : 1).transformDirection(rig.H1);
      wrapOverCylinder(H, rig.elbowCylinder, 0.02, side);
    }
    // whole path; arc lengths in rest units (the rest path measures exactly L)
    const path = this.path || (this.path = []);
    const arc = this.pathArc || (this.pathArc = []);
    path.length = 0; arc.length = 0;
    for (let i = 0; i < fixed.length; i++) path.push(fixed[i].clone());
    for (let k = 1; k < DENSE; k++) path.push(H[k].clone());
    if (this.muscle.contact === 'elbow') {
      // round the bend where the path leaves the humerus for the elbow (within ~4 cm of sF)
      const iF = fixed.length - 1;
      const tmp = path.map((v) => v.clone());
      for (let it = 0; it < 40; it++) {
        for (let i = 1; i < path.length - 1; i++) {
          const d = path[i].distanceTo(path[iF]);
          if (d > 0.04) continue;
          tmp[i].copy(path[i - 1]).add(path[i + 1]).multiplyScalar(0.5);
        }
        for (let i = 1; i < path.length - 1; i++) {
          const d = path[i].distanceTo(path[iF]);
          if (d <= 0.04) path[i].lerp(tmp[i], 0.5 * (1 - smooth(0.02, 0.04, d)));
        }
      }
    }
    let acc = 0;
    arc.push(0);
    for (let i = 1; i < path.length; i++) { acc += path[i].distanceTo(path[i - 1]); arc.push(acc); }
    if (isRest) this.pathRestLen = acc;
    const unit = this.L / this.pathRestLen;
    for (let i = 0; i < arc.length; i++) arc[i] *= unit;
    acc *= unit;
    const Lcur = acc;
    // material along the path: tendons fixed, the belly takes the change
    const Lb0 = this.sB - this.sA, Td = this.L - this.sB;
    // Shortening is shared: most goes to the belly; the rest is taken up where the belly
    // slides along its distal aponeurosis, so less of the distal tendon shows.
    const delta = Lcur - this.L;
    const dT = delta < 0 ? Math.max(delta * APONEUROSIS_SHARE, -0.5 * Td) : 0;
    const Lb = Lb0 + delta - dT;
    const k1 = this.Mint > 0 ? (Lb - Lb0) / this.Mint : 0;
    const tScale = Td > 0 ? (Td + dT) / Td : 1;
    this.shortening = Lb0 > 0 ? 1 - Lb / Lb0 : 0;
    let seg = 1;
    for (let j = 0; j < this.n; j++) {
      const sj = S[j];
      let sigma;
      if (sj <= this.sA) sigma = sj;
      else if (sj <= this.sB) sigma = sj + k1 * (this.Mcum[j] - this.Mcum[nProx - 1]);
      else sigma = this.sA + Lb + (sj - this.sB) * tScale;
      this.g[j] = sj > this.sA && sj < this.sB ? 1 + k1 * this.m[j] : 1;
      sigma = Math.min(Lcur, Math.max(0, sigma));
      while (seg < arc.length - 1 && arc[seg] < sigma) seg++;
      const t = (sigma - arc[seg - 1]) / Math.max(1e-9, arc[seg] - arc[seg - 1]);
      P[j].lerpVectors(path[seg - 1], path[seg], Math.min(1, Math.max(0, t)));
    }
    const n0 = this.n0 || (this.n0 = new THREE.Vector3(0, 0, 1).cross(this.restTangentAt(0, new THREE.Vector3())).normalize());
    rmf(P, n0.clone().transformDirection(rig.shoulderPartial(wAt(0))), this.F);
    return this;
  }

  // Current point and tangent at material position s (after buildCurve).
  curveAt(s, outP, outT) {
    const S = this.S;
    let j = 1;
    while (j < this.n - 1 && S[j] < s) j++;
    const t = Math.min(1, Math.max(0, (s - S[j - 1]) / (S[j] - S[j - 1])));
    outP.lerpVectors(this.P[j - 1], this.P[j], t);
    if (outT) outT.lerpVectors(this.F.T[j - 1], this.F.T[j], t).normalize();
    return { j, t };
  }
  frameAt(s) {
    const { j, t } = this.curveAt(s, new THREE.Vector3());
    const T = new THREE.Vector3().lerpVectors(this.F.T[j - 1], this.F.T[j], t).normalize();
    const N = new THREE.Vector3().lerpVectors(this.F.N[j - 1], this.F.N[j], t).normalize();
    return { T, N, B: new THREE.Vector3().crossVectors(T, N) };
  }

  // Express points relative to this part's rest curve (call with the rest curve built).
  bindPoints(V) {
    const nV = V.length / 3, P = this.P;
    const b = { seg: new Uint16Array(nV), segT: new Float32Array(nV), local: new Float32Array(nV * 3), sv: new Float32Array(nV) };
    const p = new THREE.Vector3(), d = new THREE.Vector3(), x = new THREE.Vector3();
    for (let i = 0; i < nV; i++) {
      x.set(V[3 * i], V[3 * i + 1], V[3 * i + 2]);
      let best = Infinity, bj = 1, bt = 0;
      for (let j = 1; j < this.n; j++) {
        d.subVectors(P[j], P[j - 1]);
        const L2 = d.lengthSq();
        let t = L2 > 0 ? p.subVectors(x, P[j - 1]).dot(d) / L2 : 0;
        t = Math.min(1, Math.max(0, t));
        const dist = p.copy(P[j - 1]).addScaledVector(d, t).distanceToSquared(x);
        if (dist < best) { best = dist; bj = j; bt = t; }
      }
      b.seg[i] = bj; b.segT[i] = bt;
      b.sv[i] = this.S[bj - 1] + (this.S[bj] - this.S[bj - 1]) * bt;
      const f = this.interpFrame(bj, bt);
      p.lerpVectors(P[bj - 1], P[bj], bt);
      d.subVectors(x, p);
      const a = d.dot(f.T), bN = d.dot(f.N), cB = d.dot(f.B);
      const al = this.alpha[bj - 1] + (this.alpha[bj] - this.alpha[bj - 1]) * bt;
      b.local[3 * i] = a;
      b.local[3 * i + 1] = bN * Math.cos(al) + cB * Math.sin(al);   // outward (front of the arm)
      b.local[3 * i + 2] = -bN * Math.sin(al) + cB * Math.cos(al);  // sideways
    }
    return b;
  }

  // Position of bound point i on the current curve, with the belly's cross-section scaling.
  place(b, i, out) {
    const P = this.P, F = this.F, L = b.local;
    const j = b.seg[i], t = b.segT[i];
    const g = this.g[j - 1] + (this.g[j] - this.g[j - 1]) * t;
    const al = this.alpha[j - 1] + (this.alpha[j] - this.alpha[j - 1]) * t;
    const um = this.umin[j - 1] + (this.umin[j] - this.umin[j - 1]) * t;
    // incompressible cross-section: area x length stays constant; most of the widening goes
    // forward, and the back of the belly (on brachialis) stays where it is
    // only a working head thickens as it shortens; a resting one that goes slack keeps its
    // thickness, and a stretched one thins a little
    let area = 1 / g;
    if (this.work < 1) {
      const ap = area > 1 ? 1 : 1 - (1 - area) * 0.5;
      area = ap + (area - ap) * this.work;
    }
    // when the belly is stretched it thins in depth only: its edges stay on the bone they arise from
    const su = area < 1 ? area : Math.pow(area, 0.72), sv = area < 1 ? 1 : Math.pow(area, 0.28);
    const u = um + (L[3 * i + 1] - um) * su;
    const v = L[3 * i + 2] * sv;
    const ca = Math.cos(al), sa = Math.sin(al);
    const bN = u * ca - v * sa, cB = u * sa + v * ca;
    const a = L[3 * i];
    const P0 = P[j - 1], P1 = P[j], T0 = F.T[j - 1], T1 = F.T[j], N0 = F.N[j - 1], N1 = F.N[j], B0 = F.B[j - 1], B1 = F.B[j];
    out[0] = P0.x + (P1.x - P0.x) * t + (T0.x + (T1.x - T0.x) * t) * a + (N0.x + (N1.x - N0.x) * t) * bN + (B0.x + (B1.x - B0.x) * t) * cB;
    out[1] = P0.y + (P1.y - P0.y) * t + (T0.y + (T1.y - T0.y) * t) * a + (N0.y + (N1.y - N0.y) * t) * bN + (B0.y + (B1.y - B0.y) * t) * cB;
    out[2] = P0.z + (P1.z - P0.z) * t + (T0.z + (T1.z - T0.z) * t) * a + (N0.z + (N1.z - N0.z) * t) * bN + (B0.z + (B1.z - B0.z) * t) * cB;
    return out;
  }

  // Bind every vertex (called once, with the rest curve built). A head that joins another
  // (the short head) is also bound to that head's curve: its belly then deforms with exactly
  // the same map as the other head's, so the two bellies swell together and never cut into
  // each other. Only its proximal tendon follows its own curve.
  bind(rig, host) {
    const F = this.F;
    // "outward" = the side of the arm the muscle bulges toward (front for the biceps, back for the triceps)
    const fwd = new THREE.Vector3(0, 0, this.muscle.outward === 'posterior' ? -1 : 1);
    this.alpha = new Float64Array(this.n);
    for (let j = 0; j < this.n; j++) {
      const out = fwd.clone().addScaledVector(F.T[j], -fwd.dot(F.T[j]));
      this.alpha[j] = Math.atan2(out.dot(F.B[j]), out.dot(F.N[j]));
    }
    this.own = this.bindPoints(this.rest);
    this.sv = this.own.sv;
    const nV = this.sv.length;
    // back surface (most negative outward offset) per cross-section, smoothed
    const um = new Array(this.n).fill(0);
    for (let i = 0; i < nV; i++) {
      const jn = this.own.segT[i] < 0.5 ? this.own.seg[i] - 1 : this.own.seg[i];
      um[jn] = Math.min(um[jn], this.own.local[3 * i + 1]);
    }
    for (let pass = 0; pass < 6; pass++) for (let j = 1; j < this.n - 1; j++) um[j] = 0.25 * um[j - 1] + 0.5 * um[j] + 0.25 * um[j + 1];
    this.umin = Float64Array.from(um);
    this.host = host || null;
    this.guests = [];
    if (host) {
      this.hosted = host.bindPoints(this.rest);
      const Lb = this.sB - this.sA;
      this.hostW = new Float32Array(nV);
      for (let i = 0; i < nV; i++) this.hostW[i] = this.hostWeight(this.sv[i]);
      host.addGuest(this);
    }
    // tendon / belly colour weight, per centreline point from the build
    this.tendon = new Float32Array(nV);
    for (let i = 0; i < nV; i++) this.tendon[i] = this.tendonAt(this.sv[i]);
    this.wrapW = new Float32Array(nV);
    for (let i = 0; i < nV; i++) this.wrapW[i] = this.wrapWeight(this.sv[i]);
    this.setActivation(0);
  }

  tendonAt(sv) {
    const tw = this.def.tendon_weight;
    const k = Math.min(1, Math.max(0, sv / this.L)) * (tw.length - 1), i0 = Math.min(tw.length - 2, Math.floor(k));
    return tw[i0] + (tw[i0 + 1] - tw[i0]) * (k - i0);
  }
  hostWeight(sv) {
    return smooth(this.sA - 0.02, this.sA + 0.3 * (this.sB - this.sA), sv);
  }
  wrapWeight(sv) {
    return this.muscle.wrap && !this.def.joins ? smooth(this.L - 0.022, this.L - 0.004, sv) : 0;
  }

  // The deep surface the belly rests on is shared by every head bound to this curve, so the
  // whole muscle swells away from the bone and none of it is pushed into the bone.
  addGuest(g) {
    this.guests.push(g);
    const um = Array.from(this.umin);
    const b = g.hosted, w = g.hostW;
    for (let i = 0; i < b.sv.length; i++) {
      if (w[i] < 0.5) continue;
      const jn = b.segT[i] < 0.5 ? b.seg[i] - 1 : b.seg[i];
      um[jn] = Math.min(um[jn], b.local[3 * i + 1]);
    }
    for (let pass = 0; pass < 6; pass++) for (let j = 1; j < this.n - 1; j++) um[j] = Math.min(um[j], 0.25 * um[j - 1] + 0.5 * um[j] + 0.25 * um[j + 1]);
    this.umin = Float64Array.from(um);
  }

  interpFrame(j, t) {
    const F = this.F;
    const T = new THREE.Vector3().lerpVectors(F.T[j - 1], F.T[j], t).normalize();
    const N = new THREE.Vector3().lerpVectors(F.N[j - 1], F.N[j], t);
    N.addScaledVector(T, -N.dot(T)).normalize();
    return { T, N, B: new THREE.Vector3().crossVectors(T, N) };
  }

  // Move the vertices onto the current curve(s).
  deform(rig) {
    const pos = this.position.array;
    const nV = this.sv.length;
    const p1 = [0, 0, 0], p2 = [0, 0, 0];
    const host = this.host;
    for (let i = 0; i < nV; i++) {
      this.place(this.own, i, p1);
      let x = p1[0], y = p1[1], z = p1[2];
      if (host) {
        const w = this.hostW[i];
        if (w > 0) {
          host.place(this.hosted, i, p2);
          x += (p2[0] - x) * w; y += (p2[1] - y) * w; z += (p2[2] - z) * w;
        }
      }
      const q = contactAndWrap(this.muscle, rig, x, y, z, this.sv[i] < this.sB, this.wrapW[i], p2);
      x = q[0]; y = q[1]; z = q[2];
      pos[3 * i] = x; pos[3 * i + 1] = y; pos[3 * i + 2] = z;
    }
    this.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }

  setActivation(a) {
    const col = this.colors.array, td = this.tendon;
    const b = COLORS.belly.clone().lerp(COLORS.bellyActive, a);
    const t = COLORS.tendon.clone().lerp(COLORS.tendonActive, a);
    for (let i = 0; i < td.length; i++) {
      const k = td[i];
      col[3 * i] = b.r + (t.r - b.r) * k;
      col[3 * i + 1] = b.g + (t.g - b.g) * k;
      col[3 * i + 2] = b.b + (t.b - b.b) * k;
    }
    this.colors.needsUpdate = true;
  }
}

function readArray(buf, ref) {
  const C = { f32: Float32Array, u16: Uint16Array, u32: Uint32Array }[ref.type];
  return new C(buf, ref.offset, ref.count);
}

// ------------------------------------------------------------------ joint rig for one arm
class ArmRig {
  constructor(side, axes, bones, root, girdle) {
    this.side = side;
    const v = (a) => new THREE.Vector3(...a);
    this.gh = v(axes.shoulder_centre);
    this.elbowPoint = v(axes.elbow_point);
    this.elbowAxis = v(axes.elbow_axis).normalize();
    this.forearmPoint = v(axes.forearm_point);
    this.forearmAxis = v(axes.forearm_axis).normalize();
    this.ulnarHead = v(axes.ulnar_head);
    this.shaftA = this.gh.clone();
    this.shaftDir = this.elbowPoint.clone().sub(this.gh).normalize();
    const s = side === 'right' ? 'r' : 'l';
    this.scapula = bones.get(`Scapula.${s}`);
    this.humerus = bones.get(`Humerus.${s}`);
    const ulna = bones.get(`Ulna.${s}`), radius = bones.get(`Radius.${s}`);
    this.radius = radius;
    root.updateMatrixWorld(true);
    // Elbow hinge and forearm rotation nodes on the fitted axes. Bones keep their world
    // position: attach() reparents without moving anything.
    const local = (obj, world) => obj.worldToLocal(world.clone());
    this.elbow = new THREE.Object3D(); this.elbow.name = `Elbow hinge.${s}`;
    this.elbow.position.copy(local(this.humerus, this.elbowPoint));
    this.humerus.add(this.elbow);
    this.forearm = new THREE.Object3D(); this.forearm.name = `Forearm rotation.${s}`;
    this.elbow.updateMatrixWorld(true);
    this.forearm.position.copy(local(this.elbow, this.forearmPoint));
    this.elbow.add(this.forearm);
    this.elbow.updateMatrixWorld(true);
    this.elbow.attach(ulna);
    this.forearm.attach(radius);
    // rest world matrices of the scapula and clavicle (translation only) for any movement of the girdle
    this.scapRestInv = new THREE.Matrix4().makeTranslation(...this.scapula.getWorldPosition(new THREE.Vector3()).negate().toArray());
    this.clavicle = bones.get(`Clavicle.${s}`);
    this.clavRestInv = new THREE.Matrix4().makeTranslation(...this.clavicle.getWorldPosition(new THREE.Vector3()).negate().toArray());
    // Shoulder girdle. The clavicle turns at the sternoclavicular joint and carries the scapula
    // (and the arm) with it; the scapula turns on the clavicle at the acromioclavicular joint.
    this.sc = v(girdle.sc_point);
    this.ac = v(girdle.ac_point);
    this.scapN = v(girdle.scapula_normal).normalize();
    const ia = v(girdle.inferior_angle);
    const turned = (axis, about, ang, p) => p.clone().applyMatrix4(rotAbout(about, axis, ang));
    const medial = side === 'right' ? 1 : -1;
    this.sgnEl = turned(new THREE.Vector3(0, 0, 1), this.sc, 0.2, this.ac).y > this.ac.y ? 1 : -1;  // elevation lifts the acromion
    this.sgnRt = turned(new THREE.Vector3(0, 1, 0), this.sc, 0.2, this.ac).z < this.ac.z ? 1 : -1;  // retraction draws it back
    this.sgnU = (turned(this.scapN, this.ac, 0.2, ia).x - ia.x) * medial < 0 ? 1 : -1;            // upward rotation swings the inferior angle out
    // internal rotation turns the front of the elbow toward the body
    const front = this.elbowPoint.clone().add(new THREE.Vector3(0, 0, 0.1));
    this.sgnR = (turned(this.shaftDir, this.gh, 0.2, front).x - front.x) * medial > 0 ? 1 : -1;

    // Pick rotation signs from the anatomy instead of trusting axis directions:
    // elbow flexion brings the forearm forward (+Z); pronation swings the distal radius forward.
    const test = this.elbowPoint.clone().add(new THREE.Vector3(0, -0.1, 0)).applyMatrix4(rotAbout(this.elbowPoint, this.elbowAxis, 0.5));
    this.sgnE = test.z > this.elbowPoint.z ? 1 : -1;
    const lateral = new THREE.Vector3(side === 'right' ? -1 : 1, 0, 0);
    const p0 = this.forearmPoint.clone().addScaledVector(this.forearmAxis, 0.18).addScaledVector(lateral, 0.02);
    const p1 = p0.clone().applyMatrix4(rotAbout(this.forearmPoint, this.forearmAxis, 0.3));
    this.sgnP = p1.z > p0.z ? 1 : -1;

    this.sgnA = side === 'right' ? -1 : 1; // abduction swings the arm away from the midline
    this.pose = { ...REST_POSE };
    this.apply(this.pose);
  }

  apply(pose) {
    pose = fullPose(pose);
    this.pose = pose;
    // shoulder girdle: the clavicle elevates (about the forward axis) and retracts (about the
    // vertical axis). The scapula rides on it, mostly translating: it turns back by most of the
    // clavicle's elevation, and then turns upward about the acromioclavicular joint.
    const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);
    const qa = (axis, deg) => new THREE.Quaternion().setFromAxisAngle(axis, deg * DEG);
    this.clavicle.quaternion.copy(qa(Y, this.sgnRt * pose.retr).multiply(qa(Z, this.sgnEl * pose.elev)));
    this.scapula.quaternion.copy(qa(this.scapN, this.sgnU * pose.upRot).multiply(qa(Z, -0.85 * this.sgnEl * pose.elev)));
    // shoulder: abduction about the forward axis after flexion about the side-to-side axis,
    // then rotation of the humerus about its own shaft
    // (and horizontal abduction last, about the vertical: it swings the raised arm back)
    this.shoulderQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.sgnA * pose.hAbd * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.sgnA * pose.abd * DEG))
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pose.shoulder * DEG))
      .multiply(new THREE.Quaternion().setFromAxisAngle(this.shaftDir, this.sgnR * pose.rot * DEG));
    this.humerus.quaternion.copy(this.shoulderQ);
    this.elbow.quaternion.setFromAxisAngle(this.elbowAxis, this.sgnE * pose.elbow * DEG);
    this.forearm.quaternion.setFromAxisAngle(this.forearmAxis, this.sgnP * pose.pron * DEG);
    // the same transforms in rest coordinates, for the muscle
    this._sh = new Map();
    this.E = rotAbout(this.elbowPoint, this.elbowAxis, this.sgnE * pose.elbow * DEG);
    this.H1 = this.shoulderPartial(1);
    this.HE = this.H1.clone().multiply(this.E);
    this.wrapPoint = this.forearmPoint.clone().applyMatrix4(this.HE);
    this.wrapAxis = this.forearmAxis.clone().transformDirection(this.HE);
    this.wrapAngle = this.sgnP * pose.pron * DEG;
    // forearm bones as a capsule (elbow axis to the ulnar head), for contact with the belly
    const a = this.elbowPoint.clone().applyMatrix4(this.HE);
    const b = this.ulnarHead.clone().applyMatrix4(this.HE);
    a.addScaledVector(b.clone().sub(a).normalize(), 0.01);
    this.forearmCapsule = { a, d: b.clone().sub(a).normalize(), len: b.distanceTo(a), r: 0.014 };
    // end of the humerus as a cylinder on the elbow axis (it moves with the humerus)
    this.elbowCylinder = { p: this.elbowPoint.clone().applyMatrix4(this.H1), a: this.elbowAxis.clone().transformDirection(this.H1) };
  }

  shoulderPartial(w) {
    const key = Math.round(w * 1000);
    let m = this._sh && this._sh.get(key);
    if (!m) {
      const q = new THREE.Quaternion().slerp(this.shoulderQ, w);
      m = new THREE.Matrix4().makeTranslation(this.gh.x, this.gh.y, this.gh.z)
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
        .multiply(new THREE.Matrix4().makeTranslation(-this.gh.x, -this.gh.y, -this.gh.z));
      this._sh && this._sh.set(key, m);
    }
    return m;
  }

  girdleMatrix() {
    this.scapula.updateWorldMatrix(true, false);
    return this.scapula.matrixWorld.clone().multiply(this.scapRestInv);
  }

  clavicleMatrix() {
    this.clavicle.updateWorldMatrix(true, false);
    return this.clavicle.matrixWorld.clone().multiply(this.clavRestInv);
  }
}

// ------------------------------------------------------------------ a muscle on one side
// A bone's surface in its rest frame, as points with outward normals in a grid of 1 cm cells,
// for contact (only the bone's own mesh, not the bones that hang from it in the scene graph).
function boneSurface(rig, key, bone, prefix, toRest) {
  rig.surfaces = rig.surfaces || {};
  if (rig.surfaces[key]) return rig.surfaces[key];
  const pts = [], nrm = [];
  bone.updateWorldMatrix(true, true);
  [bone, ...bone.children.filter((c) => c.isMesh && !c.children.length && c.name.startsWith(prefix))].forEach((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.computeVertexNormals();
    const W = new THREE.Matrix4().multiplyMatrices(toRest, o.matrixWorld);
    const P = g.attributes.position, N = g.attributes.normal, nm = new THREE.Matrix3().getNormalMatrix(W);
    const step = Math.max(1, Math.floor(P.count / 8000));
    for (let i = 0; i < P.count; i += step) {
      pts.push(new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(W));
      nrm.push(new THREE.Vector3().fromBufferAttribute(N, i).applyMatrix3(nm).normalize());
    }
  });
  const cell = 0.01, grid = new Map();
  const key3 = (a, b, c) => ((a + 512) * 1024 + (b + 512)) * 1024 + (c + 512);
  pts.forEach((p, i) => {
    const k = key3(Math.floor(p.x / cell), Math.floor(p.y / cell), Math.floor(p.z / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  for (const [k, l] of grid) grid.set(k, Int32Array.from(l));
  const PA = new Float32Array(3 * pts.length), NA = new Float32Array(3 * pts.length);
  pts.forEach((p, i) => { PA[3 * i] = p.x; PA[3 * i + 1] = p.y; PA[3 * i + 2] = p.z; NA[3 * i] = nrm[i].x; NA[3 * i + 1] = nrm[i].y; NA[3 * i + 2] = nrm[i].z; });
  // the nearest sample; with a direction, the nearest on the side of the bone that faces it (so
  // a point over a thin plate of bone, like the body of the scapula, keeps to its own side). Exact
  // within a centimetre.
  const nearest = (x, side) => {
    const cx = Math.floor(x.x / cell), cy = Math.floor(x.y / cell), cz = Math.floor(x.z / cell);
    const sx = side ? side[0] : 0, sy = side ? side[1] : 0, sz = side ? side[2] : 0, any = !side;
    let best = Infinity, bi = -1;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const l = grid.get(key3(cx + a, cy + b, cz + c));
      if (!l) continue;
      for (let t = 0; t < l.length; t++) {
        const i3 = 3 * l[t];
        if (!any && NA[i3] * sx + NA[i3 + 1] * sy + NA[i3 + 2] * sz < 0) continue;
        const dx = PA[i3] - x.x, dy = PA[i3 + 1] - x.y, dz = PA[i3 + 2] - x.z, d = dx * dx + dy * dy + dz * dz;
        if (d < best) { best = d; bi = l[t]; }
      }
    }
    return bi;
  };
  return (rig.surfaces[key] = { pts, nrm, nearest });
}

// ------------------------------------------------------------------ fibre guide lines
// The lines that steer each muscle's deformation, drawn on top so they show through the skin.
const GUIDE_MATERIAL = new THREE.LineBasicMaterial({ color: 0xffd84a, depthTest: false, transparent: true, opacity: 0.9 });
export const guides = { visible: false };

// polylines: array of arrays of Vector3. Writes them into side.guideLines (one LineSegments).
function drawGuides(side, polylines) {
  let n = 0;
  for (const l of polylines) n += Math.max(0, l.length - 1) * 2;
  let obj = side.guideLines;
  if (!obj || obj.geometry.attributes.position.count !== n) {
    if (obj) { obj.geometry.dispose(); side.group.remove(obj); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    obj = side.guideLines = new THREE.LineSegments(g, GUIDE_MATERIAL);
    obj.renderOrder = 10;
    obj.frustumCulled = false;
    obj.raycast = () => {};
    side.group.add(obj);
  }
  const a = obj.geometry.attributes.position.array;
  let k = 0;
  for (const l of polylines) {
    for (let i = 1; i < l.length; i++) {
      a[k++] = l[i - 1].x; a[k++] = l[i - 1].y; a[k++] = l[i - 1].z;
      a[k++] = l[i].x; a[k++] = l[i].y; a[k++] = l[i].z;
    }
  }
  obj.geometry.attributes.position.needsUpdate = true;
  obj.visible = guides.visible;
}

// ------------------------------------------------------------------ one muscle, one surface
//
// A muscle with several heads is drawn as one seamless surface (the build merges the heads'
// meshes; they fuse where they touch). The heads stay as deformers: each vertex of the surface
// follows the heads it lies on, weighted by how close it is to each head's own surface, so
// where the heads meet they blend into each other with no seam, and each head's line of action,
// tendons and thickening still apply to the part of the muscle that is that head.
class MuscleSkin {
  constructor(def, buf, label) {
    this.rest = readArray(buf, def.positions);
    this.heads = def.heads;
    this.W = readArray(buf, def.head_weights);
    this.nV = this.rest.length / 3;
    this.geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(this.rest), 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.position);
    this.geometry.setIndex(new THREE.BufferAttribute(readArray(buf, def.indices), 1));
    this.colors = new THREE.BufferAttribute(new Float32Array(this.rest.length), 3);
    this.geometry.setAttribute('color', this.colors);
    this.geometry.computeVertexNormals();
    this.label = label;
  }

  // Bind the surface to every head (each part's rest curve must be built).
  bind(byId) {
    const H = this.heads.length, nV = this.nV;
    this.tendon = new Float32Array(nV);
    this.wrapW = new Float32Array(nV);
    this.bellyW = new Float32Array(nV);
    this.binds = this.heads.map((id, h) => {
      const part = byId[id];
      const idx = [];
      for (let i = 0; i < nV; i++) if (this.W[i * H + h] > 0) idx.push(i);
      const V = new Float32Array(idx.length * 3);
      idx.forEach((i, k) => { V[3 * k] = this.rest[3 * i]; V[3 * k + 1] = this.rest[3 * i + 1]; V[3 * k + 2] = this.rest[3 * i + 2]; });
      const own = part.bindPoints(V);
      const hosted = part.host ? part.host.bindPoints(V) : null;
      const w = new Float32Array(idx.length), hostW = new Float32Array(idx.length);
      idx.forEach((i, k) => {
        const sv = own.sv[k];
        w[k] = this.W[i * H + h];
        if (hosted) hostW[k] = part.hostWeight(sv);
        this.tendon[i] += w[k] * part.tendonAt(sv);
        this.wrapW[i] += w[k] * part.wrapWeight(sv);
        this.bellyW[i] += w[k] * (sv < part.sB ? 1 : 0);
      });
      return { part, h, idx: Int32Array.from(idx), w, own, hosted, hostW };
    });
  }

  deform(rig, muscle) {
    const acc = this.acc || (this.acc = new Float64Array(this.nV * 3));
    acc.fill(0);
    const p1 = [0, 0, 0], p2 = [0, 0, 0];
    for (const b of this.binds) {
      const { part, idx, w, own, hosted, hostW } = b, host = part.host;
      for (let k = 0; k < idx.length; k++) {
        part.place(own, k, p1);
        if (hosted && hostW[k] > 0) {
          host.place(hosted, k, p2);
          const hw = hostW[k];
          p1[0] += (p2[0] - p1[0]) * hw; p1[1] += (p2[1] - p1[1]) * hw; p1[2] += (p2[2] - p1[2]) * hw;
        }
        const i = idx[k], wk = w[k];
        acc[3 * i] += p1[0] * wk; acc[3 * i + 1] += p1[1] * wk; acc[3 * i + 2] += p1[2] * wk;
      }
    }
    const pos = this.position.array;
    for (let i = 0; i < this.nV; i++) {
      contactAndWrap(muscle, rig, acc[3 * i], acc[3 * i + 1], acc[3 * i + 2], this.bellyW[i] > 0.5, this.wrapW[i], p1);
      pos[3 * i] = p1[0]; pos[3 * i + 1] = p1[1]; pos[3 * i + 2] = p1[2];
    }
    this.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }

  // Each vertex glows as much as the heads it belongs to work.
  setActivation(a, work) {
    const H = this.heads.length, col = this.colors.array, td = this.tendon, W = this.W;
    const B0 = COLORS.belly, B1 = COLORS.bellyActive, T0 = COLORS.tendon, T1 = COLORS.tendonActive;
    for (let i = 0; i < this.nV; i++) {
      let wv = 0;
      for (let h = 0; h < H; h++) wv += W[i * H + h] * work[h];
      const g = a * (0.1 + 0.9 * wv), k = td[i];
      const br = B0.r + (B1.r - B0.r) * g, bg = B0.g + (B1.g - B0.g) * g, bb = B0.b + (B1.b - B0.b) * g;
      const tr = T0.r + (T1.r - T0.r) * g, tg = T0.g + (T1.g - T0.g) * g, tb = T0.b + (T1.b - T0.b) * g;
      col[3 * i] = br + (tr - br) * k;
      col[3 * i + 1] = bg + (tg - bg) * k;
      col[3 * i + 2] = bb + (tb - bb) * k;
    }
    this.colors.needsUpdate = true;
  }
}

class MuscleSide {
  constructor(def, sideKey, buf, rig, group, material, label, muscle) {
    this.rig = rig;
    this.label = label;
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false;
    group.add(this.group);
    this.parts = def.parts.map((p) => new MusclePart(p, buf, sideKey, `${label} (${p.label.toLowerCase()})`, muscle));
    this.byId = Object.fromEntries(this.parts.map((p) => [p.def.id, p]));
    // one surface for the whole muscle (the heads drive it); older data has a mesh per head
    this.skin = def.skin ? new MuscleSkin(def.skin, buf, label) : null;
    const drawn = this.skin ? [this.skin] : this.parts;
    this.meshes = drawn.map((p) => {
      const mesh = new THREE.Mesh(p.geometry, material);
      mesh.name = p.label;
      mesh.userData = { kind: 'muscle', label: p.label };
      this.group.add(mesh);
      return mesh;
    });
    this.update(true);
    // the primary head (no host) first, then the heads that share its deformation
    this.primary = this.parts.find((p) => !p.def.host);
    this.primary.bind(rig);
    this.parts.forEach((p) => { if (p !== this.primary) p.bind(rig, p.def.host ? this.byId[p.def.host] : null); });
    if (this.skin) this.skin.bind(this.byId);
    this.setActivation(0, null);
  }

  update(isRest = false) {
    const rig = this.rig;
    // Heads that run to the insertion first (it rides on the forearm), then heads that join them.
    for (const p of this.parts) {
      if (p.def.joins) continue;
      const insertion = p.C0[p.C0.length - 1].clone().applyMatrix4(rig.HE);
      const rotT = p.restTangentAt(p.L, new THREE.Vector3()).transformDirection(rig.HE);
      // The distal tendon is a cord: once the elbow bends it points from the insertion toward the belly.
      const PA = p.restAt(p.sA, new THREE.Vector3()).applyMatrix4(rig.H1);
      const chordDir = insertion.clone().sub(PA).normalize();
      const bend = isRest ? 0 : smooth(0, 60, rig.pose.elbow);
      const tangent = rotT.clone().lerp(chordDir, bend).normalize();
      p.buildCurve(rig, { point: insertion, tangent }, rig.pose, isRest);
    }
    for (const p of this.parts) {
      if (!p.def.joins) continue;
      const long = this.byId[p.def.joins];
      // a head that joins another ends where it joins it, offset as at rest
      const sJ = p.def.join_at_m;
      if (isRest) {
        const f = long.frameAt(sJ);
        const at = new THREE.Vector3();
        long.curveAt(sJ, at);
        const d = p.C0[p.C0.length - 1].clone().sub(at);
        p.joinOffset = new THREE.Vector3(d.dot(f.T), d.dot(f.N), d.dot(f.B));
        const t = p.restTangentAt(p.L, new THREE.Vector3());
        p.joinTangentLocal = new THREE.Vector3(t.dot(f.T), t.dot(f.N), t.dot(f.B));
      }
      const f = long.frameAt(sJ);
      const at = new THREE.Vector3(); long.curveAt(sJ, at);
      const o = p.joinOffset, tl = p.joinTangentLocal;
      const point = at.addScaledVector(f.T, o.x).addScaledVector(f.N, o.y).addScaledVector(f.B, o.z);
      const tan = new THREE.Vector3().addScaledVector(f.T, tl.x).addScaledVector(f.N, tl.y).addScaledVector(f.B, tl.z).normalize();
      p.buildCurve(rig, { point, tangent: tan }, rig.pose, isRest);
    }
    if (!isRest) {
      if (this.skin) this.skin.deform(rig, this.parts[0].muscle);
      else this.parts.forEach((p) => p.deform(rig));
    }
    this.placeGroup();
    if (guides.visible) this.refreshGuides();
  }

  // one line of action per head (its current curve, in the group's frame)
  refreshGuides() {
    drawGuides(this, this.parts.map((p) => p.P));
  }

  // The arm muscles ride on the scapula: moving the shoulder girdle only moves them.
  placeGroup() {
    this.group.matrix.copy(this.rig.girdleMatrix());
    this.group.matrixWorldNeedsUpdate = true;
  }

  // Bring the muscle up to date with its rig's pose, doing only the work the change needs.
  sync() {
    const p = this.rig.pose;
    const shape = `${p.shoulder}|${p.abd}|${p.hAbd}|${p.rot}|${p.elbow}|${p.pron}`, girdle = `${p.elev}|${p.retr}|${p.upRot}`;
    if (shape !== this.lastShape) { this.update(); this.lastShape = shape; this.lastGirdle = girdle; }
    else if (girdle !== this.lastGirdle) { this.placeGroup(); this.lastGirdle = girdle; }
  }

  // How hard each head works in an action: `work` gives { head: weight }; heads it leaves out
  // are carried along passively. With no `work`, every head works.
  workFor(action) {
    return this.parts.map((p) => (action?.work ? action.work[p.def.id] || 0 : 1));
  }

  // Mean shortening of the bellies of the heads that do the action.
  shorteningFor(action) {
    const w = this.workFor(action);
    let num = 0, den = 0;
    this.parts.forEach((p, i) => { num += w[i] * (p.shortening || 0); den += w[i]; });
    return den > 0 ? num / den : 0;
  }
  get shortening() { return this.shorteningFor(null); }

  setActivation(a, action) {
    const key = `${a.toFixed(2)}|${action?.id || ''}`;
    if (key === this.activationKey) return;
    this.activationKey = key;
    const w = this.workFor(action);
    // only the working heads thicken: reshape when that changes
    let changed = false;
    this.parts.forEach((p, i) => { if (p.work !== w[i]) { p.work = w[i]; changed = true; } });
    if (changed) this.lastShape = null;
    if (this.skin) {
      const byHead = this.skin.heads.map((id) => w[this.parts.indexOf(this.byId[id])]);
      this.skin.setActivation(a, byHead);
    } else this.parts.forEach((p, i) => p.setActivation(a * (0.1 + 0.9 * w[i])));
  }
}

// ------------------------------------------------------------------ flat muscles (sheets)
//
// The latissimus dorsi and the trapezius are broad sheets whose fibres fan out from a long
// origin on the trunk to a short insertion on a bone that moves. The build maps each sheet's
// fibres (t: from origin 0 to insertion 1; u: across the fibres) and samples "strands", fibre
// lines on the sheet's mid-surface. Every vertex is stored relative to the strands near it.
//
// When the bones move, each strand is rebuilt like the line of action of the arm muscles:
//   * the part that lies on the trunk stays where it is;
//   * from there it runs as a smooth curve to its insertion, which moves with its bone, with
//     its rest curvature put back on;
//   * it stays outside the rib cage and the scapula (it slides over them, never through them);
//   * its tendon and aponeurosis keep their length, and the fleshy part takes the change.
// The sheet's thickness then keeps the volume of each small patch constant: where the fibres
// shorten and crowd together the patch thickens, outward only, because its deep surface lies
// on the bone and the muscles under it.

const SHEET_DENSE = 64;
const SHEET_MARGIN = 0.004; // how close the mid-surface may come to a bone it slides over
const SHEET_DEPTH = 0.012;  // the most a flat muscle is thick
const SHEET_NORMAL_PASSES = 3; // how far the latissimus' sheet normal is averaged over (grid steps)
const SHEET_EVEN_PASSES = 6; // how far the latissimus' fibre movement is evened out (in grid steps, squared)

// Signed distance to a convex polytope given as planes [nx, ny, nz, d] (n . x + d <= 0 inside);
// writes the push-out direction to `out`.
function polytopeDistance(planes, x, out) {
  let best = -Infinity, bi = 0;
  for (let i = 0; i < planes.length; i++) {
    const p = planes[i];
    const d = p[0] * x.x + p[1] * x.y + p[2] * x.z + p[3];
    if (d > best) { best = d; bi = i; }
  }
  const p = planes[bi];
  if (out) out.set(p[0], p[1], p[2]);
  return best;
}

// The same, rounded off over about `tau` (a smooth max of the planes), so that a point sliding
// over the rib cage is pushed along a smooth surface instead of from facet to facet.
function softPolytopeDistance(planes, x, out, tau = 0.006) {
  let m = -Infinity;
  const d = softPolytopeDistance.buf || (softPolytopeDistance.buf = new Float64Array(planes.length));
  for (let i = 0; i < planes.length; i++) {
    const p = planes[i];
    d[i] = p[0] * x.x + p[1] * x.y + p[2] * x.z + p[3];
    if (d[i] > m) m = d[i];
  }
  let sum = 0, gx = 0, gy = 0, gz = 0;
  for (let i = 0; i < planes.length; i++) {
    if (d[i] < m - 8 * tau) continue;
    const w = Math.exp((d[i] - m) / tau), p = planes[i];
    sum += w; gx += w * p[0]; gy += w * p[1]; gz += w * p[2];
  }
  if (out) out.set(gx, gy, gz).normalize();
  return m + tau * Math.log(sum);
}

class SheetPart {
  constructor(def, buf, label, muscle) {
    this.def = def;
    this.muscle = muscle;
    this.label = label;
    this.rest = readArray(buf, def.positions);
    const index = readArray(buf, def.indices);
    this.vt = readArray(buf, def.fibre_t);
    this.vu = readArray(buf, def.fibre_u);
    const K = (this.K = def.K), J = (this.J = def.J);
    const S = readArray(buf, def.strands);
    this.strands = [];
    for (let k = 0; k < K; k++) {
      const P0 = [];
      for (let j = 0; j < J; j++) P0.push(new THREE.Vector3(S[(k * J + j) * 3], S[(k * J + j) * 3 + 1], S[(k * J + j) * 3 + 2]));
      const C0 = P0; // (smoothed in the build; samples stay at their fibre coordinate t)
      const s0 = [0];
      for (let j = 1; j < J; j++) s0.push(s0[j - 1] + C0[j].distanceTo(C0[j - 1]));
      const L = s0[J - 1];
      const u = k / (K - 1);
      const prox = def.strand_a ? def.strand_a[k] : def.prox_tendon_m ? def.prox_tendon_m[0] + (def.prox_tendon_m[1] - def.prox_tendon_m[0]) * u : 0;
      const a = Math.min(prox, 0.3 * L);
      const b = Math.max(a + 0.4 * L, def.strand_b ? Math.min(L, def.strand_b[k]) : L - (def.dist_tendon_m || 0));
      // where the strand leaves the trunk: a set length from the insertion, or from the origin
      const sF = def.free_m ? Math.max(0.3 * L, L - def.free_m) : Math.min(def.fixed_m || 0, 0.5 * L);
      this.strands.push({ C0, s0, L, a, b, sF, dense: Array.from({ length: SHEET_DENSE }, () => new THREE.Vector3()), path: [], arc: [] });
    }
    this.G = Array.from({ length: K * J }, () => new THREE.Vector3());
    this.T = Array.from({ length: K * J }, () => new THREE.Vector3());
    this.W = Array.from({ length: K * J }, () => new THREE.Vector3());
    this.N = Array.from({ length: K * J }, () => new THREE.Vector3());
    this.thick = new Float32Array(K * J).fill(1);
    // how hard each strand works in the current action (1 = fully, 0 = carried along passively)
    this.work = new Float32Array(K).fill(1);
    this.region = def.strand_region || null;
    this.tendonW = def.tendon ? readArray(buf, def.tendon) : null;
    this.belly = new Float32Array(K * J);
    for (let k = 0; k < K; k++) {
      const st = this.strands[k];
      for (let j = 0; j < J; j++) {
        const s = st.s0[j];
        this.belly[k * J + j] = smooth(st.a - 0.008, st.a + 0.008, s) * (1 - smooth(st.b - 0.008, st.b + 0.008, s));
      }
    }
    this.shortening = 0;
    // The shoulder girdle turns the sheet only a little: each vertex keeps its offset along the
    // sheet as at rest and follows the fibre grid's displacement, which stays smooth even where the
    // fibres converge on a small insertion (turning a far offset with the local frame would tear it).
    this.slide = def.moves_with === 'girdle' ? new Float32Array(this.rest.length) : null;

    this.geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(this.rest), 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.position);
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.colors = new THREE.BufferAttribute(new Float32Array(this.rest.length), 3);
    this.geometry.setAttribute('color', this.colors);
    this.geometry.computeVertexNormals();
  }

  restPoint(st, s, out) {
    const { s0, C0 } = st;
    let i = 1;
    while (i < s0.length - 1 && s0[i] < s) i++;
    const t = Math.min(1, Math.max(0, (s - s0[i - 1]) / (s0[i] - s0[i - 1])));
    return out.lerpVectors(C0[i - 1], C0[i], t);
  }
  restTangent(st, s, out) {
    const a = this.restPoint(st, Math.max(0, s - 0.008), new THREE.Vector3());
    const b = this.restPoint(st, Math.min(st.L, s + 0.008), new THREE.Vector3());
    return out.subVectors(b, a).normalize();
  }

  // Rebuild strand k for the insertion transform M (rest coordinates to now).
  buildStrand(k, M, ctx, isRest) {
    const st = this.strands[k], J = this.J;
    const { C0, s0, L, sF } = st;
    const H = st.dense, D = SHEET_DENSE;
    let sE = sF; // where the strand leaves the trunk now
    if (this.def.moves_with !== 'girdle') {
      // The insertion swings far with the arm: from where it leaves the trunk the strand is a
      // smooth curve to the insertion, with its rest bowing put back on.
      const end = C0[J - 1].clone().applyMatrix4(M);
      if (isRest) st.chord0 = this.restPoint(st, sF, new THREE.Vector3()).distanceTo(end);
      // A strand pulled taut straightens: its rest bowing fades, it meets its insertion along the
      // line from where it leaves the trunk, and it lifts off the trunk further back toward its
      // origin, so it doesn't bend sharply where it leaves the chest wall.
      const taut0 = isRest ? 0 : smooth(0, 0.25, this.restPoint(st, sF, new THREE.Vector3()).distanceTo(end) / st.chord0 - 1);
      const sMin = Math.max(0.3 * L, sF - 0.12);
      sE = sF - (sF - sMin) * taut0;
      const PA = this.restPoint(st, sE, new THREE.Vector3());
      const tA = this.restTangent(st, sE, new THREE.Vector3());
      // fibres that arise from the clavicle (the pectoralis major's clavicular fibres) are carried
      // with it: their part on the bone and where they leave it
      const cw = !isRest && this.def.strand_clavicle ? this.def.strand_clavicle[k] : 0;
      if (cw > 1e-3) {
        PA.lerp(PA.clone().applyMatrix4(ctx.clavM), cw);
        tA.lerp(tA.clone().transformDirection(ctx.clavM), cw).normalize();
      }
      const n0 = new THREE.Vector3(0, 1, 0).addScaledVector(tA, -tA.y).normalize();
      const tE = this.restTangent(st, L, new THREE.Vector3()).transformDirection(M);
      const chord = PA.distanceTo(end);
      const taut = taut0;
      tE.lerp(end.clone().sub(PA).normalize(), taut).normalize();
      const m0 = tA.clone().multiplyScalar(chord), m1 = tE.multiplyScalar(chord);
      for (let i = 0; i < D; i++) hermite(PA, m0, end, m1, i / (D - 1), H[i]);
      const fr = st.frames || (st.frames = makeFrames(D));
      rmf(H, n0, fr);
      // the rest bowing, measured from the same curve built at rest from this release point
      if (isRest || Math.abs(sE - (st.resAt ?? -1)) > 1e-4) {
        const E0 = C0[J - 1], c0 = PA.distanceTo(E0);
        const R0 = st.R0 || (st.R0 = Array.from({ length: D }, () => new THREE.Vector3()));
        const a0 = tA.clone().multiplyScalar(c0), b0 = this.restTangent(st, L, new THREE.Vector3()).multiplyScalar(c0);
        for (let i = 0; i < D; i++) hermite(PA, a0, E0, b0, i / (D - 1), R0[i]);
        const f0 = st.frames0 || (st.frames0 = makeFrames(D));
        rmf(R0, n0, f0);
        st.res = st.res || Array.from({ length: D }, () => new THREE.Vector3());
        for (let i = 0; i < D; i++) {
          const r = this.restPoint(st, sE + ((L - sE) * i) / (D - 1), new THREE.Vector3()).sub(R0[i]);
          st.res[i].set(r.dot(f0.T[i]), r.dot(f0.N[i]), r.dot(f0.B[i]));
        }
        st.resAt = sE;
      }
      for (let i = 1; i < D - 1; i++) {
        const r = st.res[i], w = 1 - taut;
        H[i].addScaledVector(fr.T[i], r.x * w).addScaledVector(fr.N[i], r.y * w).addScaledVector(fr.B[i], r.z * w);
      }
    } else {
      // The shoulder girdle moves its insertion a few centimetres. A fibre is carried along with
      // it: from where it leaves the trunk it follows its insertion more and more toward the end,
      // so it stretches or slackens evenly along its length and neighbouring fibres move together.
      // Fibres that insert on the clavicle follow it, those on the scapula follow that, and the
      // ones between blend the two.
      if (!st.restDense) {
        st.restDense = [];
        st.carry = new Float32Array(D);
        for (let i = 0; i < D; i++) {
          st.restDense.push(this.restPoint(st, sF + ((L - sF) * i) / (D - 1), new THREE.Vector3()));
          const u = i / (D - 1);
          st.carry[i] = u * u * (3 - 2 * u);
        }
      }
      // Only the insertion is moved by the bone; the fibre is not glued to the bone it lies over
      // (the scapula slides under the lower fibres), so each point takes its share of the
      // insertion's displacement.
      const cw = this.def.strand_clavicle ? this.def.strand_clavicle[k] : 0;
      const E = st.restDense[D - 1];
      const a = E.clone().applyMatrix4(M.scapula || M), b = E.clone().applyMatrix4(M.clavicle || M);
      const delta = a.lerp(b, cw).sub(E);
      for (let i = 0; i < D; i++) H[i].copy(st.restDense[i]).addScaledVector(delta, st.carry[i]);
    }
    // slide over the rib cage, never through it (the scapula is handled per vertex, below)
    const n = new THREE.Vector3(), q = new THREE.Vector3();
    const push = st.push || (st.push = new Float32Array(D));
    push.fill(0);
    if (this.def.moves_with === 'arm') {
      // (from the girdle to the arm: only the rest grid is built here; see updateArm)
    } else if (isRest) {
      st.sdT = new Float32Array(D);
      for (let i = 0; i < D; i++) {
        st.sdT[i] = Math.min(SHEET_MARGIN, polytopeDistance(ctx.thorax, H[i]));
      }
    } else {
      for (let i = 1; i < D - 1; i++) {
        for (let it = 0; it < 3; it++) {
          const d = polytopeDistance(ctx.thorax, H[i], n);
          if (d >= st.sdT[i]) break;
          H[i].addScaledVector(n, st.sdT[i] - d); push[i] += st.sdT[i] - d;
        }
      }
    }
    // the whole path: the part on the trunk (lifted only where the scapula moves under it),
    // then the free part; arc lengths in rest units
    if (!st.fixedBuf) {
      st.fixedBuf = [];
      for (let j = 0; j < J && s0[j] < sF - 1e-5; j++) {
        st.fixedBuf.push(C0[j].clone());
      }
    }
    let nFixed = 0;
    while (nFixed < st.fixedBuf.length && s0[nFixed] < sE - 1e-5) nFixed++;
    const path = st.path, arc = st.arc;
    path.length = 0; arc.length = 0;
    const pushed = st.pushed || (st.pushed = []);
    pushed.length = 0;
    const cwF = !isRest && this.def.moves_with === 'humerus' && this.def.strand_clavicle ? this.def.strand_clavicle[k] : 0;
    for (let j = 0; j < nFixed; j++) {
      const f = st.fixedBuf[j].copy(C0[j]);
      if (cwF > 1e-3) f.lerp(C0[j].clone().applyMatrix4(ctx.clavM), cwF);
      path.push(f);
      pushed.push(0);
    }
    for (let i = 0; i < D; i++) { path.push(H[i]); pushed.push(push[i]); }
    // round off the dents the contact made, only around them
    if (!isRest && pushed.some((x) => x > 2e-4)) {
      const nP = path.length, wgt = new Float32Array(nP);
      for (let i = 0; i < nP; i++) {
        if (pushed[i] <= 2e-4) continue;
        for (let d = -4; d <= 4; d++) {
          const ii = i + d;
          if (ii > 0 && ii < nP - 1) wgt[ii] = Math.max(wgt[ii], Math.min(1, pushed[i] / 0.003) * (1 - Math.abs(d) / 5));
        }
      }
      const tmp = path.map((h) => h.clone());
      for (let it = 0; it < 4; it++) {
        for (let i = 1; i < nP - 1; i++) tmp[i].copy(path[i - 1]).add(path[i + 1]).multiplyScalar(0.5);
        for (let i = 1; i < nP - 1; i++) if (wgt[i] > 0) path[i].lerp(tmp[i], 0.5 * wgt[i]);
      }
    }
    let acc = 0;
    arc.push(0);
    for (let i = 1; i < path.length; i++) { acc += path[i].distanceTo(path[i - 1]); arc.push(acc); }
    if (isRest) st.restLen = acc;
    const unit = L / st.restLen;
    const Lcur = acc * unit;
    // material along the path: tendons keep their length, the fleshy part takes the change
    const Lb0 = st.b - st.a;
    const Lb = Math.max(0.4 * Lb0, Lb0 + Lcur - L);
    st.ratio = Lb / Lb0;
    let seg = 1;
    for (let j = 0; j < J; j++) {
      const s = s0[j];
      let sigma = s <= st.a ? s : s <= st.b ? st.a + (s - st.a) * st.ratio : st.a + Lb + (s - st.b);
      sigma = Math.min(Lcur, Math.max(0, sigma)) / unit;
      while (seg < arc.length - 1 && arc[seg] < sigma) seg++;
      const t = (sigma - arc[seg - 1]) / Math.max(1e-9, arc[seg] - arc[seg - 1]);
      this.G[k * J + j].lerpVectors(path[seg - 1], path[seg], Math.min(1, Math.max(0, t)));
    }
  }

  // The latissimus: each strand is built on its own, so neighbouring strands can move a little
  // differently (where each leaves the chest wall, how it is pushed off the ribs). Even that out:
  // the fibres' movement from rest is smoothed across and along the sheet (its rest shape is kept),
  // then the sheet is laid back on the rib cage, which it slides over: it neither sinks into it
  // nor, where it lay on the chest wall at rest, lifts off it.
  evenOut(ctx) {
    const K = this.K, J = this.J, G = this.G, G0 = this.G0;
    const D = this.evenD || (this.evenD = new Float32Array(3 * K * J)), E = this.evenE || (this.evenE = new Float32Array(3 * K * J));
    for (let i = 0; i < K * J; i++) { D[3 * i] = G[i].x - G0[i].x; D[3 * i + 1] = G[i].y - G0[i].y; D[3 * i + 2] = G[i].z - G0[i].z; }
    const pass = (dk, dj, pinEnds) => {
      E.set(D);
      for (let k = 0; k < K; k++) for (let j = 0; j < J; j++) {
        if (pinEnds && (j === 0 || j === J - 1)) continue;
        const i = k * J + j;
        const a = dk ? (k > 0 ? i - J : i) : j > 0 ? i - 1 : i;
        const b = dk ? (k < K - 1 ? i + J : i) : j < J - 1 ? i + 1 : i;
        for (let c = 0; c < 3; c++) D[3 * i + c] = 0.5 * E[3 * i + c] + 0.25 * (E[3 * a + c] + E[3 * b + c]);
      }
    };
    for (let it = 0; it < SHEET_EVEN_PASSES; it++) { pass(1, 0, true); pass(0, 1, true); }
    for (let i = 0; i < K * J; i++) G[i].set(G0[i].x + D[3 * i], G0[i].y + D[3 * i + 1], G0[i].z + D[3 * i + 2]);
    // on the rib cage: each node keeps at least its rest distance from it, and a node that lay on
    // the chest wall at rest (before its strand leaves the trunk) stays on it
    if (!this.gd0) {
      this.gd0 = new Float32Array(K * J); this.onChest = new Float32Array(K * J);
      for (let k = 0; k < K; k++) {
        const st = this.strands[k];
        for (let j = 0; j < J; j++) {
          const i = k * J + j, d = softPolytopeDistance(ctx.thorax, G0[i]);
          this.gd0[i] = d;
          this.onChest[i] = d < 0.02 ? 1 - smooth(st.sF - 0.04, st.sF, st.s0[j]) : 0;
        }
      }
    }
    const n = new THREE.Vector3();
    for (let i = 0; i < K * J; i++) {
      const j = i % J;
      if (j === 0 || j === J - 1) continue;
      for (let it = 0; it < 2; it++) {
        const d = softPolytopeDistance(ctx.thorax, G[i], n), lo = Math.min(this.gd0[i], SHEET_MARGIN + 0.002);
        let move = 0;
        if (d < lo) move = lo - d;
        else if (this.onChest[i] > 0 && d > this.gd0[i] + 0.001) move = -this.onChest[i] * (d - this.gd0[i] - 0.001);
        if (Math.abs(move) < 1e-5) break;
        G[i].addScaledVector(n, move);
      }
    }
  }

  // Frames and thickness on the strand grid.
  gridFrames(isRest) {
    const K = this.K, J = this.J, G = this.G;
    if (isRest) this.area0 = new Float32Array(K * J);
    for (let k = 0; k < K; k++) {
      for (let j = 0; j < J; j++) {
        const i = k * J + j;
        const T = this.T[i].subVectors(G[k * J + Math.min(J - 1, j + 1)], G[k * J + Math.max(0, j - 1)]);
        const W = this.W[i].subVectors(G[Math.min(K - 1, k + 1) * J + j], G[Math.max(0, k - 1) * J + j]);
        const N = this.N[i].crossVectors(T, W);
        const area = N.length() / ((Math.min(J - 1, j + 1) - Math.max(0, j - 1)) * (Math.min(K - 1, k + 1) - Math.max(0, k - 1)));
        if (isRest) this.area0[i] = area;
        // incompressible: a patch whose area shrinks gets thicker (only in the fleshy part)
        // the shoulder girdle: fibres converge on a small insertion, where the grid's patches are
        // too thin to measure; a strand's fleshy part keeps its volume as it shortens or lengthens
        const r = this.girdleFrames && !isRest ? Math.min(1.6, Math.max(0.7, 1 / this.strands[k].ratio))
          : Math.min(2.0, Math.max(0.6, this.area0[i] / Math.max(1e-12, area)));
        // working fibres shorten and thicken; resting fibres that go slack keep their thickness,
        // and stretched ones thin a little
        const rp = r > 1 ? 1 : 1 + (r - 1) * 0.5;
        const w = this.work[k];
        this.thick[i] = 1 + (rp + (r - rp) * w - 1) * this.belly[i];
        N.normalize().multiplyScalar(this.nSign || 1);
        T.normalize();
        W.crossVectors(N, T);
      }
    }
    if (isRest) {
      // orient the normals away from the body
      let dot = 0;
      const c = new THREE.Vector3();
      const out = this.def.moves_with === 'arm' && { anterior: [0, 0, 1], posterior: [0, 0, -1] }[this.muscle.outward];
      for (let i = 0; i < K * J; i++) {
        if (out) { dot += this.N[i].x * out[0] + this.N[i].y * out[1] + this.N[i].z * out[2]; continue; }
        c.set(0, G[i].y, 0.02); dot += this.N[i].dot(G[i].clone().sub(c));
      }
      this.nSign = dot < 0 ? -1 : 1;
      if (this.nSign < 0) for (let i = 0; i < K * J; i++) { this.N[i].negate(); this.W[i].negate(); }
      if (this.slide) this.N0 = this.N.map((n) => n.clone());
    } else if (this.girdleFrames) {
      // where the fibres converge the grid is too fine to give a normal: turn the rest normal with
      // the bones instead, as much as the strand is carried along at that point
      const { qS, qC } = this.girdleFrames, q = new THREE.Quaternion(), qn = new THREE.Quaternion(), I = new THREE.Quaternion();
      for (let k = 0; k < K; k++) {
        const st = this.strands[k];
        q.slerpQuaternions(qS, qC, this.def.strand_clavicle ? this.def.strand_clavicle[k] : 0);
        for (let j = 0; j < J; j++) {
          const i = k * J + j;
          const u = Math.min(1, Math.max(0, (st.s0[j] - st.sF) / (st.L - st.sF)));
          qn.slerpQuaternions(I, q, u * u * (3 - 2 * u));
          this.N[i].copy(this.N0[i]).applyQuaternion(qn);
          this.W[i].crossVectors(this.N[i], this.T[i]).normalize();
          this.T[i].crossVectors(this.W[i], this.N[i]);
        }
      }
    }
    if (!this.slide) {
      // The latissimus' neighbouring strands are sampled at their own fibre coordinate, so across
      // the sheet a node's neighbours lie a little ahead or behind: the normal measured from them
      // wobbles from node to node. Average it over the nodes around (at rest and when moving alike,
      // so the rest shape is kept) for a sheet that bends smoothly.
      const NN = this.NN || (this.NN = this.N.map((n) => n.clone()));
      for (let pass = 0; pass < SHEET_NORMAL_PASSES; pass++) {
        for (let i = 0; i < K * J; i++) NN[i].copy(this.N[i]);
        for (let k = 0; k < K; k++) for (let j = 0; j < J; j++) {
          const n = this.N[k * J + j].set(0, 0, 0);
          for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) {
            const kk = k + dk, jj = j + dj;
            if (kk < 0 || kk >= K || jj < 0 || jj >= J) continue;
            n.addScaledVector(NN[kk * J + jj], dk || dj ? 1 : 2);
          }
          n.normalize();
        }
      }
      for (let i = 0; i < K * J; i++) {
        const N = this.N[i], T = this.T[i];
        T.addScaledVector(N, -T.dot(N)).normalize();
        this.W[i].crossVectors(N, T);
      }
    }
  }

  // Grid cell and weights for vertex i.
  cell(i) {
    const K = this.K, J = this.J;
    const kf = Math.min(K - 1, Math.max(0, this.vu[i] * (K - 1)));
    const jf = Math.min(J - 1, Math.max(0, this.vt[i] * (J - 1)));
    const k0 = Math.min(K - 2, Math.floor(kf)), j0 = Math.min(J - 2, Math.floor(jf));
    return [k0 * J + j0, kf - k0, jf - j0];
  }

  interp(A, c, fk, fj, out) {
    const J = this.J;
    const a = A[c], b = A[c + 1], d = A[c + J], e = A[c + J + 1];
    const w00 = (1 - fk) * (1 - fj), w01 = (1 - fk) * fj, w10 = fk * (1 - fj), w11 = fk * fj;
    return out.set(a.x * w00 + b.x * w01 + d.x * w10 + e.x * w11, a.y * w00 + b.y * w01 + d.y * w10 + e.y * w11, a.z * w00 + b.z * w01 + d.z * w10 + e.z * w11);
  }

  bind() {
    const nV = this.vt.length, K = this.K, J = this.J;
    // tendon colour: from the build where it mapped the tendons, else from each vertex's place
    // along its strand
    this.tendon = new Float32Array(nV);
    if (this.tendonW) this.tendon.set(this.tendonW);
    else for (let i = 0; i < nV; i++) {
      const [c, fk, fj] = this.cell(i);
      const b = this.belly;
      const v = b[c] * (1 - fk) * (1 - fj) + b[c + 1] * (1 - fk) * fj + b[c + J] * fk * (1 - fj) + b[c + J + 1] * fk * fj;
      this.tendon[i] = 1 - v;
    }
    this.cells = new Int32Array(nV);
    // The shoulder girdle turns the sheet only a little: each vertex keeps its offset along the
    // sheet as at rest and follows the fibre grid's displacement, which stays smooth even where the
    // fibres converge on a small insertion (turning a far offset with the local frame would tear it).

    this.fk = new Float32Array(nV);
    this.fj = new Float32Array(nV);
    this.local = new Float32Array(nV * 3);
    const P = new THREE.Vector3(), T = new THREE.Vector3(), W = new THREE.Vector3(), N = new THREE.Vector3(), d = new THREE.Vector3();
    const deep = new Float32Array(K * J).fill(0);
    for (let i = 0; i < nV; i++) {
      const [c, fk, fj] = this.cell(i);
      this.cells[i] = c; this.fk[i] = fk; this.fj[i] = fj;
      this.frameAt(c, fk, fj, P, T, W, N);
      d.set(this.rest[3 * i] - P.x, this.rest[3 * i + 1] - P.y, this.rest[3 * i + 2] - P.z);
      this.local[3 * i] = d.dot(T); this.local[3 * i + 1] = d.dot(W); this.local[3 * i + 2] = d.dot(N);
      const near = c + (fk > 0.5 ? J : 0) + (fj > 0.5 ? 1 : 0);
      deep[near] = Math.min(deep[near], this.local[3 * i + 2]);
      if (this.slide) {
        // offset along the sheet from the fibre grid, kept as it is at rest
        const l2 = this.local[3 * i + 2];
        this.slide[3 * i] = d.x - N.x * l2; this.slide[3 * i + 1] = d.y - N.y * l2; this.slide[3 * i + 2] = d.z - N.z * l2;
      }
    }
    // the deep surface under each node (smoothed), which stays where it is as the sheet thickens
    for (let pass = 0; pass < 4; pass++) {
      const nd = deep.slice();
      for (let k = 0; k < K; k++) for (let j = 0; j < J; j++) {
        let s = 0, w = 0;
        for (const [dk, dj] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const kk = k + dk, jj = j + dj;
          if (kk < 0 || kk >= K || jj < 0 || jj >= J) continue;
          s += deep[kk * J + jj] * (dk || dj ? 1 : 2); w += dk || dj ? 1 : 2;
        }
        nd[k * J + j] = Math.min(deep[k * J + j], s / w);
      }
      deep.set(nd);
    }
    this.deepNode = deep;
    this.G0 = this.G.map((g) => g.clone());
    this.N0r = this.N.map((n) => n.clone());
    this.setActivation(0);
  }

  frameAt(c, fk, fj, P, T, W, N) {
    this.interp(this.G, c, fk, fj, P);
    this.interp(this.N, c, fk, fj, N).normalize();
    this.interp(this.T, c, fk, fj, T);
    T.addScaledVector(N, -T.dot(N)).normalize();
    W.crossVectors(N, T);
  }

  // From the shoulder girdle to the arm (deltoid, rotator cuff, teres major). These muscles wrap
  // over the head of the humerus, about which the arm turns. Each point of the muscle turns about
  // the centre of the joint by a share of the arm's turn: none where the fibres arise on the girdle
  // (and over the part of the belly that lies on the scapula), all of it at the insertion and along
  // the distal tendon, and smoothly in between along each fibre. A turn about the centre keeps
  // every point's distance from it, so the fibres wrap round the head instead of cutting through,
  // and neighbouring points turn by nearly the same amount, so the muscle cannot tear. The fleshy
  // part of each fibre then keeps its volume: as it shortens it thickens outward from its deep
  // surface (only the fibres that do the action; resting ones that slacken keep their thickness).
  updateArm(ctx) {
    const rig = ctx.rig, K = this.K, J = this.J, G = this.G;
    if (!this.armW) {
      const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      this.armW = new Float32Array(K * J);
      this.strands.forEach((st, k) => {
        const t0 = st.sF / st.L;
        // (a taut muscle: its tendon too runs straight, held by the bone only at its insertion)
        const t1 = Math.max(t0 + 0.2, this.def.arm_path === 'chord' ? 1 - 0.008 / st.L : st.b / st.L);
        for (let j = 0; j < J; j++) this.armW[k * J + j] = sm(t0, t1, st.s0[j] / st.L);
      });
      const nV = this.vt.length;
      this.armWv = new Float32Array(nV);
      for (let i = 0; i < nV; i++) {
        const c = this.cells[i], fk = this.fk[i], fj = this.fj[i], w = this.armW;
        this.armWv[i] = w[c] * (1 - fk) * (1 - fj) + w[c + 1] * (1 - fk) * fj + w[c + J] * fk * (1 - fj) + w[c + J + 1] * fk * fj;
      }
    }
    // Most of these muscles ride on the scapula and are worked out in its rest frame; one that
    // arises from the trunk (the pectoralis major) is worked out in the body's frame instead, with
    // the humerus wherever the girdle and the shoulder joint have taken it.
    const trunk = this.def.arm_frame === 'trunk';
    const Hm = trunk ? (this.armHm || (this.armHm = new THREE.Matrix4())).multiplyMatrices(ctx.scapM, rig.H1) : rig.H1;
    if (trunk) this.armQ0 = (this.armQ0 || new THREE.Quaternion()).setFromRotationMatrix(Hm);
    const W = this.armW, c = rig.gh;
    const qN = this.armQ || (this.armQ = Array.from({ length: K * J }, () => new THREE.Quaternion()));
    const qH = trunk ? this.armQ0 : rig.shoulderQ, I = new THREE.Quaternion(), S = new THREE.Quaternion(), R1 = new THREE.Quaternion();
    const qa = new THREE.Quaternion(), sig = this.armSig || (this.armSig = new Float32Array(K));
    const ax = new THREE.Vector3(), b0 = new THREE.Vector3(), b1 = new THREE.Vector3(), p0 = new THREE.Vector3(), p1 = new THREE.Vector3();
    const chord = this.def.arm_path === 'chord';
    for (let k = 0; k < K && !chord; k++) {
      const st = this.strands[k];
      // the fibre's swing: about the line from the joint centre to its origin (like a door on its
      // hinge), then opening or closing the angle it makes with that line, to bring its insertion
      // where the arm has taken it
      ax.subVectors(st.C0[0], c).normalize();
      b0.subVectors(st.C0[J - 1], c);
      b1.copy(st.C0[J - 1]).applyMatrix4(rig.H1).sub(c);
      p0.copy(b0).addScaledVector(ax, -b0.dot(ax)); p1.copy(b1).addScaledVector(ax, -b1.dot(ax));
      R1.identity();
      if (p0.lengthSq() > 1e-8 && p1.lengthSq() > 1e-8) {
        const ang = Math.atan2(ax.dot(p0.clone().cross(p1)), p0.dot(p1));
        R1.setFromAxisAngle(ax, ang);
      }
      S.setFromUnitVectors(b0.clone().applyQuaternion(R1).normalize(), b1.clone().normalize()).multiply(R1);
      st.swing = (st.swing || new THREE.Quaternion()).copy(S);
      // a fibre takes the shorter of the two ways: turned with the arm, or swung on its hinge
      let L1 = 0, L2 = 0;
      for (let j = 1; j < J; j++) {
        const w = W[k * J + j], w0 = W[k * J + j - 1];
        p0.subVectors(st.C0[j], c).applyQuaternion(qa.slerpQuaternions(I, qH, w)); p1.subVectors(st.C0[j - 1], c).applyQuaternion(qa.slerpQuaternions(I, qH, w0));
        L1 += p0.distanceTo(p1);
        p0.subVectors(st.C0[j], c).applyQuaternion(qa.slerpQuaternions(I, S, w)); p1.subVectors(st.C0[j - 1], c).applyQuaternion(qa.slerpQuaternions(I, S, w0));
        L2 += p0.distanceTo(p1);
      }
      sig[k] = smooth(-0.004, 0.004, L1 - L2);
    }
    for (let it = 0; it < 3; it++) {
      const t = sig.slice();
      for (let k = 0; k < K; k++) sig[k] = 0.25 * t[Math.max(0, k - 1)] + 0.5 * t[k] + 0.25 * t[Math.min(K - 1, k + 1)];
    }
    for (let k = 0; k < K; k++) {
      const st = this.strands[k];
      let Lcur = 0;
      for (let j = 0; j < J; j++) {
        const i = k * J + j, w = W[i];
        // along the distal tendon it turns wholly with the humerus (and twists with it)
        if (chord) {
          // a long muscle far from the joint runs taut from its origin to where its insertion is
          // now: its line is the straight blend of the two, its cross-section turns with the arm
          qN[i].slerpQuaternions(I, qH, w);
          G[i].copy(st.C0[j]).applyMatrix4(Hm).sub(st.C0[j]).multiplyScalar(w).add(st.C0[j]);
          if (trunk) {
            // fibres that arise from the clavicle are carried with it toward their origin
            const cw = this.def.strand_clavicle ? this.def.strand_clavicle[k] * (1 - w) : 0;
            if (cw > 1e-3) G[i].add(p0.copy(st.C0[j]).applyMatrix4(ctx.clavM).sub(st.C0[j]).multiplyScalar(cw));
            // and they pass over the rib cage, never through it
            if (w > 0) {
              const sd = this.armSd || (this.armSd = new Float32Array(K * J).fill(NaN));
              if (Number.isNaN(sd[i])) sd[i] = Math.min(0.01, polytopeDistance(ctx.thorax, st.C0[j]));
              const d = polytopeDistance(ctx.thorax, G[i], p1);
              if (d < sd[i]) G[i].addScaledVector(p1, sd[i] - d);
            }
          }
        } else {
          qN[i].slerpQuaternions(I, qH, w).slerp(qa.slerpQuaternions(I, st.swing, w), sig[k]).slerp(qH, smooth(0.75, 1, w));
          G[i].subVectors(st.C0[j], c).applyQuaternion(qN[i]).add(c);
        }
        if (j) Lcur += G[i].distanceTo(G[i - 1]);
      }
      // tendons keep their length: the fleshy part takes the change
      const Lb0 = st.b - st.a;
      st.ratio = Math.max(0.4, (Lb0 + Lcur - st.L) / Lb0);
      for (let j = 0; j < J; j++) {
        const i = k * J + j, r = Math.min(1.6, Math.max(0.7, 1 / st.ratio));
        const rp = r > 1 ? 1 : 1 + (r - 1) * 0.5;
        this.thick[i] = 1 + (rp + (r - rp) * this.work[k] - 1) * this.belly[i];
      }
    }
    let num = 0, den = 0;
    for (const st of this.strands) { num += (st.b - st.a) * st.ratio; den += st.b - st.a; }
    this.shortening = 1 - num / den;
    const pos = this.position.array, R0 = this.rest, L = this.local, th = this.thick, dp = this.deepNode;
    const p = new THREE.Vector3(), n = new THREE.Vector3(), qv = new THREE.Quaternion(), gh = rig.gh;
    for (let i = 0; i < this.vt.length; i++) {
      const c = this.cells[i], fk = this.fk[i], fj = this.fj[i];
      const w00 = (1 - fk) * (1 - fj), w01 = (1 - fk) * fj, w10 = fk * (1 - fj), w11 = fk * fj;
      const qa = qN[c], qb = qN[c + 1], qc = qN[c + J], qd = qN[c + J + 1];
      const sg = (q) => (q.x * qa.x + q.y * qa.y + q.z * qa.z + q.w * qa.w < 0 ? -1 : 1);
      const sb = sg(qb) * w01, sc = sg(qc) * w10, sd = sg(qd) * w11;
      qv.set(qa.x * w00 + qb.x * sb + qc.x * sc + qd.x * sd, qa.y * w00 + qb.y * sb + qc.y * sc + qd.y * sd,
        qa.z * w00 + qb.z * sb + qc.z * sc + qd.z * sd, qa.w * w00 + qb.w * sb + qc.w * sc + qd.w * sd).normalize();
      if (chord) {
        const C0f = this.C0f || (this.C0f = this.strands.flatMap((st) => st.C0));
        this.interp(C0f, c, fk, fj, p);
        p.set(R0[3 * i] - p.x, R0[3 * i + 1] - p.y, R0[3 * i + 2] - p.z).applyQuaternion(qv).add(this.interp(G, c, fk, fj, n));
      } else p.set(R0[3 * i] - gh.x, R0[3 * i + 1] - gh.y, R0[3 * i + 2] - gh.z).applyQuaternion(qv).add(gh);
      const g = th[c] * w00 + th[c + 1] * w01 + th[c + J] * w10 + th[c + J + 1] * w11;
      if (Math.abs(g - 1) > 1e-4) {
        const deep = dp[c] * w00 + dp[c + 1] * w01 + dp[c + J] * w10 + dp[c + J + 1] * w11;
        const h = Math.min(SHEET_DEPTH, Math.max(0, L[3 * i + 2] - deep));
        this.interp(this.N0r, c, fk, fj, n).normalize().applyQuaternion(qv);
        p.addScaledVector(n, h * (g - 1));
      }
      pos[3 * i] = p.x; pos[3 * i + 1] = p.y; pos[3 * i + 2] = p.z;
    }
    this.restOnBones(rig, ctx.scapM, ctx);
    this.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }

  // The bones these muscles slide over (the acromion and the rest of the scapula, the end of the
  // clavicle, the head and tubercles of the humerus): each point keeps the clearance it had from
  // them at rest (up to 1.5 mm), and the push spreads over the points around, so the muscle eases
  // over a bone in one smooth swell instead of letting it poke through.
  restOnBones(rig, scapM, ctx) {
    const nV = this.vt.length, pos = this.position.array, trunk = this.def.arm_frame === 'trunk';
    this.ctxM = ctx;
    if (!this.bodies) {
      const I = new THREE.Matrix4();
      const scapS = boneSurface(rig, 'scap', rig.scapula, 'Scapula', new THREE.Matrix4().copy(scapM).invert());
      // a muscle that moves with the girdle (the serratus anterior) has only the scapula to keep
      // out of, and it is worked out in the body's frame
      this.bodies = this.def.moves_with === 'girdle' ? [{ S: scapS, M: () => this.ctxM.scapM, still: () => false }] : [
        { S: scapS, M: () => (trunk ? this.ctxM.scapM : I), still: (w) => w < 0.005 },
        { S: boneSurface(rig, 'clav', rig.clavicle, 'Clavicle', new THREE.Matrix4().copy(rig.clavicleMatrix()).invert()), M: () => (trunk ? this.ctxM.clavM : I), still: (w) => w < 0.005 && !trunk },
        { S: boneSurface(rig, 'hum', rig.humerus, 'Humerus', new THREE.Matrix4().copy(scapM).multiply(rig.H1).invert()), M: () => (trunk ? this.armHm : rig.H1), still: (w) => w > 0.995 },
      ];
      const x = new THREE.Vector3(), R0 = this.rest;
      for (const b of this.bodies) {
        b.c0 = new Float32Array(nV);
        b.n0 = new Float32Array(3 * nV);
        for (let i = 0; i < nV; i++) {
          x.set(R0[3 * i], R0[3 * i + 1], R0[3 * i + 2]);
          let j = b.S.nearest(x);
          if (j < 0) { b.c0[i] = 1; continue; }
          // the side of the bone the point is on (it is outside the bone at rest)
          const m = b.S.nrm[j], side = x.clone().sub(b.S.pts[j]).dot(m) < 0 ? [-m.x, -m.y, -m.z] : [m.x, m.y, m.z];
          const j2 = b.S.nearest(x, side);
          // (a point set into the bone, at an attachment, keeps to the side its nearest point faces)
          if (j2 < 0) { side[0] = m.x; side[1] = m.y; side[2] = m.z; } else j = j2;
          b.n0[3 * i] = side[0]; b.n0[3 * i + 1] = side[1]; b.n0[3 * i + 2] = side[2];
          b.c0[i] = x.sub(b.S.pts[j]).dot(b.S.nrm[j]);
        }
      }
      // neighbours of each point, for spreading the push
      const idx = this.geometry.index.array, nb = Array.from({ length: nV }, () => new Set());
      for (let t = 0; t < idx.length; t += 3) for (let a = 0; a < 3; a++) { nb[idx[t + a]].add(idx[t + (a + 1) % 3]); nb[idx[t + (a + 1) % 3]].add(idx[t + a]); }
      this.nbr = nb.map((s) => Int32Array.from(s));
      this.push = new Float32Array(3 * nV);
    }
    const D = this.push;
    D.fill(0);
    const x = new THREE.Vector3(), n = new THREE.Vector3(), inv = new THREE.Matrix4(), side = [0, 0, 0];
    let any = false;
    for (const b of this.bodies) {
      const M = b.M();
      inv.copy(M).invert();
      for (let i = 0; i < nV; i++) {
        // points that stay with a bone (the origin on the girdle, the insertion on the humerus)
        // can't run into it
        if (b.still(this.armWv ? this.armWv[i] : 0)) continue;
        x.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]).applyMatrix4(inv);
        side[0] = b.n0[3 * i]; side[1] = b.n0[3 * i + 1]; side[2] = b.n0[3 * i + 2];
        const j = b.S.nearest(x, side);
        if (j < 0) continue;
        const d = x.sub(b.S.pts[j]).dot(b.S.nrm[j]), want = Math.min(b.c0[i], 0.0015);
        if (d >= want || d < want - 0.025) continue;
        n.copy(b.S.nrm[j]).transformDirection(M).multiplyScalar(want - d);
        D[3 * i] += n.x; D[3 * i + 1] += n.y; D[3 * i + 2] += n.z;
        any = true;
      }
    }
    if (!any) return;
    for (let it = 0; it < 4; it++) {
      const E = D.slice();
      for (let i = 0; i < nV; i++) {
        const l = this.nbr[i];
        if (!l.length) continue;
        let sx = 0, sy = 0, sz = 0;
        for (const j of l) { sx += E[3 * j]; sy += E[3 * j + 1]; sz += E[3 * j + 2]; }
        sx /= l.length; sy /= l.length; sz /= l.length;
        if (sx * sx + sy * sy + sz * sz > E[3 * i] ** 2 + E[3 * i + 1] ** 2 + E[3 * i + 2] ** 2) {
          D[3 * i] = 0.5 * (E[3 * i] + sx); D[3 * i + 1] = 0.5 * (E[3 * i + 1] + sy); D[3 * i + 2] = 0.5 * (E[3 * i + 2] + sz);
        }
      }
    }
    for (let i = 0; i < 3 * nV; i++) pos[i] += D[i];
  }

  update(M, ctx, isRest) {
    if (this.def.moves_with === 'arm' && !isRest) { this.updateArm(ctx); return; }
    if (this.slide && !isRest) {
      const qS = new THREE.Quaternion(), qC = new THREE.Quaternion(), v = new THREE.Vector3();
      (M.scapula || M).decompose(v, qS, v.clone()); (M.clavicle || M).decompose(v, qC, v.clone());
      this.girdleFrames = { qS, qC };
    }
    for (let k = 0; k < this.K; k++) this.buildStrand(k, M, ctx, isRest);
    if (this.def.moves_with === 'humerus' && !isRest && this.G0) this.evenOut(ctx);
    this.gridFrames(isRest);
    let num = 0, den = 0;
    for (const st of this.strands) { num += (st.b - st.a) * st.ratio; den += st.b - st.a; }
    this.shortening = 1 - num / den;
    if (isRest) { this.bind(); return; }
    const pos = this.position.array, L = this.local, J = this.J;
    const P = new THREE.Vector3(), T = new THREE.Vector3(), W = new THREE.Vector3(), N = new THREE.Vector3();
    const th = this.thick, dp = this.deepNode;
    const Q = new THREE.Vector3();
    for (let i = 0; i < this.vt.length; i++) {
      const c = this.cells[i], fk = this.fk[i], fj = this.fj[i];
      this.frameAt(c, fk, fj, P, T, W, N);
      const w00 = (1 - fk) * (1 - fj), w01 = (1 - fk) * fj, w10 = fk * (1 - fj), w11 = fk * fj;
      const g = th[c] * w00 + th[c + 1] * w01 + th[c + J] * w10 + th[c + J + 1] * w11;
      const deep = dp[c] * w00 + dp[c + 1] * w01 + dp[c + J] * w10 + dp[c + J + 1] * w11;
      const n = deep + (L[3 * i + 2] - deep) * g;
      if (this.slide) {
        // the sheet thickens over its own depth only (a vertex lying off the grid's plane moves no further)
        const h = Math.min(SHEET_DEPTH, Math.max(0, L[3 * i + 2] - deep));
        const n = L[3 * i + 2] + h * (g - 1);
        // what lies further off the grid than the sheet is thick (where it folds over an edge) is
        // carried along with the grid without turning, so it cannot fan out
        const sl = this.slide, N0 = this.interp(this.N0, c, fk, fj, Q).normalize();
        const nt = Math.min(SHEET_DEPTH, Math.max(-SHEET_DEPTH, n)), nf = n - nt;
        pos[3 * i] = P.x + sl[3 * i] + N.x * nt + N0.x * nf;
        pos[3 * i + 1] = P.y + sl[3 * i + 1] + N.y * nt + N0.y * nf;
        pos[3 * i + 2] = P.z + sl[3 * i + 2] + N.z * nt + N0.z * nf;
        continue;
      }
      pos[3 * i] = P.x + T.x * L[3 * i] + W.x * L[3 * i + 1] + N.x * n;
      pos[3 * i + 1] = P.y + T.y * L[3 * i] + W.y * L[3 * i + 1] + N.y * n;
      pos[3 * i + 2] = P.z + T.z * L[3 * i] + W.z * L[3 * i + 1] + N.z * n;
    }
    // The scapula glides under the latissimus: its deep surface rests on the bone (softly, over a
    // few millimetres) instead of letting the inferior angle poke through.
    if (this.def.moves_with === 'humerus') this.restOnScapula(ctx);
    if (this.def.scapula_contact) this.restOnBones(ctx.rig, ctx.scapM, ctx);
    this.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }

  // The scapula's own surface, at rest, as points with outward normals in a grid of 1 cm cells.
  static scapulaSurface(rig, scapM) {
    if (rig.scapSurface) return rig.scapSurface;
    const pts = [], nrm = [];
    rig.scapula.updateWorldMatrix(true, true);
    const toRest = new THREE.Matrix4().copy(scapM).invert();  // wherever the scapula is now, back to rest
    // the scapula's own mesh only: the arm's bones hang from it in the scene graph
    [rig.scapula, ...rig.scapula.children.filter((c) => c.isMesh && !c.children.length && c.name.startsWith('Scapula'))].forEach((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.computeVertexNormals();
      const W = new THREE.Matrix4().multiplyMatrices(toRest, o.matrixWorld);
      const P = g.attributes.position, N = g.attributes.normal, nm = new THREE.Matrix3().getNormalMatrix(W);
      const step = Math.max(1, Math.floor(P.count / 20000));
      for (let i = 0; i < P.count; i += step) {
        pts.push(new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(W));
        nrm.push(new THREE.Vector3().fromBufferAttribute(N, i).applyMatrix3(nm).normalize());
      }
    });
    const cell = 0.01, grid = new Map();
    const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    pts.forEach((p, i) => { const k = key(p.x, p.y, p.z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    const nearest = (x) => {
      const cx = Math.floor(x.x / cell), cy = Math.floor(x.y / cell), cz = Math.floor(x.z / cell);
      let best = Infinity, bi = -1;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        const l = grid.get(`${cx + a},${cy + b},${cz + c}`);
        if (!l) continue;
        for (const i of l) { const d = pts[i].distanceToSquared(x); if (d < best) { best = d; bi = i; } }
      }
      return bi;
    };
    return (rig.scapSurface = { pts, nrm, nearest });
  }

  // The back of the scapula as a height field over its own plane (rest frame): for each 4 mm
  // cell, how far back the bone reaches, draped smoothly past its edges.
  static scapulaHeight(rig, scapM) {
    if (rig.scapHeight) return rig.scapHeight;
    const S = SheetPart.scapulaSurface(rig, scapM);
    const n = rig.scapN.clone(), e1 = new THREE.Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize(), e2 = new THREE.Vector3().crossVectors(n, e1);
    const o = S.pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / S.pts.length);
    const cell = 0.004, pad = 0.03, q = new THREE.Vector3();
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of S.pts) { q.subVectors(p, o); const u = q.dot(e1), v = q.dot(e2); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    u0 -= pad; v0 -= pad; u1 += pad; v1 += pad;
    const nu = Math.ceil((u1 - u0) / cell) + 1, nv = Math.ceil((v1 - v0) / cell) + 1;
    let h = new Float32Array(nu * nv).fill(-Infinity);
    for (const p of S.pts) {
      q.subVectors(p, o);
      const iu = Math.round((q.dot(e1) - u0) / cell), iv = Math.round((q.dot(e2) - v0) / cell);
      h[iu * nv + iv] = Math.max(h[iu * nv + iv], q.dot(n));
    }
    // drape past the edges (falling 1 mm per mm), then smooth so the sheet bends gently over them
    for (let it = 0; it < Math.ceil(pad / cell); it++) {
      const g = h.slice();
      for (let iu = 1; iu < nu - 1; iu++) for (let iv = 1; iv < nv - 1; iv++) {
        let m = g[iu * nv + iv];
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) m = Math.max(m, g[(iu + a) * nv + iv + b] - cell);
        h[iu * nv + iv] = m;
      }
    }
    for (let it = 0; it < 2; it++) {
      const g = h.slice();
      for (let iu = 1; iu < nu - 1; iu++) for (let iv = 1; iv < nv - 1; iv++) {
        let sum = 0, cnt = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const x = g[(iu + a) * nv + iv + b]; if (x > -1) { sum += x; cnt++; } }
        if (cnt === 9) h[iu * nv + iv] = Math.max(g[iu * nv + iv], sum / cnt);
      }
    }
    const at = (x) => {   // x in the rest frame: [u, v, w, height of the bone there]
      q.subVectors(x, o);
      const u = q.dot(e1), v = q.dot(e2), w = q.dot(n);
      const fu = (u - u0) / cell, fv = (v - v0) / cell;
      const iu = Math.floor(fu), iv = Math.floor(fv);
      if (iu < 0 || iv < 0 || iu >= nu - 1 || iv >= nv - 1) return [w, -Infinity];
      const a = fu - iu, b = fv - iv;
      const H = h[iu * nv + iv] * (1 - a) * (1 - b) + h[(iu + 1) * nv + iv] * a * (1 - b) + h[iu * nv + iv + 1] * (1 - a) * b + h[(iu + 1) * nv + iv + 1] * a * b;
      return [w, H];
    };
    return (rig.scapHeight = { n, at });
  }

  // The scapula glides under the muscle: each point keeps the clearance it had behind the bone at
  // rest (up to a few millimetres), easing over it softly instead of letting the inferior angle
  // poke through. Points that lie in front of the scapula at rest are left alone.
  restOnScapula(ctx) {
    // Worked out on the fibre grid's deep surface and spread over the grid, so the whole thickness
    // of the sheet lifts together and smoothly.
    const K = this.K, J = this.J, G = this.G, Nn = this.N, dp = this.deepNode;
    const SH = SheetPart.scapulaHeight(ctx.rig, ctx.scapM);
    const x = new THREE.Vector3();
    const deepAt = (i) => x.copy(G[i]).addScaledVector(Nn[i], dp[i] * this.thick[i]);
    if (!this.scapC0) {
      this.scapC0 = new Float32Array(K * J);
      const G0 = this.G0;
      for (let i = 0; i < K * J; i++) {
        const [w, H] = SH.at(x.copy(G0[i]).addScaledVector(this.N0r[i], dp[i]));
        this.scapC0[i] = H > -1 ? w - H : 1;   // clear of the scapula at rest (beside it, or behind it)
      }
    }
    const inv = new THREE.Matrix4().copy(ctx.scapM).invert();
    const nW = SH.n.clone().transformDirection(ctx.scapM);
    const soft = 0.004, C0 = this.scapC0, pos = this.position.array;
    const lift = this.scapLift || (this.scapLift = new Float32Array(K * J));
    lift.fill(0);
    let any = false;
    for (let i = 0; i < K * J; i++) {
      const c0 = C0[i];
      if (c0 < -0.004) continue;               // lies in front of the scapula at rest
      const [w, H] = SH.at(deepAt(i).applyMatrix4(inv));
      if (!(H > -1)) continue;
      const d = w - H;
      const want = Math.min(c0, 0.002 + soft) - soft;   // the soft zone ends where it was at rest
      if (d >= want + soft || d < want - 0.03) continue;
      const e = d - want;
      lift[i] = (e < -soft ? want : want + (e + soft) * (e + soft) / (4 * soft)) - d;
      any = true;
    }
    if (any) {
    for (let it = 0; it < 3; it++) {
      const l = lift.slice();
      for (let k = 0; k < K; k++) for (let j = 0; j < J; j++) {
        let m = l[k * J + j];
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const kk = k + a, jj = j + b;
          if (kk >= 0 && kk < K && jj >= 0 && jj < J) m = Math.max(m, 0.6 * l[kk * J + jj]);
        }
        lift[k * J + j] = m;
      }
    }
    for (let i = 0; i < this.vt.length; i++) {
      const c = this.cells[i], fk = this.fk[i], fj = this.fj[i];
      const k = lift[c] * (1 - fk) * (1 - fj) + lift[c + 1] * (1 - fk) * fj + lift[c + J] * fk * (1 - fj) + lift[c + J + 1] * fk * fj;
      if (k <= 0) continue;
      pos[3 * i] += nW.x * k; pos[3 * i + 1] += nW.y * k; pos[3 * i + 2] += nW.z * k;
    }
    }
    // then any point still short of the bone (between grid nodes) eases out the rest of the way
    const R0 = this.rest, nV = this.vt.length;
    if (!this.scapV0) {
      this.scapV0 = new Float32Array(nV);
      for (let i = 0; i < nV; i++) {
        const [w, H] = SH.at(x.set(R0[3 * i], R0[3 * i + 1], R0[3 * i + 2]));
        this.scapV0[i] = H > -1 ? w - H : 1;
      }
    }
    // Each point's shortfall is gathered on a fine grid over the fibre coordinates, spread and
    // smoothed there, and the whole thickness of the sheet is lifted by it: the deep and outer
    // faces move together, and neighbouring points by nearly the same amount, so the sheet eases
    // over the bone in one smooth swell instead of crumpling point by point.
    const FK = 4 * (K - 1) + 1, FJ = 2 * (J - 1) + 1;
    const fine = this.scapFine || (this.scapFine = new Float32Array(FK * FJ));
    fine.fill(0);
    let short = false;
    for (let i = 0; i < nV; i++) {
      const c0 = this.scapV0[i];
      if (c0 < -0.004) continue;
      const [w, H] = SH.at(x.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]).applyMatrix4(inv));
      if (!(H > -1)) continue;
      const d = w - H, want = Math.min(c0, 0.001 + soft) - soft;
      if (d >= want + soft || d < want - 0.03) continue;
      const e = d - want;
      const k = (e < -soft ? want : want + (e + soft) * (e + soft) / (4 * soft)) - d;
      const fk = this.vu[i] * (FK - 1), fj = this.vt[i] * (FJ - 1);
      const k0 = Math.min(FK - 2, Math.max(0, Math.floor(fk))), j0 = Math.min(FJ - 2, Math.max(0, Math.floor(fj)));
      for (const n of [k0 * FJ + j0, k0 * FJ + j0 + 1, (k0 + 1) * FJ + j0, (k0 + 1) * FJ + j0 + 1]) fine[n] = Math.max(fine[n], k);
      short = true;
    }
    if (!short) return;
    const f0 = fine.slice();
    for (let it = 0; it < 4; it++) {
      const l = fine.slice();
      for (let k = 0; k < FK; k++) for (let j = 0; j < FJ; j++) {
        let sum = 2 * l[k * FJ + j], cnt = 2;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const kk = k + a, jj = j + b;
          if (kk >= 0 && kk < FK && jj >= 0 && jj < FJ) { sum += l[kk * FJ + jj]; cnt++; }
        }
        fine[k * FJ + j] = Math.max(f0[k * FJ + j], sum / cnt);
      }
    }
    for (let i = 0; i < nV; i++) {
      const fk = Math.min(FK - 1, Math.max(0, this.vu[i] * (FK - 1))), fj = Math.min(FJ - 1, Math.max(0, this.vt[i] * (FJ - 1)));
      const k0 = Math.min(FK - 2, Math.floor(fk)), j0 = Math.min(FJ - 2, Math.floor(fj)), a = fk - k0, b = fj - j0;
      const k = fine[k0 * FJ + j0] * (1 - a) * (1 - b) + fine[k0 * FJ + j0 + 1] * (1 - a) * b + fine[(k0 + 1) * FJ + j0] * a * (1 - b) + fine[(k0 + 1) * FJ + j0 + 1] * a * b;
      if (k <= 0) continue;
      pos[3 * i] += nW.x * k; pos[3 * i + 1] += nW.y * k; pos[3 * i + 2] += nW.z * k;
    }
  }

  // Work of each strand for an action's { region: weight }, blended across neighbouring strands
  // so that the working fibres fade smoothly into the resting ones.
  workFor(weights) {
    const K = this.K, w = new Float32Array(K);
    if (!this.region || !weights) return w.fill(1);
    const names = this.def.region_names;
    for (let k = 0; k < K; k++) names.forEach((n, r) => { w[k] += this.region[k][r] * (weights[n] || 0); });
    for (let it = 0; it < 2; it++) {
      const c = w.slice();
      for (let k = 0; k < K; k++) w[k] = 0.25 * c[Math.max(0, k - 1)] + 0.5 * c[k] + 0.25 * c[Math.min(K - 1, k + 1)];
    }
    return w;
  }

  setWork(w) {
    let changed = false;
    for (let k = 0; k < this.K; k++) if (Math.abs(this.work[k] - w[k]) > 1e-4) { this.work[k] = w[k]; changed = true; }
    return changed;
  }

  // Mean shortening of the fleshy part of the fibres, weighted by how hard each works.
  shorteningWith(w) {
    let num = 0, den = 0;
    this.strands.forEach((st, k) => { const l = (st.b - st.a) * w[k]; num += l * (st.ratio ?? 1); den += l; });
    return den > 0 ? 1 - num / den : 0;
  }

  setActivation(a) {
    if (!this.region) { MusclePart.prototype.setActivation.call(this, a); return; }
    // each vertex glows as much as the fibres it lies on work
    const col = this.colors.array, td = this.tendon, vu = this.vu, K = this.K, wk = this.work;
    const B0 = COLORS.belly, B1 = COLORS.bellyActive, T0 = COLORS.tendon, T1 = COLORS.tendonActive;
    for (let i = 0; i < td.length; i++) {
      const kf = Math.min(K - 1, Math.max(0, vu[i] * (K - 1))), k0 = Math.min(K - 2, Math.floor(kf));
      const g = a * (0.1 + 0.9 * (wk[k0] + (wk[k0 + 1] - wk[k0]) * (kf - k0)));
      const k = td[i];
      const br = B0.r + (B1.r - B0.r) * g, bg = B0.g + (B1.g - B0.g) * g, bb = B0.b + (B1.b - B0.b) * g;
      const tr = T0.r + (T1.r - T0.r) * g, tg = T0.g + (T1.g - T0.g) * g, tb = T0.b + (T1.b - T0.b) * g;
      col[3 * i] = br + (tr - br) * k;
      col[3 * i + 1] = bg + (tg - bg) * k;
      col[3 * i + 2] = bb + (tb - bb) * k;
    }
    this.colors.needsUpdate = true;
  }
}

// A flat muscle on one side of the body. Same interface as MuscleSide.
class SheetSide {
  constructor(def, buf, rig, group, material, label, muscle, thorax) {
    this.rig = rig;
    this.label = label;
    this.muscle = muscle;
    this.thorax = thorax;
    this.attachments = [];
    this.group = new THREE.Group();
    group.add(this.group);
    this.parts = def.parts.map((p) => new SheetPart(p, buf, def.parts.length === 1 ? label : `${label} (${p.label.toLowerCase()})`, muscle));
    this.byId = Object.fromEntries(this.parts.map((p) => [p.def.id, p]));
    this.meshes = this.parts.map((p) => {
      const mesh = new THREE.Mesh(p.geometry, material);
      mesh.name = p.label;
      mesh.userData = { kind: 'muscle', label: p.label };
      this.group.add(mesh);
      return mesh;
    });
    this.primary = this.parts[0];
    this.activation = -1;
    this.update(true);
  }

  update(isRest = false) {
    const rig = this.rig;
    const scapM = rig.girdleMatrix();
    const clavM = rig.clavicleMatrix();
    const ctx = { rig, scapM, clavM, thorax: this.thorax };
    const M = { humerus: scapM.clone().multiply(rig.H1), arm: rig.H1, scapula: scapM, clavicle: clavM, girdle: { scapula: scapM, clavicle: clavM } };
    // muscles from the shoulder girdle to the arm ride on the scapula, like the arm muscles: they
    // are worked out in its rest frame, with only the shoulder joint's turn
    if (this.parts.every((p) => p.def.moves_with === 'arm' && p.def.arm_frame !== 'trunk')) {
      this.group.matrixAutoUpdate = false;
      this.group.matrix.copy(isRest ? new THREE.Matrix4() : scapM);
      this.group.matrixWorldNeedsUpdate = true;
    }
    for (const p of this.parts) p.update(M[p.def.moves_with], ctx, isRest);
    if (guides.visible) this.refreshGuides();
  }

  // every fibre strand of every part
  refreshGuides() {
    const lines = [];
    for (const p of this.parts) {
      for (let k = 0; k < p.K; k++) lines.push(p.G.slice(k * p.J, (k + 1) * p.J));
    }
    drawGuides(this, lines);
  }

  sync() {
    const p = this.rig.pose;
    // the trapezius and the deep scapular muscles move only with the shoulder girdle; the
    // latissimus also with the arm
    const key = this.parts.every((q) => q.def.moves_with === 'girdle') ? `${p.elev}|${p.retr}|${p.upRot}`
      : `${p.shoulder}|${p.abd}|${p.hAbd}|${p.rot}|${p.elev}|${p.retr}|${p.upRot}`;
    if (key !== this.lastKey) { this.update(); this.lastKey = key; }
  }

  // Mean shortening of the fleshy fibres that do the action (all fibres by default).
  shorteningFor(action) {
    if (this.parts.some((p) => p.region)) {
      return this.parts.reduce((a, p) => a + p.shorteningWith(p.workFor(action?.work)), 0) / this.parts.length;
    }
    const parts = action?.parts ? this.parts.filter((p) => action.parts.includes(p.def.id)) : this.parts;
    return parts.reduce((a, p) => a + (p.shortening || 0), 0) / Math.max(1, parts.length);
  }
  get shortening() { return this.shorteningFor(null); }

  setActivation(a, action) {
    const key = `${a.toFixed(2)}|${action?.id || ''}`;
    if (key === this.activationKey) return;
    this.activationKey = key;
    for (const p of this.parts) {
      if (p.region) {
        // only the fibres that do the action thicken: reshape when that changes
        if (p.setWork(p.workFor(action?.work))) this.lastKey = null;
        p.setActivation(a);
      } else {
        // parts that do not do the action stay nearly at rest colour
        p.setActivation(!action?.parts || action.parts.includes(p.def.id) ? a : 0.15 * a);
      }
    }
  }
}

// ------------------------------------------------------------------ public API
export async function loadMuscles({ url, scene, bones, skeletonRoot }) {
  const [meta, buf] = await Promise.all([
    // 'no-cache' revalidates with the server, so the data always matches this code after a release
    fetch(`${url}.json`, { cache: 'no-cache' }).then((r) => r.json()),
    fetch(`${url}.bin`, { cache: 'no-cache' }).then((r) => r.arrayBuffer()),
  ]);
  const group = new THREE.Group();
  group.name = 'Muscles';
  scene.add(group);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.0 });
  const attachMat = {
    origin: new THREE.MeshStandardMaterial({ color: 0xd8414b, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 }),
    insertion: new THREE.MeshStandardMaterial({ color: 0x3f8fd6, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 }),
  };

  const rigs = {};
  const muscles = [];
  for (const def of meta.muscles) {
    const sides = {};
    for (const [key, side] of [['r', 'right'], ['l', 'left']]) {
      const sd = def.sides[key];
      if (!sd) continue;
      rigs[side] = rigs[side] || new ArmRig(side, sd.axes, bones, skeletonRoot, meta.girdle[key]);
      const label = `${side === 'right' ? 'Right' : 'Left'} ${def.label.toLowerCase()}`;
      const ms = def.kind === 'sheet'
        ? new SheetSide(sd, buf, rigs[side], group, material, label, def, meta.thorax_hull)
        : new MuscleSide(sd, key, buf, rigs[side], group, material, label, def);
      // origin and insertion footprints ride on their bones
      ms.attachments = sd.attachments.map((a) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(readArray(buf, a.positions), 3));
        g.setIndex(new THREE.BufferAttribute(readArray(buf, a.indices), 1));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, attachMat[a.kind]);
        mesh.name = `${label} ${a.kind}`;
        mesh.raycast = () => {};
        const bone = bones.get(a.bone);
        bone.updateWorldMatrix(true, false);
        mesh.applyMatrix4(bone.matrixWorld.clone().invert());
        bone.add(mesh);
        return mesh;
      });
      sides[side] = ms;
    }
    muscles.push({ id: def.id, label: def.label, kind: def.kind || 'line', region: def.region, group: def.group, outward: def.outward, sides, actions: MUSCLE_ACTIONS[def.id] || [] });
  }
  skeletonRoot.updateMatrixWorld(true);
  // Show or hide the fibre guide lines of every muscle.
  const setGuides = (on) => {
    guides.visible = on;
    for (const m of muscles) for (const s of Object.values(m.sides)) {
      if (on) s.refreshGuides();
      else if (s.guideLines) s.guideLines.visible = false;
    }
  };
  return { muscles, rigs, group, meta, setGuides };
}

// Plays actions. One player drives both arms; each side has its own timeline.
export class ActionPlayer {
  constructor(lib, onChange) {
    this.lib = lib;
    this.onChange = onChange;
    this.speed = 1;
    this.state = {}; // side -> { muscle, action, phase, t, from, to, progress }
    for (const side of Object.keys(lib.rigs)) this.state[side] = { phase: 'idle', progress: 0, glow: 0 };
  }

  sidesOf(which) { return which === 'both' ? ['right', 'left'] : [which]; }

  // Move to an action's start pose (animated).
  prepare(muscle, action, which, duration = 600) {
    for (const side of this.sidesOf(which)) {
      const rig = this.lib.rigs[side];
      this.state[side] = { muscle, action, phase: 'setup', t: 0, dur: duration, from: { ...rig.pose }, to: fullPose(action.start), progress: 0, glow: 0 };
    }
  }

  play(muscle, action, which) {
    for (const side of this.sidesOf(which)) {
      const rig = this.lib.rigs[side];
      const st = this.state[side];
      const start = fullPose(action.start);
      const atStart = POSE_KEYS.every((k) => Math.abs(rig.pose[k] - start[k]) < 0.5);
      this.state[side] = { muscle, action, phase: atStart ? 'concentric' : 'setup', t: 0, dur: atStart ? 0 : 500,
        from: { ...rig.pose }, to: fullPose(action.start), progress: 0, glow: st.glow || 0, autoplay: true };
    }
  }

  scrub(muscle, action, which, progress) {
    for (const side of this.sidesOf(which)) {
      this.state[side] = { muscle, action, phase: 'manual', progress, glow: progress > 0.001 ? 0.35 + 0.65 * progress : 0 };
      this.lib.rigs[side].apply(lerpPose(action.start, action.end, easeInOut(progress)));
    }
  }

  get busy() { return Object.values(this.state).some((s) => ['setup', 'concentric', 'hold', 'return'].includes(s.phase)); }

  step(dt) {
    let changed = false;
    const CON = 1500 / this.speed, HOLD = 600 / this.speed, RET = 1300 / this.speed;
    for (const [side, st] of Object.entries(this.state)) {
      const rig = this.lib.rigs[side];
      if (st.phase === 'idle' || st.phase === 'manual') continue;
      st.t += dt;
      if (st.phase === 'setup') {
        const k = st.dur ? Math.min(1, st.t / st.dur) : 1;
        rig.apply(lerpPose(st.from, st.to, easeInOut(k)));
        st.glow = Math.max(0, st.glow - dt / 300);
        if (k >= 1) { st.phase = st.autoplay ? 'concentric' : 'idle'; st.t = 0; }
      } else if (st.phase === 'concentric') {
        const k = Math.min(1, st.t / CON);
        st.progress = easeInOut(k);
        st.glow = Math.min(1, st.glow + dt / 200);
        rig.apply(lerpPose(st.action.start, st.action.end, st.progress));
        if (k >= 1) { st.phase = 'hold'; st.t = 0; }
      } else if (st.phase === 'hold') {
        if (st.t >= HOLD) { st.phase = 'return'; st.t = 0; }
      } else if (st.phase === 'return') {
        const k = Math.min(1, st.t / RET);
        st.progress = 1 - easeInOut(k);
        st.glow = Math.max(0, 1 - k * 1.6);
        rig.apply(lerpPose(st.action.start, st.action.end, st.progress));
        if (k >= 1) { st.phase = 'idle'; st.t = 0; st.glow = 0; }
      }
      changed = true;
    }
    if (changed && this.onChange) this.onChange();
    return changed;
  }

  glow(side, muscle) {
    const st = this.state[side];
    return st && (!muscle || st.muscle === muscle) ? st.glow || 0 : 0;
  }
  progress(side) { return this.state[side]?.progress || 0; }
}

export function lerpPose(a, b, t) {
  a = fullPose(a); b = fullPose(b);
  return Object.fromEntries(POSE_KEYS.map((k) => [k, a[k] + (b[k] - a[k]) * t]));
}
