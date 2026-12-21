import * as THREE from 'three';
import { relax } from './joint-rig.js?v=39';

// The shoulder girdle: the clavicle and the scapula, and how the muscles that cross it change shape.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
//
// The rig
// -------
// The skeleton already hangs the girdle as a chain: Manubrium ─ Clavicle ─ Scapula ─ Humerus ─ …
// The clavicle's pivot is the centre of the sternoclavicular joint's disc and the scapula's the
// centre of the acromioclavicular joint's capsule, so turning those two bones turns them about
// their joints; the arm hangs on the scapula and goes with it (the shoulder joint turns it on the
// scapula: shoulder-rig.js). tools/fit_girdle.py fits the rest (models/joint_axes.json, "girdle"):
//   * The clavicle turns at the sternoclavicular joint: elevation about the level line at right
//     angles to it, protraction about the vertical.
//   * The scapula turns at the acromioclavicular joint so that it glides on the chest wall, an
//     ellipsoid fitted to the ribs: the root of its spine and its inferior angle keep their rest
//     distance from the ellipsoid, and its upward rotation (the ISB's: the turn about the axis at
//     right angles to the blade, relative to the thorax) is the one asked for. Those three
//     conditions fix the scapula's turn, which is solved each frame (Newton's method).
//   * Upward rotation also lifts and draws back the clavicle by a fitted share (about 16 and 28
//     degrees at 60 degrees of upward rotation; Ludewig and others, 2009, give 10 to 15 and 15 to
//     20 for the arm raised overhead). Elevation brings the clavicle forward a little, so the
//     scapula isn't swung in onto the spine as the clavicle's end comes in on rising.
//
// The pose of one side's girdle:
//   elev   elevation, in cm: how far the acromioclavicular joint rises (negative is depression)
//   prot   protraction, in cm: how far the root of the scapula's spine moves round the chest wall
//          (negative is retraction, toward the spine)
//   urot   upward rotation of the scapula, in degrees (the glenoid turns up, the inferior angle out)
// All 0 at rest, the anatomical position.
//
// How a muscle that crosses the girdle changes shape (GirdleDeformer)
// -------------------------------------------------------------------
// These muscles pull from the trunk, the neck or the head onto the clavicle, the scapula or the
// humerus (or between those, like the deltoid across the acromioclavicular joint). Their fibres
// fan out, so each vertex has a fibre of its own: from the nearest part of the muscle's origin
// to the nearest part of its insertion, measured along the muscle's surface (the origin and the
// insertion are where the muscle lies on its bones, or on the midline for the muscles that arise
// from the spinous processes' ligaments). At rest every vertex is stored as a share of the way
// along the straight line between its fibre's two ends, and an offset across it. As the bones
// move, the fibre's ends go with their bones, the line is redrawn between them, and:
//   * Tendons and aponeuroses keep their length; the fleshy part takes up the whole change.
//   * The offset turns with the origin's bone near the origin, with the line in the middle, and
//     with the insertion's bone near the insertion, so the muscle rides on the bones it lies on.
//   * A working belly that shortens thickens to keep its volume (capped at a third), away from the
//     chest wall rather than into it; a resting one goes slack at its own thickness, or thins a
//     little when stretched.
//   * Muscles that lie on the chest wall keep at least their rest distance from it, so they slide
//     over the ribs instead of cutting through them as the scapula glides round.
// With the bones at rest and the muscle at rest, the shape is exactly the source mesh.

const DEG = Math.PI / 180;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// interpolate a table of [x, y] rows (x ascending), clamped at its ends
function interp(rows, x, xi = 0, yi = 1) {
  if (x <= rows[0][xi]) return rows[0][yi];
  for (let k = 1; k < rows.length; k++) {
    if (x <= rows[k][xi]) {
      const f = (x - rows[k - 1][xi]) / (rows[k][xi] - rows[k - 1][xi]);
      return rows[k - 1][yi] + f * (rows[k][yi] - rows[k - 1][yi]);
    }
  }
  return rows[rows.length - 1][yi];
}

// reflect a rotation through the midline (X -> -X): the left side's turn from the right's
export const mirrorQ = (q) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w);

// ------------------------------------------------------------------ the rig of one side
export class GirdleRig {
  constructor(side, g, bones) {
    this.side = side;
    const s = side === 'right' ? 'r' : 'l';
    this.clavicle = bones.get(`Clavicle.${s}`);
    this.scapula = bones.get(`Scapula.${s}`);
    this.top = this.clavicle;
    const V = (a) => new THREE.Vector3(...a);
    // the fit is of the right side; the left side's turns are its mirror image
    this.SC = V(g.sc_point); this.AC = V(g.ac_point);
    this.eAxis = V(g.elevation_axis).normalize();
    this.pAxis = V(g.protraction_axis).normalize();
    this.c = V(g.thorax.centre); this.r = V(g.thorax.radii);
    this.TS = V(g.root_of_spine); this.AI = V(g.inferior_angle);
    this.Xs = V(g.scapula_frame[0]).normalize();
    this.Ys = V(g.scapula_frame[1]).normalize();
    this.Zs = V(g.scapula_frame[2]).normalize();
    this.sgnU = g.upward_rotation_sign;
    this.tiltPerDeg = g.tilt_per_degree;
    this.cap = g.upright_above;
    this.urotTable = g.upward_rotation_clavicle;
    this.elevTable = g.elevation_rise_cm;      // [deg, cm]
    this.protTable = g.protraction_cm;         // [deg, cm]
    this.limits = g.limits_cm;
    this.fTS = this.thoraxDistance(this.TS);
    this.fAI = this.thoraxDistance(this.AI);
    this.E0x = Math.asin(-this.Zs.y) / DEG;
    this.E0z = Math.atan2(this.Xs.y, this.Ys.y) / DEG;
    this.w = new THREE.Vector3();
    this.restPose = Object.freeze({ elev: 0, prot: 0, urot: 0 });
    this.pose = { ...this.restPose };
    this.version = 0;
    this.qc = new THREE.Quaternion();
    this.qa = new THREE.Quaternion();
    this.extra = 0;
    this.qBase = new THREE.Quaternion();
    this.wBase = new THREE.Vector3();
  }

  // distance outside the fitted chest wall (right side's coordinates; the ellipsoid is symmetric).
  // Above the root of the spine the wall is taken as upright: the ellipsoid's cross-section there.
  thoraxDistance(p) {
    const dx = p.x - this.c.x, dy = Math.min(p.y, this.cap) - this.c.y, dz = p.z - this.c.z;
    const q = Math.sqrt((dx / this.r.x) ** 2 + (dy / this.r.y) ** 2 + (dz / this.r.z) ** 2);
    return ((q - 1) * Math.sqrt(dx * dx + dy * dy + dz * dz)) / Math.max(1e-9, q);
  }

  // the chest wall's outward normal nearest p (written into p)
  wallNormal(p) {
    const c = this.c, r = this.r;
    return p.set((p.x - c.x) / r.x ** 2, p.y > this.cap ? 0 : (p.y - c.y) / r.y ** 2, (p.z - c.z) / r.z ** 2).normalize();
  }

