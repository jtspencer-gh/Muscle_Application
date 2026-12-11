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
    { id: 'shoulder_flexion', label: 'Shoulder flexion', start: { shoulder: 0, elbow: 0, pron: 0 }, end: { shoulder: 60, elbow: 0, pron: 0 } },
  ],
  // All three heads extend the elbow; the long head also crosses the shoulder.
  triceps_brachii: [
    { id: 'elbow_extension', label: 'Elbow extension', start: { shoulder: 0, elbow: 130, pron: 0 }, end: { shoulder: 0, elbow: 0, pron: 0 } },
    { id: 'shoulder_extension', label: 'Shoulder extension', start: { shoulder: 60, elbow: 0, pron: 0 }, end: { shoulder: -40, elbow: 0, pron: 0 } },
    { id: 'shoulder_adduction', label: 'Shoulder adduction', start: { abd: 60, elbow: 0, pron: 0 }, end: { abd: 0, elbow: 0, pron: 0 } },
  ],
};

export const POSE_KEYS = ['shoulder', 'abd', 'elbow', 'pron'];
const REST_POSE = { shoulder: 0, abd: 0, elbow: 0, pron: 0 };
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
    const area = 1 / g;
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
      for (let i = 0; i < nV; i++) this.hostW[i] = smooth(this.sA - 0.02, this.sA + 0.3 * Lb, this.sv[i]);
      host.addGuest(this);
    }
    // tendon / belly colour weight, per centreline point from the build
    this.tendon = new Float32Array(nV);
    const tw = this.def.tendon_weight;
    for (let i = 0; i < nV; i++) {
      const k = (this.sv[i] / this.L) * (tw.length - 1), i0 = Math.min(tw.length - 2, Math.floor(k));
      this.tendon[i] = tw[i0] + (tw[i0 + 1] - tw[i0]) * (k - i0);
    }
    this.wrapW = new Float32Array(nV);
    if (this.muscle.wrap && !this.def.joins) {
      const Td = this.L - this.sB;
      for (let i = 0; i < nV; i++) this.wrapW[i] = smooth(this.L - 0.022, this.L - 0.004, this.sv[i]);
    }
    this.setActivation(0);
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
    const wrap = rig.wrapAngle;
    const wp = rig.wrapPoint, wa = rig.wrapAxis;
    const cap = this.muscle.contact === 'forearm' ? rig.forearmCapsule : null;
    const cyl = this.muscle.contact === 'elbow' ? rig.elbowCylinder : null;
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
      // the belly cannot pass through the forearm: push it out of a capsule round the ulna
      if (cap && this.sv[i] < this.sB) {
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
      const w = this.wrapW[i];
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
  constructor(side, axes, bones, root) {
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
    // rest world matrix of the scapula (translation only) for any movement of the girdle
    this.scapRestInv = new THREE.Matrix4().makeTranslation(...this.scapula.getWorldPosition(new THREE.Vector3()).negate().toArray());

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
    // shoulder: abduction about the forward axis after flexion about the side-to-side axis
    this.shoulderQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.sgnA * pose.abd * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pose.shoulder * DEG));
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
}

// ------------------------------------------------------------------ a muscle on one side
class MuscleSide {
  constructor(def, sideKey, buf, rig, group, material, label, muscle) {
    this.rig = rig;
    this.label = label;
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false;
    group.add(this.group);
    this.parts = def.parts.map((p) => new MusclePart(p, buf, sideKey, `${label} (${p.label.toLowerCase()})`, muscle));
    this.byId = Object.fromEntries(this.parts.map((p) => [p.def.id, p]));
    this.meshes = this.parts.map((p) => {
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
    this.activation = 0;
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
    if (!isRest) this.parts.forEach((p) => p.deform(rig));
    this.group.matrix.copy(rig.girdleMatrix());
    this.group.matrixWorldNeedsUpdate = true;
  }

  get shortening() { return this.primary.shortening || 0; }

  setActivation(a) {
    if (Math.abs(a - this.activation) < 0.01) return;
    this.activation = a;
    this.parts.forEach((p) => p.setActivation(a));
  }
}

// ------------------------------------------------------------------ public API
export async function loadMuscles({ url, scene, bones, skeletonRoot }) {
  const [meta, buf] = await Promise.all([
    fetch(`${url}.json`).then((r) => r.json()),
    fetch(`${url}.bin`).then((r) => r.arrayBuffer()),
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
      rigs[side] = rigs[side] || new ArmRig(side, sd.axes, bones, skeletonRoot);
      const label = `${side === 'right' ? 'Right' : 'Left'} ${def.label.toLowerCase()}`;
      const ms = new MuscleSide(sd, key, buf, rigs[side], group, material, label, def);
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
    muscles.push({ id: def.id, label: def.label, region: def.region, group: def.group, outward: def.outward, sides, actions: MUSCLE_ACTIONS[def.id] || [] });
  }
  skeletonRoot.updateMatrixWorld(true);
  return { muscles, rigs, group, meta };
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
