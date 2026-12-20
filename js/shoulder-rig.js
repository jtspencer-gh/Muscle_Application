import * as THREE from 'three';
import { mirrorQ, partsBySource, SHOULDER_ROT_ARMS } from './girdle-rig.js?v=36';
import { relax } from './joint-rig.js?v=37';

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The shoulder joint (the glenohumeral joint): how the humerus turns on the scapula.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
//
// The humerus' pivot is the centre of a sphere fitted to its head (models/joint_pivots.json), so
// turning the humerus turns it about the centre of the joint, and the arm below goes with it.
// The pose gives the arm's direction relative to the trunk (the thoracohumeral angles), the way
// the master action table's ranges are measured; the scapula takes its share of the movement
// (the scapulohumeral rhythm) and the shoulder joint the rest:
//
//   shFlex  flexion in the sagittal plane, degrees (the arm forward; negative is extension)
//   shAbd   abduction in the frontal plane, degrees (the arm out to the side; negative is
//           adduction, across the front of the trunk once the arm is flexed)
//   shHz    horizontal adduction, degrees, about the vertical (the arm, raised to the side,
//           swings forward; negative is horizontal abduction, back)
//   shRot   rotation about the humerus' long axis, degrees (lateral rotation is positive)
//
// The arm's turn from hanging straight down beside the trunk (with the elbow's axis as it
// stands) is R = Ry(shHz) Rz(-shAbd) Rx(-shFlex) Ry(-shRot) for the right arm, in that order:
// rotation first, about the vertical humerus, then flexion, then abduction, then the horizontal
// swing. The source skeleton's arm hangs 14 degrees out from the trunk and 3 degrees back: that
// is the rest pose (restPose), and the movements start from true angles (0 is straight down).
//
// The scapulohumeral rhythm: as the arm rises (forward or out to the side, not back), the scapula
// turns upward by a third of the rise, 60 degrees when the arm is overhead, so the shoulder joint
// itself turns about 2 degrees for each of the scapula's 1 (the table's note). The shoulder
// girdle's rig solves the scapula's glide on the chest wall for it (GirdleRig.setPose's extra).
// The pose is taken relative to where the scapula would be without that share, so with the
// shoulder at rest the arm hangs on the scapula as before and goes with it in the girdle's own
// movements.

const DEG = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const RHYTHM = 60;   // the scapula's upward rotation with the arm overhead (180 degrees)

export class ShoulderRig {
  constructor(side, axes, bones, girdle) {
    this.side = side;
    const s = side === 'right' ? 'r' : 'l';
    this.humerus = bones.get(`Humerus.${s}`);
    this.girdle = girdle;
    // the right arm's numbers; the left arm's turns are their mirror image
    this.C = new THREE.Vector3(...axes.shoulder_centre);
    const shaft = new THREE.Vector3(...axes.elbow_point).sub(this.C).normalize();
    this.shaft = shaft;
    // the rest pose's angles, so that R(restPose) turns the hanging arm to where it stands
    // (Rz(-a) Rx(-f) turns straight down to (-cos f sin a, -cos f cos a, sin f): out to the
    // right arm's side is -X)
    const rest = {
      shFlex: Math.round(10 * Math.asin(shaft.z) / DEG) / 10,
      shAbd: Math.round(10 * Math.atan2(-shaft.x, -shaft.y) / DEG) / 10,
      shHz: 0, shRot: 0,
    };
    this.restPose = Object.freeze(rest);
    this.restInv = this.turn(rest).invert();
    this.restRise = this.rise(rest);
    this.pose = { ...this.restPose };
    this.girdleVersion = -1;
    this.version = 0;
    this.turning = false;   // (rotation is being played on this side: byLength)
    this.rotArms = SHOULDER_ROT_ARMS;   // (the muscles' moment arms for rotation: GirdleDeformer)
  }

  // the bone that turns at the joint, and whether a muscle from this bone crosses the joint on its
  // way to the arm (MuscleDeformer)
  get limb() { return this.humerus; }

  crossedBy(id) { return id.startsWith('Scapula'); }

