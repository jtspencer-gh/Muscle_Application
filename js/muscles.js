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
};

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
  constructor(def, buf, side, label) {
    this.def = def;
    this.side = side;
    this.label = label;
    this.rest = readArray(buf, def.positions);
    const index = readArray(buf, def.indices);
    this.C0 = def.centreline.map((p) => new THREE.Vector3(...p));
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
  buildCurve(rig, end, pose, isRest) {
    const { S, P, nProx } = this;
    const tmp = new THREE.Vector3();
    // proximal tendon: turns about the shoulder centre by a growing share of the shoulder angle
    for (let j = 0; j < nProx; j++) {
      const w = smooth(0, this.sA, S[j]);
      this.restAt(S[j], P[j]).applyMatrix4(rig.shoulderPartial(w));
    }
    const PA = P[nProx - 1];
    const tA = this.restTangentAt(this.sA, new THREE.Vector3()).transformDirection(rig.shoulderPartial(1));
    const chord = tmp.subVectors(end.point, PA).length();
    const m0 = tA.clone().multiplyScalar(chord);
    const m1 = end.tangent.clone().multiplyScalar(chord);
    // dense samples of the free curve and its arc length
    let len = 0;
    for (let k = 0; k < DENSE; k++) {
      hermite(PA, m0, end.point, m1, k / (DENSE - 1), this.dense[k]);
      if (k) len += this.dense[k].distanceTo(this.dense[k - 1]);
      this.denseLen[k] = len;
    }
    if (isRest) this.hermiteRestLen = len;
    // lengths measured in rest units: the free curve stands for (L - sA) of muscle at rest
    const Lfree = (len * (this.L - this.sA)) / this.hermiteRestLen;
    const Lb0 = this.sB - this.sA, Td = this.L - this.sB;
    // Shortening is shared: most goes to the belly; the rest is taken up where the belly
    // slides along its distal aponeurosis, so less of the distal tendon shows.
    const delta = Lfree - (this.L - this.sA);
    let dT = delta < 0 ? Math.max(delta * APONEUROSIS_SHARE, -0.5 * Td) : 0;
    const Lb = Lb0 + delta - dT;
    const k1 = this.Mint > 0 ? (Lb - Lb0) / this.Mint : 0;
    const tScale = Td > 0 ? (Td + dT) / Td : 1;
    this.shortening = Lb0 > 0 ? 1 - Lb / Lb0 : 0;
    // free samples
    const Q = this.freeBase || (this.freeBase = Array.from({ length: this.n }, () => new THREE.Vector3()));
    for (let j = nProx - 1; j < this.n; j++) {
      const sigma = S[j] <= this.sB
        ? (S[j] - this.sA) + k1 * (this.Mcum[j] - this.Mcum[nProx - 1])
        : Lb + (S[j] - this.sB) * tScale;
      const arc = Math.min(len, Math.max(0, (sigma / Lfree) * len));
      let k = 1;
      while (k < DENSE - 1 && this.denseLen[k] < arc) k++;
      const t = (arc - this.denseLen[k - 1]) / Math.max(1e-9, this.denseLen[k] - this.denseLen[k - 1]);
      Q[j].lerpVectors(this.dense[k - 1], this.dense[k], t);
      this.g[j] = 1 + k1 * this.m[j];
    }
    for (let j = 0; j < nProx - 1; j++) { Q[j].copy(P[j]); this.g[j] = 1; }
    // frames on the base curve, then put the rest bowing back on in those frames
    const n0 = this.n0 || (this.n0 = new THREE.Vector3(0, 0, 1).cross(this.restTangentAt(0, new THREE.Vector3())).normalize());
    const fb = this.baseFrames || (this.baseFrames = makeFrames(this.n));
    rmf(Q, n0.clone().transformDirection(rig.shoulderPartial(0)), fb);
    if (isRest) {
      this.residual = [];
      for (let j = 0; j < this.n; j++) {
        const r = this.restAt(S[j], new THREE.Vector3()).sub(Q[j]);
        this.residual.push(new THREE.Vector3(r.dot(fb.T[j]), r.dot(fb.N[j]), r.dot(fb.B[j])));
      }
    }
    for (let j = nProx - 1; j < this.n; j++) {
      const r = this.residual[j];
      P[j].copy(Q[j]).addScaledVector(fb.T[j], r.x).addScaledVector(fb.N[j], r.y).addScaledVector(fb.B[j], r.z);
    }
    rmf(P, n0.clone().transformDirection(rig.shoulderPartial(0)), this.F);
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
    const su = Math.pow(area, 0.72), sv = Math.pow(area, 0.28);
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
    const fwd = new THREE.Vector3(0, 0, 1);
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
    if (host) {
      this.hosted = host.bindPoints(this.rest);
      const Lb = this.sB - this.sA;
      this.hostW = new Float32Array(nV);
      for (let i = 0; i < nV; i++) this.hostW[i] = smooth(this.sA - 0.02, this.sA + 0.3 * Lb, this.sv[i]);
    }
    // tendon / belly colour weight from the source cross-section radius
    this.tendon = new Float32Array(nV);
    for (let i = 0; i < nV; i++) this.tendon[i] = 1 - smooth(0.0052, 0.0085, this.profileAt(this.sv[i]));
    this.wrapW = new Float32Array(nV);
    if (this.def.id === 'long') {
      const Td = this.L - this.sB;
      for (let i = 0; i < nV; i++) this.wrapW[i] = smooth(this.L - 0.022, this.L - 0.004, this.sv[i]);
    }
    this.setActivation(0);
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
    const cap = rig.forearmCapsule;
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

    this.pose = { shoulder: 0, elbow: 0, pron: 0 };
    this.apply(this.pose);
  }

  apply(pose) {
    this.pose = { ...pose };
    this.humerus.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pose.shoulder * DEG);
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
  }

  shoulderPartial(w) {
    const key = Math.round(w * 1000);
    let m = this._sh && this._sh.get(key);
    if (!m) {
      m = rotAbout(this.gh, new THREE.Vector3(1, 0, 0), -this.pose.shoulder * DEG * w);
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
  constructor(def, sideKey, buf, rig, group, material, label) {
    this.rig = rig;
    this.label = label;
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false;
    group.add(this.group);
    this.parts = def.parts.map((p) => new MusclePart(p, buf, sideKey, `${label} (${p.label.toLowerCase()})`));
    this.byId = Object.fromEntries(this.parts.map((p) => [p.def.id, p]));
    this.meshes = this.parts.map((p) => {
      const mesh = new THREE.Mesh(p.geometry, material);
      mesh.name = p.label;
      mesh.userData = { kind: 'muscle', label: p.label };
      this.group.add(mesh);
      return mesh;
    });
    this.update(true);
    this.byId.long.bind(rig);
    this.parts.forEach((p) => { if (p !== this.byId.long) p.bind(rig, this.byId.long); });
    this.activation = 0;
  }

  update(isRest = false) {
    const rig = this.rig;
    const long = this.byId.long;
    const insertion = long.C0[long.C0.length - 1].clone().applyMatrix4(rig.HE);
    const restT = long.restTangentAt(long.L, new THREE.Vector3());
    const rotT = restT.clone().transformDirection(rig.HE);
    // The distal tendon is a cord: once the elbow bends it points from the insertion toward the belly.
    const PA = long.restAt(long.sA, new THREE.Vector3()).applyMatrix4(rig.H1);
    const chordDir = insertion.clone().sub(PA).normalize();
    const bend = isRest ? 0 : smooth(0, 60, rig.pose.elbow);
    const tangent = rotT.clone().lerp(chordDir, bend).normalize();
    long.buildCurve(rig, { point: insertion, tangent }, rig.pose, isRest);
    for (const p of this.parts) {
      if (p === long) continue;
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

  get shortening() { return this.byId.long.shortening || 0; }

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
      const ms = new MuscleSide(sd, key, buf, rigs[side], group, material, label);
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
    muscles.push({ id: def.id, label: def.label, region: def.region, group: def.group, sides, actions: MUSCLE_ACTIONS[def.id] || [] });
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
      this.state[side] = { muscle, action, phase: 'setup', t: 0, dur: duration, from: { ...rig.pose }, to: { ...action.start }, progress: 0, glow: 0 };
    }
  }

  play(muscle, action, which) {
    for (const side of this.sidesOf(which)) {
      const rig = this.lib.rigs[side];
      const st = this.state[side];
      const atStart = ['shoulder', 'elbow', 'pron'].every((k) => Math.abs(rig.pose[k] - action.start[k]) < 0.5);
      this.state[side] = { muscle, action, phase: atStart ? 'concentric' : 'setup', t: 0, dur: atStart ? 0 : 500,
        from: { ...rig.pose }, to: { ...action.start }, progress: 0, glow: st.glow || 0, autoplay: true };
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
  return { shoulder: a.shoulder + (b.shoulder - a.shoulder) * t, elbow: a.elbow + (b.elbow - a.elbow) * t, pron: a.pron + (b.pron - a.pron) * t };
}