  // The clavicle's turn for a pose: elevation (degrees about eAxis) and protraction (about pAxis).
  clavicleAngles(p) {
    const a = interp(this.elevTable, p.elev, 1, 0) + interp(this.urotTable, p.urot, 0, 1);
    // elevation brings the clavicle forward a little with it (the table's third column)
    const b = interp(this.protTable, p.prot, 1, 0) + interp(this.urotTable, p.urot, 0, 2)
      + (p.elev > 0 ? interp(this.elevTable, p.elev, 1, 2) : 0);
    return [a, b];
  }

  // The scapula's turn at the acromioclavicular joint (a rotation vector) for a pose: its upward
  // rotation as asked (nearly exactly), its tilt as asked (backward with upward rotation), and
  // the root of its spine and its inferior angle on the chest wall, by weighted least squares
  // (degrees against millimetres, as tools/fit_girdle.py fits it), with Gauss-Newton steps from
  // the last frame's answer.
  solve(p) {
    const [a, b] = this.clavicleAngles(p);
    const qc = new THREE.Quaternion().setFromAxisAngle(this.pAxis, b * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(this.eAxis, a * DEG));
    const ac = this.AC.clone().sub(this.SC).applyQuaternion(qc).add(this.SC);
    const X = this.sgnU * p.urot, tilt = this.tiltPerDeg * p.urot;
    const qa = new THREE.Quaternion(), qs = new THREE.Quaternion(), v = new THREE.Vector3(), ax = new THREE.Vector3();
    const zs = new THREE.Vector3(), xs = new THREE.Vector3(), ys = new THREE.Vector3();
    const residual = (w, out) => {
      const ang = w.length();
      if (ang < 1e-12) qa.identity(); else qa.setFromAxisAngle(ax.copy(w).divideScalar(ang), ang);
      qs.copy(qc).multiply(qa);
      zs.copy(this.Zs).applyQuaternion(qs); xs.copy(this.Xs).applyQuaternion(qs); ys.copy(this.Ys).applyQuaternion(qs);
      // the ISB's angles: X = asin(-Zs.y), Z = atan2(Xs.y, Ys.y)
      const ex = Math.asin(Math.min(1, Math.max(-1, -zs.y))) / DEG, ez = Math.atan2(xs.y, ys.y) / DEG;
      out[0] = 100 * (ex - this.E0x - X);
      let dz = ez - this.E0z - tilt;
      dz -= 360 * Math.round(dz / 360);
      out[1] = dz;
      out[2] = 1000 * (this.thoraxDistance(v.copy(this.TS).sub(this.AC).applyQuaternion(qs).add(ac)) - this.fTS);
      out[3] = 1000 * (this.thoraxDistance(v.copy(this.AI).sub(this.AC).applyQuaternion(qs).add(ac)) - this.fAI);
      return out;
    };
    const w = this.w.clone(), r = [0, 0, 0, 0], r1 = [0, 0, 0, 0], h = 1e-6;
    const J = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
    let cost = Infinity;
    for (let it = 0; it < 30; it++) {
      residual(w, r);
      const c = r.reduce((s, x) => s + x * x, 0);
      if (Math.abs(cost - c) < 1e-10 * (1 + c)) break;
      cost = c;
      for (let k = 0; k < 3; k++) {
        const wk = w.clone();
        wk.setComponent(k, wk.getComponent(k) + h);
        residual(wk, r1);
        for (let m = 0; m < 4; m++) J[m][k] = (r1[m] - r[m]) / h;
      }
      // normal equations (J^T J) step = J^T r, a little damped
      const A = new THREE.Matrix3(), g = new THREE.Vector3();
      const e = A.elements;
      for (let i = 0; i < 3; i++) {
        let gi = 0;
        for (let m = 0; m < 4; m++) gi += J[m][i] * r[m];
        g.setComponent(i, gi);
        for (let j = 0; j < 3; j++) {
          let s = 0;
          for (let m = 0; m < 4; m++) s += J[m][i] * J[m][j];
          e[3 * j + i] = s + (i === j ? 1e-9 * s + 1e-12 : 0);
        }
      }
      const step = g.applyMatrix3(A.invert());
      if (step.length() > 0.2) step.setLength(0.2);
      w.sub(step);
    }
    this.w.copy(w);
    const ang = w.length();
    const qaOut = ang < 1e-12 ? new THREE.Quaternion() : new THREE.Quaternion().setFromAxisAngle(w.clone().divideScalar(ang), ang);
    return { qc, qa: qaOut };
  }

  // extra: upward rotation the shoulder joint adds (the scapulohumeral rhythm, ShoulderRig.urotFor),
  // in degrees. It turns the scapula like pose.urot, but isn't part of the girdle's own pose.
  setPose(pose, extra = 0) {
    const p = { ...this.restPose, ...pose };
    p.prot = Math.min(this.limits.protraction, Math.max(-this.limits.retraction, p.prot));
    if (p.elev === this.pose.elev && p.prot === this.pose.prot && p.urot === this.pose.urot && extra === this.extra) return false;
    this.pose = p;
    this.extra = extra;
    const own = this.pose.elev === 0 && this.pose.prot === 0 && this.pose.urot === 0;
    if (own && extra === 0) { this.qc.identity(); this.qa.identity(); this.w.set(0, 0, 0); } else {
      const { qc, qa } = this.solve({ ...p, urot: p.urot + extra });
      this.qc.copy(qc); this.qa.copy(qa);
    }
    // the scapula's turn (world, right side's frame) for the girdle's own pose, without the
    // shoulder's share: the shoulder joint's pose is taken relative to it (ShoulderRig)
    if (extra === 0) this.qBase.copy(this.qc).multiply(this.qa);
    else if (own) this.qBase.identity();
    else {
      const w = this.w.clone();
      this.w.copy(this.wBase);
      const { qc, qa } = this.solve(p);
      this.wBase.copy(this.w);
      this.w.copy(w);
      this.qBase.copy(qc).multiply(qa);
    }
    const left = this.side === 'left';
    this.clavicle.quaternion.copy(left ? mirrorQ(this.qc) : this.qc);
    this.scapula.quaternion.copy(left ? mirrorQ(this.qa) : this.qa);
    this.version++;
    return true;
  }

  // the scapula's world turn now, and for the girdle's own pose (both for this side)
  scapulaTurn() {
    const q = this.qc.clone().multiply(this.qa);
    return this.side === 'left' ? mirrorQ(q) : q;
  }

  scapulaBaseTurn() { return this.side === 'left' ? mirrorQ(this.qBase) : this.qBase.clone(); }

  isRest() {
    return this.pose.elev === 0 && this.pose.prot === 0 && this.pose.urot === 0 && !this.extra;
  }
}