  // the arm's turn from hanging straight down, for a pose (right arm)
  turn(p) {
    const q = new THREE.Quaternion();
    return q.setFromAxisAngle(Y, p.shHz * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(Z, -p.shAbd * DEG))
      .multiply(new THREE.Quaternion().setFromAxisAngle(X, -p.shFlex * DEG))
      .multiply(new THREE.Quaternion().setFromAxisAngle(Y, -p.shRot * DEG));
  }

  // how far the arm has risen from hanging, forward or to the side (a move back doesn't count),
  // in degrees
  rise(p) {
    const d = DOWN.clone().applyQuaternion(this.turn(p));
    d.z = Math.max(0, d.z);
    return Math.acos(Math.max(-1, Math.min(1, -d.y / Math.max(1e-9, d.length())))) / DEG;
  }

  // the scapula's upward rotation that goes with the arm's rise (the scapulohumeral rhythm): none at
  // rest, 60 degrees overhead
  urotFor(pose) {
    const p = { ...this.restPose, ...this.pose, ...pose };
    return (RHYTHM * Math.max(0, this.rise(p) - this.restRise)) / (180 - this.restRise);
  }

  // The arm's turn from rest in the world, relative to the trunk (right arm's frame)
  delta(p) { return this.turn(p).multiply(this.restInv); }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    let same = this.girdleVersion === this.girdle.version;
    for (const k of Object.keys(p)) if (p[k] !== this.pose[k]) { same = false; break; }
    if (same) return false;
    this.pose = p;
    this.girdleVersion = this.girdle.version;
    // humerus (world) = D * base scapula; its parent, the scapula, stands at `now`
    let D = this.isRest() ? new THREE.Quaternion() : this.delta(p);
    if (this.side === 'left') D = mirrorQ(D);
    const now = this.girdle.scapulaTurn(), base = this.girdle.scapulaBaseTurn();
    this.humerus.quaternion.copy(now.invert().multiply(D).multiply(base));
    this.version++;
    return true;
  }

  // How far the muscles that rotate the arm are shaped by their length alone (GirdleDeformer):
  // all of it while medial or lateral rotation is played on this side (`turning`, set by the
  // player, from the setup to the way home), so they thicken as they shorten and nothing jumps as
  // they light up or go out; none otherwise.
  rotByLength() { return this.turning ? 1 : 0; }

  // the rotation now, medial positive (radians)
  medialRot() { return -this.pose.shRot * DEG; }

  // The world turn that takes the humerus, as posed now, to where it would be with no rotation
  // about its long axis (shRot 0), every other angle the same: a turn about the centre of the
  // humeral head (null with no rotation). For a muscle's line of action with the rotation taken
  // out (GirdleDeformer: its belly takes up its moment arm times the angle instead).
  rotUndo() {
    if (!this.pose.shRot) return null;
    let Q = this.delta({ ...this.pose, shRot: 0 }).multiply(this.delta(this.pose).invert());
    if (this.side === 'left') Q = mirrorQ(Q);
    this.humerus.updateWorldMatrix(true, false);
    const c = new THREE.Vector3().setFromMatrixPosition(this.humerus.matrixWorld);
    return new THREE.Matrix4().makeTranslation(c.x, c.y, c.z)
      .multiply(new THREE.Matrix4().makeRotationFromQuaternion(Q))
      .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  }

  isRest() {
    for (const k of Object.keys(this.restPose)) if (this.pose[k] !== this.restPose[k]) return false;
    return true;
  }
}

