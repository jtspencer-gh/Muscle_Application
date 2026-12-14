import * as THREE from 'three';
import { relax } from './joint-rig.js?v=24';

// The shoulder girdle: the clavicle and the scapula, and how the muscles that cross it change shape.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
//
// The rig
// -------
// The skeleton already hangs the girdle as a chain: Manubrium ─ Clavicle ─ Scapula ─ Humerus ─ …
// The clavicle's pivot is the centre of the sternoclavicular joint's disc and the scapula's the
// centre of the acromioclavicular joint's capsule, so turning those two bones turns them about
// their joints; the arm hangs on the scapula and goes with it (the shoulder joint itself stays
// as it is). tools/fit_girdle.py fits the rest (models/joint_axes.json, "girdle"):
//   * The clavicle turns at the sternoclavicular joint: elevation about the level line at right
//     angles to it, protraction about the vertical.
//   * The scapula turns at the acromioclavicular joint so that it glides on the chest wall, an
//     ellipsoid fitted to the ribs: the root of its spine and its inferior angle keep their rest
//     distance from the ellipsoid, and its upward rotation (the ISB's: the turn about the axis at
//     right angles to the blade, relative to the thorax) is the one asked for. Those three
//     conditions fix the scapula's turn, which is solved each frame (Newton's method).
//   * Upward rotation also lifts and draws back the clavicle by a fitted share (8 and 24 degrees
//     at 60 degrees of upward rotation; Ludewig and others, 2009).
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
const mirrorQ = (q) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w);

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
    const b = interp(this.protTable, p.prot, 1, 0) + interp(this.urotTable, p.urot, 0, 2);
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

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    p.prot = Math.min(this.limits.protraction, Math.max(-this.limits.retraction, p.prot));
    if (p.elev === this.pose.elev && p.prot === this.pose.prot && p.urot === this.pose.urot) return false;
    this.pose = p;
    if (this.isRest()) { this.qc.identity(); this.qa.identity(); this.w.set(0, 0, 0); } else {
      const { qc, qa } = this.solve(p);
      this.qc.copy(qc); this.qa.copy(qa);
    }
    const left = this.side === 'left';
    this.clavicle.quaternion.copy(left ? mirrorQ(this.qc) : this.qc);
    this.scapula.quaternion.copy(left ? mirrorQ(this.qa) : this.qa);
    this.version++;
    return true;
  }

  isRest() {
    return this.pose.elev === 0 && this.pose.prot === 0 && this.pose.urot === 0;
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
    B: ['Humerus.s'], midline: true,
  },
  latissimus_dorsi: {
    A: [...VERT(['T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'L1', 'L2', 'L3', 'L4', 'L5']), 'Sacrum', 'Hip bone.s', 'Ninth rib.s', 'Tenth rib.s', 'Eleventh rib.s', 'Twelfth rib.s'],
    B: ['Humerus.s'], midline: true,
  },
  deltoid: { A: ['Clavicle.s', 'Scapula.s'], B: ['Humerus.s'] },
  sternocleidomastoid: { A: ['Manubrium of sternum', 'Clavicle.s'], B: ['Temporal bone.s', 'Occipital bone'] },
  omohyoid: { A: ['Scapula.s'], B: ['Hyoid bone'] },
  sternohyoid: { A: ['Manubrium of sternum', 'Clavicle.s'], B: ['Hyoid bone'] },
  // the platysma lies in the skin over the clavicle: its lower part goes with the clavicle
  platysma: { A: ['Mandible'], B: ['Clavicle.s'] },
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
function geodesic(P, adj, tendon, sources) {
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

const COLORS = {
  belly: new THREE.Color(0xa3323a),
  bellyActive: new THREE.Color(0xf0524a),
  tendon: new THREE.Color(0xe4dccb),
  tendonActive: new THREE.Color(0xfff3dc),
};

// the bodies a bone moves with: the trunk (still), the clavicle, the scapula (with the arm)
const bodyOf = (id) => (id.startsWith('Clavicle') ? 1 : id.startsWith('Scapula') || id.startsWith('Humerus') ? 2 : 0);

export class GirdleDeformer {
  constructor({ mesh, tendon, hangId, spec, side, bones, restWorld, rig, spinousHeights }) {
    this.mesh = mesh;
    this.rig = rig;
    this.tendon = tendon;
    this.hang = bones.get(hangId);
    this.hangRestInv = restWorld.get(hangId).clone().invert();
    const s = side === 'right' ? 'r' : 'l';
    this.bodies = [null, `Clavicle.${s}`, `Scapula.${s}`].map((id) => id && { bone: bones.get(id), restInv: restWorld.get(id).clone().invert() });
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
    const gA = geodesic(P, adj, tendon, srcs[0]), gB = geodesic(P, adj, tendon, srcs[1]);

    // fibre ends and which bodies they ride on, eased over the surface so neighbours agree
    const ax = new Float32Array(n), ay = new Float32Array(n), az = new Float32Array(n);
    const bx = new Float32Array(n), by = new Float32Array(n), bz = new Float32Array(n);
    const wA = [0, 1, 2].map(() => new Float32Array(n)), wB = [0, 1, 2].map(() => new Float32Array(n));
    this.t = new Float32Array(n);
    this.dA = new Float32Array(n); this.tA = new Float32Array(n);
    this.L = new Float32Array(n); this.LT = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let sa = gA.src[i], sb = gB.src[i];
      if (sa < 0) sa = srcs[0][0];
      if (sb < 0) sb = srcs[1][0];
      ax[i] = P[3 * sa]; ay[i] = P[3 * sa + 1]; az[i] = P[3 * sa + 2];
      bx[i] = P[3 * sb]; by[i] = P[3 * sb + 1]; bz[i] = P[3 * sb + 2];
      wA[ends[0][sa]][i] = 1; wB[ends[1][sb]][i] = 1;
      const da = Number.isFinite(gA.d[i]) ? gA.d[i] : 0, db = Number.isFinite(gB.d[i]) ? gB.d[i] : 0;
      this.t[i] = da + db > 1e-9 ? da / (da + db) : 0;
      this.dA[i] = da; this.tA[i] = gA.td[i];
      this.L[i] = da + db; this.LT[i] = gA.td[i] + gB.td[i];
    }
    const R = (a) => relax(a, index, 40);
    this.A = [R(ax), R(ay), R(az)];
    this.B = [R(bx), R(by), R(bz)];
    this.wA = wA.map(R); this.wB = wB.map(R);
    // the trapezius' parts, by where along the spine its fibres arise
    this.partW = null;
    if (spec.parts === 'trapezius' && spinousHeights) {
      const { c7, t3 } = spinousHeights;
      const Ay = this.A[1];
      const up = new Float32Array(n), mid = new Float32Array(n), low = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        up[i] = smooth(c7 - 0.01, c7 + 0.01, Ay[i]);
        low[i] = 1 - smooth(t3 - 0.015, t3 + 0.01, Ay[i]);
        mid[i] = Math.max(0, 1 - up[i] - low[i]);
      }
      this.partW = { upper: up, middle: mid, lower: low };
    }

    // offsets from each fibre's line, how much each vertex thickens and along what
    this.off = new Float32Array(3 * n);
    this.grow = new Float32Array(n);
    this.g = new Float32Array(3 * n);
    this.h = new Float32Array(n);
    this.push = new Float32Array(n);
    const nrm = new THREE.Vector3(), p = new THREE.Vector3();
    const mx = side === 'right' ? 1 : -1;
    const thoraxDistance = (q) => rig.thoraxDistance(p.set(q.x * mx, q.y, q.z));
    for (let i = 0; i < n; i++) {
      const t = this.t[i];
      const lx = this.A[0][i] + t * (this.B[0][i] - this.A[0][i]);
      const ly = this.A[1][i] + t * (this.B[1][i] - this.A[1][i]);
      const lz = this.A[2][i] + t * (this.B[2][i] - this.A[2][i]);
      this.off[3 * i] = P[3 * i] - lx; this.off[3 * i + 1] = P[3 * i + 1] - ly; this.off[3 * i + 2] = P[3 * i + 2] - lz;
      this.h[i] = thoraxDistance(new THREE.Vector3(P[3 * i], P[3 * i + 1], P[3 * i + 2]));
    }
    // the muscle's deep side: the lowest of its vertices within 1.5 cm, measured from the chest wall
    for (let i = 0; i < n; i++) {
      let lo = this.h[i];
      for (let j = 0; j < n; j++) {
        const dx = P[3 * i] - P[3 * j], dy = P[3 * i + 1] - P[3 * j + 1], dz = P[3 * i + 2] - P[3 * j + 2];
        if (dx * dx + dy * dy + dz * dz < 0.015 * 0.015 && this.h[j] < lo) lo = this.h[j];
      }
      const c = rig.c;
      rig.wallNormal(nrm.set(P[3 * i] * mx, P[3 * i + 1], P[3 * i + 2]));
      nrm.x *= mx;
      const th = this.h[i] - lo;
      this.g[3 * i] = nrm.x * th; this.g[3 * i + 1] = nrm.y * th; this.g[3 * i + 2] = nrm.z * th;
      const belly = 1 - tendon[i] / 255;
      this.grow[i] = belly * smooth(0, 0.015, this.dA[i]) * smooth(0, 0.015, this.L[i] - this.dA[i]);
      // kept off the chest wall: muscle lying on it, away from the insertion on the moving bone
      this.push[i] = (1 - smooth(0.01, 0.035, this.h[i])) * (1 - smooth(0.75, 1, this.t[i]));
    }
    this.mx = mx;
    this.activity = 0;
    this.parts = null;
    this.seen = { version: -1, key: '' };
  }

  // per-vertex effort: the parts named in the movement at their effort, the rest at the whole's
  vertexActivity(i, a, parts) {
    if (!this.partW || !parts) return a;
    let v = parts.whole || 0;
    for (const [k, w] of Object.entries(this.partW)) if (parts[k]) v = Math.max(v, w[i] * parts[k]);
    return v;
  }

  update(activity, parts = null) {
    if (!this.ok) return;
    const key = `${activity}|${parts ? JSON.stringify(parts) : ''}`;
    if (this.seen.version === this.rig.version && this.seen.key === key) return;
    const recolor = this.seen.key !== key;
    this.seen.version = this.rig.version;
    this.seen.key = key;
    if (recolor) this.paint(activity, parts);
    const arr = this.pos.array;
    if (this.rig.isRest() && activity === 0) {
      arr.set(this.rest);
      return this.finish();
    }
    const D = this.bodies.map((b) => (b ? b.bone.matrixWorld.clone().multiply(b.restInv) : new THREE.Matrix4()));
    const Q = D.map((m) => new THREE.Quaternion().setFromRotationMatrix(m));
    const De = D.map((m) => m.elements);
    const toLocal = this.hang.matrixWorld.clone().multiply(this.hangRestInv).invert().elements;
    const n = this.t.length;
    const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), qm = new THREE.Quaternion(), qr = new THREE.Quaternion();
    const c0 = new THREE.Vector3(), c1 = new THREE.Vector3(), o = new THREE.Vector3(), pt = new THREE.Vector3();
    const Ap = new THREE.Vector3(), Bp = new THREE.Vector3();
    const blendQ = (w, out) => {
      // weighted blend of the bodies' turns (they're close to one another where they mix)
      out.set(0, 0, 0, 0);
      for (let b = 0; b < 3; b++) {
        if (!w[b]) continue;
        const q = Q[b], sgn = out.x * q.x + out.y * q.y + out.z * q.z + out.w * q.w < 0 ? -1 : 1;
        out.x += sgn * w[b] * q.x; out.y += sgn * w[b] * q.y; out.z += sgn * w[b] * q.z; out.w += sgn * w[b] * q.w;
      }
      return out.normalize();
    };
    const moveBy = (w, x, y, z, out) => {
      out.set(0, 0, 0);
      let tot = 0;
      for (let b = 0; b < 3; b++) {
        if (!w[b]) continue;
        const e = De[b];
        out.x += w[b] * (e[0] * x + e[4] * y + e[8] * z + e[12]);
        out.y += w[b] * (e[1] * x + e[5] * y + e[9] * z + e[13]);
        out.z += w[b] * (e[2] * x + e[6] * y + e[10] * z + e[14]);
        tot += w[b];
      }
      return out.divideScalar(tot || 1);
    };
    const wa = [0, 0, 0], wb = [0, 0, 0];
    let kSum = 0, kW = 0;
    for (let i = 0; i < n; i++) {
      for (let b = 0; b < 3; b++) { wa[b] = this.wA[b][i]; wb[b] = this.wB[b][i]; }
      const ax = this.A[0][i], ay = this.A[1][i], az = this.A[2][i];
      const bx = this.B[0][i], by = this.B[1][i], bz = this.B[2][i];
      moveBy(wa, ax, ay, az, Ap);
      moveBy(wb, bx, by, bz, Bp);
      c0.set(bx - ax, by - ay, bz - az);
      c1.subVectors(Bp, Ap);
      const l0 = c0.length(), l1 = c1.length();
      // the fibre's new length; its tendon keeps its length, the belly takes the rest
      const L = this.L[i], LT = Math.min(this.LT[i], L), LB = L - LT;
      const rho = l0 > 1e-6 ? l1 / l0 : 1;
      let t = this.t[i], k = 1;
      if (LB > 0.2 * L && L > 1e-6) {
        k = Math.max(0.3, (L * rho - LT) / LB);
        const tA = Math.min(this.tA[i], this.dA[i]);
        t = Math.min(1, Math.max(0, (tA + k * (this.dA[i] - tA)) / (L * rho)));
      }
      const a = this.vertexActivity(i, activity, parts);
      const passive = k < 1 ? 1 : Math.pow(k, -0.25);
      const working = (k < 1 ? Math.min(1.3, 1 / Math.sqrt(k)) : passive) * (1 + 0.05 * a);
      const thick = passive + (working - passive) * a;
      if (this.grow[i] > 0.5) { kSum += k; kW++; }
      // the offset turns with the origin's bones near it, the line in the middle, the insertion's near it
      blendQ(wa, qA); blendQ(wb, qB);
      if (l0 > 1e-6 && l1 > 1e-6) qm.setFromUnitVectors(c0.divideScalar(l0), pt.copy(c1).divideScalar(l1)); else qm.identity();
      const t0 = this.t[i];
      qr.copy(qA).slerp(qm, smooth(0, 0.3, t0)).slerp(qB, smooth(0.7, 1, t0));
      const gr = (thick - 1) * this.grow[i];
      o.set(this.off[3 * i] + gr * this.g[3 * i], this.off[3 * i + 1] + gr * this.g[3 * i + 1], this.off[3 * i + 2] + gr * this.g[3 * i + 2]).applyQuaternion(qr);
      pt.copy(Ap).addScaledVector(c1, t).add(o);
      // kept off the chest wall
      if (this.push[i] > 0) {
        const mx = this.mx;
        const hNow = this.rig.thoraxDistance(c0.set(pt.x * mx, pt.y, pt.z));
        const lack = this.h[i] - hNow;
        if (lack > 0) {
          this.rig.wallNormal(c0.set(pt.x * mx, pt.y, pt.z));
          c0.x *= mx;
          pt.addScaledVector(c0, lack * this.push[i]);
        }
      }
      // into the mesh's own frame (it hangs on its bone)
      const l = toLocal;
      arr[3 * i] = l[0] * pt.x + l[4] * pt.y + l[8] * pt.z + l[12];
      arr[3 * i + 1] = l[1] * pt.x + l[5] * pt.y + l[9] * pt.z + l[13];
      arr[3 * i + 2] = l[2] * pt.x + l[6] * pt.y + l[10] * pt.z + l[14];
    }
    this.lengthRatio = kW ? kSum / kW : 1;
    this.finish();
  }

  finish() {
    const geo = this.mesh.geometry;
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