// ------------------------------------------------------------------ the muscles that cross it
// Which bones each muscle arises from (A) and inserts on (B). 'far': for a muscle that lies
// along its bones, how far from the other end (as a share) the origin and the insertion begin.
// 'midline': the muscle also arises
// from the midline (the ligaments between the spinous processes, the nuchal ligament, the
// thoracolumbar fascia), where it has no bone to lie on. 'parts': the muscle's parts, told apart
// by where along the spine their fibres arise (the trapezius' upper fibres above the spine of
// C7, its lower ones below T3's).
const VERT = (list) => list.map((v) => `Vertebra ${v}`);
const RIBS = (n) => ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth', 'Eleventh', 'Twelfth'].slice(0, n);
export const GIRDLE_ATTACHMENTS = {
  trapezius: { A: ['Occipital bone', ...VERT(['C7', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12'])], B: ['Clavicle.s', 'Scapula.s'], midline: true, parts: 'trapezius' },
  levator_scapulae: { A: ['Atlas (C1)', 'Axis (C2)', 'Vertebra C3', 'Vertebra C4'], B: ['Scapula.s'] },
  rhomboid_minor: { A: VERT(['C7', 'T1']), B: ['Scapula.s'], midline: true },
  rhomboid_major: { A: VERT(['T2', 'T3', 'T4', 'T5']), B: ['Scapula.s'], midline: true },
  serratus_anterior: { A: RIBS(9).map((r) => `${r} rib.s`), B: ['Scapula.s'], far: [0.6, 0] },
  pectoralis_minor: { A: ['Third rib.s', 'Fourth rib.s', 'Fifth rib.s'], B: ['Scapula.s'], far: [0.6, 0] },
  subclavius: { A: ['First rib.s', 'Costal cartilage of first rib.s'], B: ['Clavicle.s'], far: [0.7, 0.3] },
  pectoralis_major: {
    A: ['Clavicle.s', 'Manubrium of sternum', 'Body of sternum', ...RIBS(7).map((r) => `Costal cartilage of ${r.toLowerCase()} rib.s`), 'Fifth rib.s', 'Sixth rib.s'],
    B: ['Humerus.s'], midline: true, parts: 'pectoralis_major',
  },
  latissimus_dorsi: {
    A: [...VERT(['T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'L1', 'L2', 'L3', 'L4', 'L5']), 'Sacrum', 'Hip bone.s', 'Ninth rib.s', 'Tenth rib.s', 'Eleventh rib.s', 'Twelfth rib.s'],
    B: ['Humerus.s'], midline: true,
  },
  deltoid: { A: ['Clavicle.s', 'Scapula.s'], B: ['Humerus.s'], parts: 'deltoid', far: [0, 0.6] },
  // the muscles from the scapula to the humerus, which only cross the shoulder joint
  supraspinatus: { A: ['Scapula.s'], B: ['Humerus.s'] },
  infraspinatus: { A: ['Scapula.s'], B: ['Humerus.s'] },
  teres_minor: { A: ['Scapula.s'], B: ['Humerus.s'] },
  subscapularis: { A: ['Scapula.s'], B: ['Humerus.s'] },
  teres_major: { A: ['Scapula.s'], B: ['Humerus.s'] },
  coracobrachialis: { A: ['Scapula.s'], B: ['Humerus.s'] },
  sternocleidomastoid: { A: ['Manubrium of sternum', 'Clavicle.s'], B: ['Temporal bone.s', 'Occipital bone'] },
  omohyoid: { A: ['Scapula.s'], B: ['Hyoid bone'] },
  sternohyoid: { A: ['Manubrium of sternum', 'Clavicle.s'], B: ['Hyoid bone'] },
  // the platysma lies in the skin over the clavicle: its lower part goes with the clavicle
  platysma: { A: ['Mandible'], B: ['Clavicle.s'] },
};

// The moment arm of each muscle that crosses the shoulder joint for medial rotation about the
// humerus' long axis (m; negative for lateral rotation), with the arm out to the side, as
// rotation is played: approximate published cadaver values (Kuechle et al. 2000, Ackland and
// Pandy 2011). The subscapularis is the strongest medial rotator and the infraspinatus and teres
// minor the strongest lateral ones; the pectoralis major, latissimus dorsi and teres major rotate
// medially with smaller arms, the anterior deltoid a little medially and the posterior deltoid
// laterally. As the arm rotates, the belly of each muscle listed shortens (or stretches) by its
// moment arm times the angle, instead of by the change in its straight line of action, which
// cuts through the humeral head that the rotator cuff wraps round (so it changed by two to three
// times too much, and the teres minor's and the anterior deltoid's the wrong way part of the way);
// the supraspinatus and the coracobrachialis hardly rotate the arm and keep their length.
export const SHOULDER_ROT_ARMS = {
  subscapularis: 0.02, infraspinatus: -0.022, teres_minor: -0.02,
  teres_major: 0.01, latissimus_dorsi: 0.01, pectoralis_major: { clavicular: 0.01, sternocostal: 0.015 },
  deltoid: { anterior: 0.008, middle: 0, posterior: -0.01 },
  supraspinatus: 0, coracobrachialis: 0,
};

// Bones on a uniform grid, for the distance from a muscle's vertices to the nearest of them
// (within REACH; further is Infinity).
const REACH = 0.03;
function nearestBones(P, boneSets) {
  const n = P.length / 3, cell = 0.01;
  const grid = new Map();
  const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  boneSets.forEach((pts, b) => {
    for (let j = 0; j < pts.length; j += 3) {
      const k = key(pts[j], pts[j + 1], pts[j + 2]);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(pts[j], pts[j + 1], pts[j + 2], b);
    }
  });
  const dist = boneSets.map(() => new Float32Array(n).fill(Infinity));
  const R = Math.ceil(REACH / cell);
  for (let i = 0; i < n; i++) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (let c = -R; c <= R; c++) {
      const list = grid.get(`${cx + a},${cy + b},${cz + c}`);
      if (!list) continue;
      for (let j = 0; j < list.length; j += 4) {
        const d = Math.hypot(x - list[j], y - list[j + 1], z - list[j + 2]);
        const bi = list[j + 3];
        if (d < dist[bi][i]) dist[bi][i] = d;
      }
    }
  }
  return dist;
}

// Shortest paths over the mesh's edges from a set of sources: distance, the source reached, and
// how much of the path is tendon (by the vertices' tendon weights).
export function geodesic(P, adj, tendon, sources) {
  const n = P.length / 3;
  const d = new Float64Array(n).fill(Infinity), src = new Int32Array(n).fill(-1), td = new Float64Array(n);
  const heap = [];
  const push = (i, v) => {
    heap.push([v, i]);
    let k = heap.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]]; k = m;
      }
    }
    return top;
  };
  for (const i of sources) { d[i] = 0; src[i] = i; push(i, 0); }
  while (heap.length) {
    const [v, a] = pop();
    if (v > d[a]) continue;
    for (const [b, w] of adj[a]) {
      const nd = v + w;
      if (nd < d[b]) {
        d[b] = nd; src[b] = src[a];
        td[b] = td[a] + w * 0.5 * (tendon[a] + tendon[b]) / 255;
        push(b, nd);
      }
    }
  }
  return { d, src, td };
}

const TENDON_STIFF = 15;
// where the deltoid's origin is split into its parts: in front of and behind the shoulder
// joint's centre, metres
const DELTOID_SPLIT = [0.01, -0.012];


// The parts of a muscle told apart by where their fibres arise: each vertex belongs to the
// group of origins nearest it over the surface, eased over the surface so the parts blend.
export function partsBySource(P, adj, tendon, index, groups) {
  const n = P.length / 3, keys = Object.keys(groups);
  const d = keys.map((k) => geodesic(P, adj, tendon, groups[k]).d);
  const out = {};
  keys.forEach((k, g) => {
    const w = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let h = 1; h < keys.length; h++) if (d[h][i] < d[best][i]) best = h;
      w[i] = best === g ? 1 : 0;
    }
    out[k] = relax(w, index, 12);
  });
  return out;
}
const FIELD_CACHE = new Map();   // muscle -> its harmonic fields (shared by both sides)