// The heads of the biceps and the triceps, which work apart at the shoulder: told apart by
// where their fibres arise, as each vertex belongs to the origin nearest it over the surface
// (partsBySource). The triceps' long head arises from the scapula and its other two heads from
// the humerus; the biceps' two heads both arise from the scapula, the long head from the
// supraglenoid tubercle, above the joint, and the short head from the tip of the coracoid
// process, in front of and below it.
export function armHeads(id, mesh, tendon, bones, restWorld, side) {
  const s = side === 'right' ? 'r' : 'l';
  const P = mesh.geometry.attributes.position.array, n = P.length / 3, index = mesh.geometry.index.array;
  const box = new THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position).expandByScalar(0.03);
  const contact = (boneId) => {
    const bone = bones.get(boneId), rest = restWorld.get(boneId);
    const pts = [], p = new THREE.Vector3(), pa = bone.geometry.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      p.fromBufferAttribute(pa, i).applyMatrix4(rest);
      if (box.containsPoint(p)) pts.push(p.x, p.y, p.z);
    }
    const d = new Float32Array(n);
    let gap = Infinity;
    for (let i = 0; i < n; i++) {
      let best = Infinity;
      for (let j = 0; j < pts.length; j += 3) {
        const q = (P[3 * i] - pts[j]) ** 2 + (P[3 * i + 1] - pts[j + 1]) ** 2 + (P[3 * i + 2] - pts[j + 2]) ** 2;
        if (q < best) best = q;
      }
      d[i] = Math.sqrt(best);
      gap = Math.min(gap, d[i]);
    }
    const out = [];
    for (let i = 0; i < n; i++) if (d[i] < gap + 0.004) out.push(i);
    return out;
  };
  const adj = Array.from({ length: n }, () => []);
  for (let k = 0; k < index.length; k += 3) {
    for (const [a, b] of [[index[k], index[k + 1]], [index[k + 1], index[k + 2]], [index[k + 2], index[k]]]) {
      const w = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
      adj[a].push([b, w]); adj[b].push([a, w]);
    }
  }
  const scap = contact(`Scapula.${s}`);
  if (!scap.length) return null;
  let groups;
  if (id === 'triceps_brachii') {
    const hum = contact(`Humerus.${s}`);
    if (!hum.length) return null;
    groups = { long_head: scap, other: hum };
  } else {
    // the biceps: the scapular contact's highest point is on the supraglenoid tubercle and its
    // most forward on the coracoid; each contact vertex goes with the nearer of the two
    let top = scap[0], front = scap[0];
    for (const i of scap) {
      if (P[3 * i + 1] > P[3 * top + 1]) top = i;
      if (P[3 * i + 2] > P[3 * front + 2]) front = i;
    }
    const near = (i, j) => Math.hypot(P[3 * i] - P[3 * j], P[3 * i + 1] - P[3 * j + 1], P[3 * i + 2] - P[3 * j + 2]);
    groups = { long_head: [], other: [] };
    for (const i of scap) groups[near(i, top) < near(i, front) ? 'long_head' : 'other'].push(i);
    if (!groups.long_head.length || !groups.other.length) return null;
  }
  // Near their origins the heads are told apart by which origin is nearer over the surface. Down
  // the arm, where they lie side by side in one belly, by which side of it they lie on: the
  // biceps' long head on the lateral side, the triceps' on the medial side (each height's middle
  // is the mean across of the muscle's vertices there). The common tendon at the elbow, the
  // lowest fifth of the muscle, belongs to every head.
  const near = partsBySource(P, adj, tendon, index, groups).long_head;
  const lat = side === 'right' ? -1 : 1, sgn = id === 'biceps_brachii' ? 1 : -1;
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { y0 = Math.min(y0, P[3 * i + 1]); y1 = Math.max(y1, P[3 * i + 1]); }
  const cell = 0.01, nb = Math.ceil((y1 - y0) / cell) + 1;
  const sx = new Float64Array(nb), cnt = new Float64Array(nb);
  for (let i = 0; i < n; i++) { const b = Math.floor((P[3 * i + 1] - y0) / cell); sx[b] += P[3 * i]; cnt[b]++; }
  // where the origins' parts end: the lowest of the origin contacts, less 2 cm
  let yo = Infinity;
  for (const i of scap) yo = Math.min(yo, P[3 * i + 1]);
  const yTop = yo - 0.02, yLow = y0 + 0.2 * (y1 - y0);
  const long = new Float32Array(n), other = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const y = P[3 * i + 1], b = Math.floor((y - y0) / cell);
    const across = sgn * lat * (P[3 * i] - sx[b] / cnt[b]);
    const bySide = smooth(-0.004, 0.004, across);
    const up = smooth(yTop - 0.01, yTop + 0.01, y);
    let w = up * near[i] + (1 - up) * bySide;
    const shared = 1 - smooth(yLow - 0.01, yLow + 0.01, y);
    long[i] = Math.max(w, shared);
    other[i] = Math.max(1 - w, shared);
  }
  const out = { long_head: relax(long, index, 8) };
  if (id === 'biceps_brachii') out.short_head = relax(other, index, 8);
  return out;
}