// Solve the graph Laplacian over the free vertices (fixed[i] < 0) with the fixed ones at their
// values (conjugate gradients, Jacobi-preconditioned).
export function harmonic(rows, fixed, val) {
  const n = rows.length;
  const x = Float64Array.from(val);
  const diag = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let k = 0; k < rows[i].w.length; k++) diag[i] += rows[i].w[k];
  const A = (v, o) => {
    for (let i = 0; i < n; i++) {
      if (fixed[i] >= 0) { o[i] = 0; continue; }
      let s = diag[i] * v[i];
      const { j, w } = rows[i];
      for (let k = 0; k < j.length; k++) if (fixed[j[k]] < 0) s -= w[k] * v[j[k]];
      o[i] = s;
    }
  };
  // right-hand side: the fixed neighbours' pull
  const b = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (fixed[i] >= 0) continue;
    const { j, w } = rows[i];
    for (let k = 0; k < j.length; k++) if (fixed[j[k]] >= 0) b[i] += w[k] * val[j[k]];
  }
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), Ap = new Float64Array(n);
  const u = new Float64Array(n);
  for (let i = 0; i < n; i++) u[i] = fixed[i] >= 0 ? 0 : 0;
  A(u, Ap);
  let rz = 0, bb = 0;
  for (let i = 0; i < n; i++) {
    r[i] = fixed[i] >= 0 ? 0 : b[i] - Ap[i];
    z[i] = diag[i] ? r[i] / diag[i] : 0; p[i] = z[i]; rz += r[i] * z[i]; bb += b[i] * b[i];
  }
  for (let it = 0; it < 2000 && rz > 1e-24 * Math.max(1e-30, bb); it++) {
    A(p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    if (pAp <= 0) break;
    const al = rz / pAp;
    let rz2 = 0;
    for (let i = 0; i < n; i++) {
      u[i] += al * p[i]; r[i] -= al * Ap[i];
      z[i] = diag[i] ? r[i] / diag[i] : 0; rz2 += r[i] * z[i];
    }
    const be = rz2 / rz;
    rz = rz2;
    for (let i = 0; i < n; i++) p[i] = z[i] + be * p[i];
  }
  for (let i = 0; i < n; i++) if (fixed[i] < 0) x[i] = u[i];
  return Float32Array.from(x);
}

const COLORS = {
  belly: new THREE.Color(0xa3323a),
  bellyActive: new THREE.Color(0xf0524a),
  tendon: new THREE.Color(0xe4dccb),
  tendonActive: new THREE.Color(0xfff3dc),
};

// the bodies a bone moves with: the trunk (still), the clavicle, the scapula, the limb bone (the
// humerus with the arm, which turns at the shoulder joint, ShoulderRig; or, for a muscle that
// crosses the hip, the femur with the leg, HipRig)
const bodyOf = (id) => (id.startsWith('Clavicle') ? 1 : id.startsWith('Scapula') ? 2 : id.startsWith('Humerus') || id.startsWith('Femur') ? 3 : 0);
const BODIES = [1, 2, 3];

// The muscles that cross the hip are shaped the same way (hip-rig.js, HIP_ATTACHMENTS): there `rig`
// and `shoulder` are both the hip's rig (HipRig), whose wall is the femur's long axis (a belly
// thickens away from it and isn't pushed off it), whose joint centre, the centre of the femoral
// head, stays still, and whose spec names the femur as the moving body (`limb`).
// The web through a muscle's volume its movement is eased over, in the hip's flexion and extension
// (GirdleDeformer.easeMoves): each vertex joined to every vertex within VOLUME_REACH of it in space
// at rest, weighted by a Gaussian of VOLUME_SIGMA.
const VOLUME_SIGMA = 0.007, VOLUME_REACH = 0.018, VOLUME_ITERS = 3;
function volumeWeb(P) {
  const n = P.length / 3, r2 = VOLUME_REACH * VOLUME_REACH, k = 1 / (2 * VOLUME_SIGMA * VOLUME_SIGMA);
  const start = new Int32Array(n + 1), nb = [], wt = [];
  for (let i = 0; i < n; i++) {
    let tot = 0;
    const s0 = nb.length;
    for (let j = 0; j < n; j++) {
      const d2 = (P[3 * i] - P[3 * j]) ** 2 + (P[3 * i + 1] - P[3 * j + 1]) ** 2 + (P[3 * i + 2] - P[3 * j + 2]) ** 2;
      if (d2 < r2) { const g = Math.exp(-d2 * k); nb.push(j); wt.push(g); tot += g; }
    }
    for (let e = s0; e < nb.length; e++) wt[e] /= tot;
    start[i + 1] = nb.length;
  }
  return { start, J: Int32Array.from(nb), G: Float32Array.from(wt) };
}

export class GirdleDeformer {
  constructor({ mesh, tendon, hangId, spec, side, bones, restWorld, rig, shoulder = null, spinousHeights }) {
    this.mesh = mesh;
    this.rig = rig;
    this.shoulder = shoulder;
    this.tendon = tendon;
    this.hang = bones.get(hangId);
    this.hangRestInv = restWorld.get(hangId).clone().invert();
    const s = side === 'right' ? 'r' : 'l';
    const mxSide = side === 'right' ? 1 : -1;
    this.bodies = [null, `Clavicle.${s}`, `Scapula.${s}`, `${spec.limb || 'Humerus'}.${s}`].map((id) => id && { bone: bones.get(id), restInv: restWorld.get(id).clone().invert() });
    const geo = mesh.geometry;
    this.pos = geo.attributes.position;
    this.colors = geo.attributes.color;
    this.rest = new Float32Array(this.pos.array);
    const P = this.rest, n = P.length / 3, index = geo.index.array;
    const box = new THREE.Box3().setFromBufferAttribute(this.pos).expandByScalar(REACH);

    // where the muscle lies on its origin's and its insertion's bones
    const ends = ['A', 'B'].map((end) => {
      const ids = spec[end].map((b) => b.replace('.s', `.${s}`)).filter((id) => bones.get(id) && restWorld.get(id));
      const pts = ids.map((id) => {
        const bone = bones.get(id), out = [];
        const meshes = [];
        bone.traverse((o) => { if (o.isMesh && o.userData && o.userData.id === id) meshes.push(o); });
        if (bone.isMesh) meshes.push(bone);
        const p = new THREE.Vector3();
        for (const m of new Set(meshes)) {
          const pa = m.geometry.attributes.position;
          for (let i = 0; i < pa.count; i++) {
            p.fromBufferAttribute(pa, i).applyMatrix4(restWorld.get(id));
            if (box.containsPoint(p)) out.push(p.x, p.y, p.z);
          }
        }
        return out;
      });
      const dist = nearestBones(P, pts);
      const contact = new Int8Array(n).fill(-1);   // body of the bone it lies on, or -1
      ids.forEach((id, b) => {
        let gap = Infinity;
        for (let i = 0; i < n; i++) gap = Math.min(gap, dist[b][i]);
        if (gap > 0.012) return;    // the muscle doesn't reach this bone
        for (let i = 0; i < n; i++) if (dist[b][i] < gap + 0.004) contact[i] = bodyOf(id);
      });
      if (end === 'A' && spec.midline) for (let i = 0; i < n; i++) if (Math.abs(P[3 * i]) < 0.006) contact[i] = 0;
      return contact;
    });
    // a vertex can't be both: where the two meet (the deltoid on the acromion), it is the origin
    for (let i = 0; i < n; i++) if (ends[0][i] >= 0 && ends[1][i] >= 0) ends[1][i] = -1;

    // each vertex's fibre: from its nearest origin to its nearest insertion, over the surface
    const adj = Array.from({ length: n }, () => []);
    for (let k = 0; k < index.length; k += 3) {
      for (const [a, b] of [[index[k], index[k + 1]], [index[k + 1], index[k + 2]], [index[k + 2], index[k]]]) {
        const w = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
        adj[a].push([b, w]); adj[b].push([a, w]);
      }
    }
    const list = (c) => { const out = []; for (let i = 0; i < n; i++) if (c[i] >= 0) out.push(i); return out; };
    // A muscle that lies along the bones it pulls on (the serratus anterior on the ribs, the
    // subclavius under the clavicle): only the far ends of where it lies on them are its
    // attachments, the part of each at least `far` of the way from the other's.
    if (spec.far) {
      for (const [e, o] of [[0, 1], [1, 0]]) {
        const g = geodesic(P, adj, tendon, list(ends[o]));
        let top = 0;
        for (let i = 0; i < n; i++) if (ends[e][i] >= 0 && Number.isFinite(g.d[i])) top = Math.max(top, g.d[i]);
        const keep = spec.far[e] * top;
        for (let i = 0; i < n; i++) if (ends[e][i] >= 0 && !(g.d[i] >= keep)) ends[e][i] = -1;
      }
    }
    const srcs = ends.map(list);
    this.ok = srcs[0].length > 0 && srcs[1].length > 0;
    if (!this.ok) { console.warn(`${mesh.name}: no origin or insertion found`); return; }
    const gA = geodesic(P, adj, tendon, srcs[0]);

    // How each vertex moves with each moving body (the clavicle, the scapula with the arm): a
    // harmonic field over the mesh, fixed on the attachments (1 on that body's, 0 on the others'),
    // stiffer along tendon (TENDON_STIFF times), so tendons and aponeuroses keep their length and
    // the fleshy part takes the stretch. A body moves a point p to R p + t, so a vertex moves by
    // the sum over bodies of (R - I) M + t w, where w is the field and M the field of the
    // attachments' positions (both solved once, here). Straight fibres stay straight.
    const fixed = new Int8Array(n).fill(-1);
    for (let e = 0; e < 2; e++) for (const i of srcs[e]) fixed[i] = ends[e][i];
    const cacheKey = `${spec.key}|${n}`;
    let fields = FIELD_CACHE.get(cacheKey);
    if (!fields) {
      const nb = Array.from({ length: n }, () => new Map());
      for (let k = 0; k < index.length; k += 3) {
        for (const [x, y] of [[index[k], index[k + 1]], [index[k + 1], index[k + 2]], [index[k + 2], index[k]]]) {
          const len = Math.max(1e-4, Math.hypot(P[3 * x] - P[3 * y], P[3 * x + 1] - P[3 * y + 1], P[3 * x + 2] - P[3 * y + 2]));
          const w = (1 + TENDON_STIFF * 0.5 * (tendon[x] + tendon[y]) / 255) / len;
          nb[x].set(y, w); nb[y].set(x, w);
        }
      }
      const rows = nb.map((m) => ({ j: Int32Array.from(m.keys()), w: Float64Array.from(m.values()) }));
      // P in the right side's frame, so the left side shares the fields (mirrored)
      const Px = (i) => P[3 * i] * mxSide;
      fields = { w: [], M: [] };
      for (const body of BODIES) {
        let any = false;
        for (let i = 0; i < n; i++) if (fixed[i] === body) { any = true; break; }
        if (!any) { fields.w[body] = null; continue; }
        const bc = (val) => { const v = new Float64Array(n); for (let i = 0; i < n; i++) if (fixed[i] === body) v[i] = val(i); return v; };
        fields.w[body] = harmonic(rows, fixed, bc(() => 1));
        fields.M[body] = [harmonic(rows, fixed, bc(Px)), harmonic(rows, fixed, bc((i) => P[3 * i + 1])), harmonic(rows, fixed, bc((i) => P[3 * i + 2]))];
      }
      FIELD_CACHE.set(cacheKey, fields);
    }
    const zero = new Float32Array(n);
    this.fw = [null, ...BODIES.map((b) => fields.w[b] || zero)];
    this.fM = [null, ...BODIES.map((b) => fields.M[b] || [zero, zero, zero])];
    this.moving = BODIES.filter((b) => fields.w[b]);
    // (a muscle that crosses only the hip: its movement eased through its volume in the hip's
    // flexion and extension, easeMoves)
    this.web = rig.sagittal && this.moving.includes(3) ? volumeWeb(P) : null;
    // (one stretched across the back of the bending hip from the ischium down the femur, the
    // adductor magnus, instead keeps to the chord the blend gives it: turned about the joint by
    // its share, its middle swung out behind the hamstrings in deep flexion: spec.chord)
    this.chord = !!spec.chord;
    if (this.web) {
      this.hipC = new THREE.Vector3(rig.C.x * mxSide, rig.C.y, rig.C.z);
      // (its attachments kept where they are, on the bones, and the easing let in over the web
      // round them, so the muscle neither leaves the bone nor sinks into it there: pin)
      const { start, J, G } = this.web;
      let a0 = new Float32Array(n), a1 = new Float32Array(n);
      for (let i = 0; i < n; i++) a0[i] = fixed[i] >= 0 ? 1 : 0;
      for (let it = 0; it < 2; it++) {
        for (let i = 0; i < n; i++) { let x = 0; for (let e = start[i]; e < start[i + 1]; e++) x += G[e] * a0[J[e]]; a1[i] = x; }
        [a0, a1] = [a1, a0];
      }
      this.pin = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = Math.min(1, 2 * a0[i]); this.pin[i] = x * x * (3 - 2 * x); }
    }
    // s: how far along its fibre each vertex lies, from the origin (0) to the insertion (1). For
    // a muscle that arises from the trunk, its share of the moving bodies; for one whose origins
    // all move too (the deltoid, the rotator cuff), its share of the bodies it inserts on.
    this.s = new Float32Array(n);
    const fromTrunk = srcs[0].some((i) => ends[0][i] === 0);
    const insB = new Set(srcs[1].map((i) => ends[1][i]));
    for (let i = 0; i < n; i++) {
      this.s[i] = fromTrunk ? Math.min(1, this.fw[1][i] + this.fw[2][i] + this.fw[3][i])
        : Math.min(1, BODIES.reduce((a, b) => a + (insB.has(b) ? this.fw[b][i] : 0), 0));
    }
    // the direction the fibres run at each vertex (toward the insertion), as the rest gradient of
    // s: the local stretch along the fibres is how much that vector has grown
    this.nbr = adj.map((l) => Int32Array.from(l.map((x) => x[0])));
    this.G0 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let x = 0, y = 0, z = 0;
      for (const j of this.nbr[i]) {
        const d = this.s[j] - this.s[i];
        x += d * (P[3 * j] - P[3 * i]); y += d * (P[3 * j + 1] - P[3 * i + 1]); z += d * (P[3 * j + 2] - P[3 * i + 2]);
      }
      this.G0[i] = Math.hypot(x, y, z);
    }
    this.index = index;

    // the trapezius' parts, by where along the spine its fibres arise
    this.partW = null;
    if (spec.parts === 'trapezius' && spinousHeights) {
      const { c7, t3 } = spinousHeights;
      const Ay = new Float32Array(n);
      for (let i = 0; i < n; i++) Ay[i] = gA.src[i] >= 0 ? P[3 * gA.src[i] + 1] : P[3 * i + 1];
      const Ays = relax(Ay, index, 30);
      const up = new Float32Array(n), mid = new Float32Array(n), low = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        up[i] = smooth(c7 - 0.01, c7 + 0.01, Ays[i]);
        low[i] = 1 - smooth(t3 - 0.015, t3 + 0.01, Ays[i]);
        mid[i] = Math.max(0, 1 - up[i] - low[i]);
      }
      this.partW = { upper: up, middle: mid, lower: low };
    }
    // The deltoid's and the pectoralis major's parts, by where their fibres arise: the deltoid's
    // anterior fibres from the clavicle, its middle ones from the acromion, its posterior ones
    // from the spine of the scapula (behind the shoulder joint's centre); the pectoralis major's
    // clavicular part from the clavicle, its sternocostal part from the sternum and the ribs.
    if ((spec.parts === 'deltoid' || spec.parts === 'pectoralis_major') && shoulder) {
      const groups = {};
      const add = (k, i) => (groups[k] || (groups[k] = [])).push(i);
      const cz = shoulder.C.z;
      for (const i of srcs[0]) {
        if (spec.parts === 'deltoid') add(ends[0][i] === 1 || P[3 * i + 2] > cz + DELTOID_SPLIT[0] ? 'anterior' : P[3 * i + 2] < cz + DELTOID_SPLIT[1] ? 'posterior' : 'middle', i);
        else add(ends[0][i] === 1 ? 'clavicular' : 'sternocostal', i);
      }
      this.partW = partsBySource(P, adj, tendon, index, groups);
    }
    // Parts by what their fibres do (the hip's muscles, HIP_ATTACHMENTS): each origin vertex's
    // fibre, to the middle of the insertion, is in the first part if it shortens as the joint turns
    // by spec.parts.pose (shoulder.shortening), otherwise in the second.
    if (spec.parts && spec.parts.pose && shoulder && shoulder.shortening) {
      const I = new THREE.Vector3();
      for (const i of srcs[1]) I.x += P[3 * i], I.y += P[3 * i + 1], I.z += P[3 * i + 2];
      I.divideScalar(srcs[1].length);
      const [yes, no] = spec.parts.names, groups = { [yes]: [], [no]: [] }, o = new THREE.Vector3();
      for (const i of srcs[0]) groups[shoulder.shortening(o.fromArray(P, 3 * i), I, spec.parts.pose) < 0 ? yes : no].push(i);
      if (groups[yes].length && groups[no].length) this.partW = partsBySource(P, adj, tendon, index, groups);
    }

    // how much each vertex thickens and along what: from the muscle's deep side (the lowest of its
    // vertices within 1.5 cm, measured from the chest wall), outward from the wall
    this.grow = new Float32Array(n);
    this.g = new Float32Array(3 * n);
    this.h = new Float32Array(n);
    this.push = new Float32Array(n);
    const nrm = new THREE.Vector3(), p = new THREE.Vector3();
    const mx = mxSide;
    for (let i = 0; i < n; i++) this.h[i] = rig.thoraxDistance(p.set(P[3 * i] * mx, P[3 * i + 1], P[3 * i + 2]));
    for (let i = 0; i < n; i++) {
      let lo = this.h[i];
      for (let j = 0; j < n; j++) {
        const dx = P[3 * i] - P[3 * j], dy = P[3 * i + 1] - P[3 * j + 1], dz = P[3 * i + 2] - P[3 * j + 2];
        if (dx * dx + dy * dy + dz * dz < 0.015 * 0.015 && this.h[j] < lo) lo = this.h[j];
      }
      rig.wallNormal(nrm.set(P[3 * i] * mx, P[3 * i + 1], P[3 * i + 2]));
      nrm.x *= mx;
      const th = this.h[i] - lo;
      this.g[3 * i] = nrm.x * th; this.g[3 * i + 1] = nrm.y * th; this.g[3 * i + 2] = nrm.z * th;
      const si = this.s[i];
      this.grow[i] = (1 - tendon[i] / 255) * smooth(0, 0.15, si) * smooth(0, 0.15, 1 - si) * (fixed[i] >= 0 ? 0 : 1);
      // kept off the chest wall: muscle lying on it, away from where it rides on the moving bone
      this.push[i] = rig.noPush ? 0 : (1 - smooth(0.01, 0.035, this.h[i])) * (1 - smooth(0.75, 1, si));
    }
    this.mx = mx;
    // Kept off the head of the humerus: a vertex near the shoulder joint keeps at least its rest
    // distance from the centre of the humeral head (which moves with the scapula), so as the
    // arm turns, muscle that lies over the head (the deltoid, the rotator cuff) wraps round it
    // instead of being drawn in through it, as blending two turns about that centre would.
    this.head = null;
    if (shoulder && this.moving.includes(3)) {
      const C = shoulder.C, r0 = new Float32Array(n), hw = new Float32Array(n);
      let any = false;
      for (let i = 0; i < n; i++) {
        r0[i] = Math.hypot(P[3 * i] * mx - C.x, P[3 * i + 1] - C.y, P[3 * i + 2] - C.z);
        hw[i] = 1 - smooth(0.045, 0.08, r0[i]);
        if (hw[i] > 0) any = true;
      }
      if (any) this.head = { r0, hw, C: new THREE.Vector3(C.x * mx, C.y, C.z) };
      // The stretch of a muscle that crosses the shoulder joint goes by its line of action, as
      // at the elbow: from the middle of its origin to the middle of its insertion (for each part
      // of the deltoid and the pectoralis major, its own). Its belly (the mean length of its
      // fibres over the surface, less their tendon) takes up the change in that line's length.
      // The turn at the shoulder joint is large, and sharing it out over the surface shears the
      // muscle more than it stretches it, so the stretch over the surface would mislead.
      const gB = geodesic(P, adj, tendon, srcs[1]);
      let sB = 0, sN = 0;
      for (let i = 0; i < n; i++) {
        const L = gA.d[i] + gB.d[i];
        if (!Number.isFinite(L)) continue;
        sB += Math.max(0.1 * L, L - gA.td[i] - gB.td[i]); sN++;
      }
      const belly = Math.max(0.01, sB / Math.max(1, sN));
      const lines = [];
      const names = this.partW ? Object.keys(this.partW) : ['whole'];
      for (const k of names) {
        const w = this.partW ? this.partW[k] : null;
        const pick = (list) => {
          const W = list.map((i) => (w ? w[i] : 1));
          const tot = W.reduce((a, b) => a + b, 0);
          return tot > 1e-3 ? { list, W, tot } : { list, W: list.map(() => 1), tot: list.length };
        };
        // A muscle that turns over a pulley on its way (the iliacus and the psoas over the
        // pelvic brim, 'pulley'): its line runs from the fifth of its origin nearest the
        // insertion over the surface, where it leaves the bone, not from the middle of the origin.
        let oList = srcs[0];
        if (spec.pulley) {
          const ds = srcs[0].map((i) => gB.d[i]).filter(Number.isFinite).sort((x, y) => x - y);
          const cut = ds[Math.floor(0.2 * (ds.length - 1))];
          oList = srcs[0].filter((i) => gB.d[i] <= cut);
        }
        const L = { name: k, O: pick(oList), I: pick(srcs[1]) };
        L.d0 = this.lineLength(L, P);
        lines.push(L);
      }
      this.fibre = { lines, belly };
    }
    this.k = new Float32Array(n);
    this.seen = { version: -1, key: '' };
    // (a muscle of the shoulder joint, or of the hip: its moment arm for the limb's rotation, by part:
    // SHOULDER_ROT_ARMS, HIP_ROT_ARMS in hip-rig.js)
    this.rotArms = this.fibre && shoulder && shoulder.rotUndo && shoulder.rotArms && spec.key in shoulder.rotArms ? shoulder.rotArms[spec.key] : null;
    // (the hip's: whether it takes its change in length in flexion from its moment arms, HipRig.flexExcursion)
    this.flexKey = this.fibre && shoulder && shoulder.flexArms && spec.key in shoulder.flexArms ? spec.key : null;
  }

  // The hip's flexion and extension (a muscle that crosses only the hip): each vertex turned about
  // the centre of the femoral head by its share of the femur's turn (qf, from the field fw), as
  // the femur itself turns, rather than carried by the blend of the bodies' moves, which pulls a
  // point turned far about the joint in toward it. share: how far to take it (HipRig.sagittal).
  hipTurn(out, qf, share) {
    const sg = qf.w < 0 ? -1 : 1, qw = Math.min(1, sg * qf.w), ang = 2 * Math.acos(qw), sn = Math.sqrt(Math.max(0, 1 - qw * qw));
    if (ang < 1e-7 || sn < 1e-9) return;
    const ax = (sg * qf.x) / sn, ay = (sg * qf.y) / sn, az = (sg * qf.z) / sn;
    const P = this.rest, C = this.hipC, W = this.fw[3];
    for (let i = 0, n = W.length; i < n; i++) {
      const t = W[i] * ang, c = Math.cos(t), s = Math.sin(t);
      const vx = P[3 * i] - C.x, vy = P[3 * i + 1] - C.y, vz = P[3 * i + 2] - C.z;
      const d = (ax * vx + ay * vy + az * vz) * (1 - c);
      const cx = ay * vz - az * vy, cy = az * vx - ax * vz, cz = ax * vy - ay * vx;
      const x = C.x + vx * c + cx * s + ax * d, y = C.y + vy * c + cy * s + ay * d, z = C.z + vz * c + cz * s + az * d;
      out[3 * i] += share * (x - out[3 * i]); out[3 * i + 1] += share * (y - out[3 * i + 1]); out[3 * i + 2] += share * (z - out[3 * i + 2]);
    }
  }

  // Then each vertex's move from rest is eased through the muscle's volume (the mean of the moves
  // of the vertices near it in space, VOLUME_ITERS times: volumeWeb), so its shape at rest is kept
  // but the move has no sharp changes from one vertex to the next. The share of the femur's turn is
  // a field over the surface, and where the muscle is a thin sheet (the adductor magnus) it differs
  // from one face to the other, a few millimetres apart in space; and the femur turns by up to 120
  // degrees, so 30 cm from the joint a hundredth of the turn is 6 mm. Unsmoothed, the two faces slid
  // past each other and the edges of the sheet folded into spikes, from a few degrees either side
  // of rest. The attachments and the web round them keep their own moves (pin), so the muscle
  // stays on its bones.
  easeMoves(out, share) {
    const P = this.rest, { start, J, G } = this.web, n = start.length - 1;
    let u = this.uA || (this.uA = new Float32Array(3 * n)), v = this.uB || (this.uB = new Float32Array(3 * n));
    for (let i = 0; i < 3 * n; i++) u[i] = out[i] - P[i];
    for (let it = 0; it < VOLUME_ITERS; it++) {
      for (let i = 0; i < n; i++) {
        let x = 0, y = 0, z = 0;
        for (let e = start[i]; e < start[i + 1]; e++) { const j = 3 * J[e], g = G[e]; x += g * u[j]; y += g * u[j + 1]; z += g * u[j + 2]; }
        v[3 * i] = x; v[3 * i + 1] = y; v[3 * i + 2] = z;
      }
      [u, v] = [v, u];
    }
    const pin = this.pin;
    for (let i = 0; i < 3 * n; i++) out[i] += share * (1 - pin[(i / 3) | 0]) * (P[i] + u[i] - out[i]);
  }

  // the length of a line of action: between the weighted middles of its origin and insertion
  // (U: a turn for the insertion's middle, which lies on the humerus)
  lineLength(L, X, U = null) {
    const mid = ({ list, W, tot }) => {
      let x = 0, y = 0, z = 0;
      list.forEach((i, j) => { x += W[j] * X[3 * i]; y += W[j] * X[3 * i + 1]; z += W[j] * X[3 * i + 2]; });
      return [x / tot, y / tot, z / tot];
    };
    const a = mid(L.O), b = mid(L.I);
    if (U) { const v = new THREE.Vector3(...b).applyMatrix4(U); b[0] = v.x; b[1] = v.y; b[2] = v.z; }
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  // per-vertex effort: the parts named in the movement at their effort, the rest at the whole's
  vertexActivity(i, a, parts) {
    if (!this.partW || !parts) return a;
    let v = parts.whole || 0;
    for (const [k, w] of Object.entries(this.partW)) if (parts[k]) v = Math.max(v, w[i] * parts[k]);
    return v;
  }

  update(activity, parts = null) {
    this.lastArgs = [activity, parts];   // (for the elbow's contact pass: ElbowContact.findSpun)
    if (!this.ok) return;
    const key = `${activity}|${parts ? JSON.stringify(parts) : ''}`;
    const version = this.rig.version + (this.shoulder ? 1e6 * this.shoulder.version : 0);
    if (this.seen.version === version && this.seen.key === key) return;
    const recolor = this.seen.key !== key;
    this.seen.version = version;
    this.seen.key = key;
    if (recolor) this.paint(activity, parts);
    const arr = this.pos.array;
    if (this.rig.isRest() && (!this.shoulder || this.shoulder.isRest()) && activity === 0) {
      arr.set(this.rest);
      return this.finish();
    }
    const n = this.s.length, P = this.rest, mx = this.mx;
    // each moving body's turn and shift from rest (world)
    const bodies = this.moving.map((b) => {
      const D = this.bodies[b].bone.matrixWorld.clone().multiply(this.bodies[b].restInv);
      const e = D.elements;
      return { b, e, q: new THREE.Quaternion().setFromRotationMatrix(D) };
    });
    const out = this.work || (this.work = new Float32Array(3 * n));
    const hd = this.head;
    const hC = !hd ? null : this.shoulder.centreMoves === false ? hd.C.clone()
      : hd.C.clone().applyMatrix4(this.bodies[2].bone.matrixWorld.clone().multiply(this.bodies[2].restInv));
    for (let i = 0; i < n; i++) {
      let x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      for (const { b, e } of bodies) {
        const w = this.fw[b][i];
        if (w === 0) continue;
        const Mx = this.fM[b][0][i] * mx, My = this.fM[b][1][i], Mz = this.fM[b][2][i];
        x += (e[0] - 1) * Mx + e[4] * My + e[8] * Mz + e[12] * w;
        y += e[1] * Mx + (e[5] - 1) * My + e[9] * Mz + e[13] * w;
        z += e[2] * Mx + e[6] * My + (e[10] - 1) * Mz + e[14] * w;
      }
      out[3 * i] = x; out[3 * i + 1] = y; out[3 * i + 2] = z;
    }
    // (in the hip's flexion and extension, turned about the centre of the femoral head: hipTurn)
    const hg = this.web ? this.rig.sagittal() : 0;
    if (hg > 0 && !this.chord) this.hipTurn(out, bodies.find((x) => x.b === 3).q, hg);
    // the stretch along the fibres at each vertex, eased over the surface
    const k = this.k;
    for (let i = 0; i < n; i++) {
      let gx = 0, gy = 0, gz = 0;
      for (const j of this.nbr[i]) {
        const d = this.s[j] - this.s[i];
        gx += d * (out[3 * j] - out[3 * i]); gy += d * (out[3 * j + 1] - out[3 * i + 1]); gz += d * (out[3 * j + 2] - out[3 * i + 2]);
      }
      k[i] = this.G0[i] > 1e-9 ? Math.hypot(gx, gy, gz) / this.G0[i] : 1;
    }
    const fb = this.fibre;
    if (fb && !this.shoulder.isRest()) {
      // (with the arm, or the thigh, rotated, a muscle of the joint's line is taken as if it weren't,
      // and its belly takes up its moment arm times the angle instead: SHOULDER_ROT_ARMS, HIP_ROT_ARMS)
      const U = this.rotArms !== null ? this.shoulder.rotUndo() : null;
      const medial = U ? this.shoulder.medialRot() : 0;
      const arm = (name) => (typeof this.rotArms === 'number' ? this.rotArms : (this.rotArms && this.rotArms[name]) || 0);
      // (and at the hip, flexed past 25 degrees or extended, by its moment arms for flexion:
      // HIP_FLEX_ARMS)
      const fw = this.flexKey ? this.shoulder.flexBlend() : 0;
      const kl = fb.lines.map((L) => {
        let d = this.lineLength(L, out, U) - L.d0;
        const fe = fw > 0 ? this.shoulder.flexExcursion(this.flexKey, L.name) : null;
        if (fe !== null) d += fw * (fe - d);
        return Math.max(0.3, 1 + (d - arm(L.name) * medial) / fb.belly);
      });
      this.partRatio = Object.fromEntries(fb.lines.map((L, j) => [L.name, kl[j]]));
      for (let i = 0; i < n; i++) {
        if (!this.partW) { k[i] = kl[0]; continue; }
        let a = 0, b = 0;
        fb.lines.forEach((L, j) => { const w = this.partW[L.name][i]; a += w * kl[j]; b += w; });
        k[i] = b > 1e-6 ? a / b : 1;
      }
    }
    const ks = relax(k, this.index, 6);
    // (while the arm's rotation is played, the muscles that rotate it are shaped by their length
    // alone, as working muscles, lit or not: ShoulderRig.rotByLength, HipRig.rotByLength)
    const bl = this.rotArms !== null ? this.shoulder.rotByLength() : 0;
    // thickening, turned with the bodies the vertex goes with; then kept off the chest wall
    const q = new THREE.Quaternion(), v = new THREE.Vector3(), c0 = new THREE.Vector3();
    let kSum = 0, kW = 0;
    for (let i = 0; i < n; i++) {
      let px = out[3 * i], py = out[3 * i + 1], pz = out[3 * i + 2];
      const gr = this.grow[i];
      if (gr > 0) {
        const ki = Math.max(0.3, ks[i]);
        const a = this.vertexActivity(i, activity, parts);
        const passive = ki < 1 ? 1 : Math.pow(ki, -0.25);
        const working = (ki < 1 ? Math.min(1.3, 1 / Math.sqrt(ki)) : passive) * (1 + 0.05 * a);
        const byLength = ki < 1 ? Math.min(1.3, 1 / Math.sqrt(ki)) : passive;
        const thick = bl * byLength + (1 - bl) * (passive + (working - passive) * a);
        if (gr > 0.5) { kSum += ki; kW++; }
        if (thick !== 1) {
          q.set(0, 0, 0, 1 - this.fw[1][i] - this.fw[2][i] - this.fw[3][i]);
          for (const { b, q: qb } of bodies) {
            const w = this.fw[b][i], sg = q.w * qb.w + q.x * qb.x + q.y * qb.y + q.z * qb.z < 0 ? -1 : 1;
            q.x += sg * w * qb.x; q.y += sg * w * qb.y; q.z += sg * w * qb.z; q.w += sg * w * qb.w;
          }
          q.normalize();
          v.set(this.g[3 * i], this.g[3 * i + 1], this.g[3 * i + 2]).multiplyScalar((thick - 1) * gr).applyQuaternion(q);
          px += v.x; py += v.y; pz += v.z;
        }
      }
      if (this.push[i] > 0) {
        const lack = this.h[i] - this.rig.thoraxDistance(c0.set(px * mx, py, pz));
        if (lack > 0) {
          this.rig.wallNormal(c0.set(px * mx, py, pz));
          c0.x *= mx;
          const m = lack * this.push[i];
          px += c0.x * m; py += c0.y * m; pz += c0.z * m;
        }
      }
      if (hd && hd.hw[i] > 0) {
        const vx = px - hC.x, vy = py - hC.y, vz = pz - hC.z, d = Math.hypot(vx, vy, vz);
        const lack = hd.r0[i] - d;
        if (lack > 0 && d > 1e-6) {
          const m = (lack * hd.hw[i]) / d;
          px += vx * m; py += vy * m; pz += vz * m;
        }
      }
      out[3 * i] = px; out[3 * i + 1] = py; out[3 * i + 2] = pz;
    }
    this.lengthRatio = kW ? kSum / kW : 1;
    // (in the hip's flexion and extension, the moves eased through the volume: easeMoves)
    if (hg > 0) this.easeMoves(out, hg);
    // into the mesh's own frame (it hangs on its bone)
    const l = this.hang.matrixWorld.clone().multiply(this.hangRestInv).invert().elements;
    for (let i = 0; i < n; i++) {
      const x = out[3 * i], y = out[3 * i + 1], z = out[3 * i + 2];
      arr[3 * i] = l[0] * x + l[4] * y + l[8] * z + l[12];
      arr[3 * i + 1] = l[1] * x + l[5] * y + l[9] * z + l[13];
      arr[3 * i + 2] = l[2] * x + l[6] * y + l[10] * z + l[14];
    }
    this.finish();
  }

  // (stamp counts the reshapes, so the elbow's contact pass can tell a fresh shape; elbow-contact.js)
  finish() {
    const geo = this.mesh.geometry;
    this.stamp = (this.stamp || 0) + 1;
    this.pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }

  paint(a, parts) {
    const col = this.colors.array, td = this.tendon;
    const b = new THREE.Color(), t = new THREE.Color();
    for (let i = 0; i < td.length; i++) {
      const ai = this.vertexActivity(i, a, parts);
      b.copy(COLORS.belly).lerp(COLORS.bellyActive, ai);
      t.copy(COLORS.tendon).lerp(COLORS.tendonActive, ai);
      const k = td[i] / 255;
      col[3 * i] = b.r + (t.r - b.r) * k;
      col[3 * i + 1] = b.g + (t.g - b.g) * k;
      col[3 * i + 2] = b.b + (t.b - b.b) * k;
    }
    this.colors.needsUpdate = true;
  }
}
