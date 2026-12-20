import * as THREE from 'three';
import { mirrorQ, partsBySource } from './girdle-rig.js?v=37';
import { relax } from './joint-rig.js?v=38';

// The hip joint: how the femur turns on the hip bone, and which muscles cross it.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
//
// The femur's pivot is the centre of a sphere fitted to its head (models/joint_pivots.json, also
// the "hip_centre" of the "leg" entry of models/joint_axes.json), and the hip bone, its parent,
// stays still, so turning the femur turns it about the centre of the joint, and the leg below goes
// with it (the knee, the ankle and the foot keep their own poses). The source skeleton stands in
// the anatomical position, which is 0 degrees at the hip. The pose of one leg, in degrees:
//
//   hipFlex  flexion, the thigh forward in the sagittal plane (negative is extension, back)
//   hipAbd   abduction, the thigh out to the side in the frontal plane (negative is adduction)
//   hipRot   rotation about the femur's long axis (lateral rotation is positive: the front of the
//            thigh and the knee turn out)
//
// The femur's turn from rest is R = Rz(-hipAbd) Rx(-hipFlex) Rm(hipRot) for the right leg, in
// that order: rotation first, about the femur's long axis as it stands (from the centre of its
// head to the middle of the knee, the point of the knee's flexion axis nearest the tibia's long
// axis), then flexion about the line across the body through the centre of the head, then
// abduction about the line from front to back. The left leg's turns are their mirror image.

const DEG = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);

export class HipRig {
  constructor(side, leg, bones) {
    this.side = side;
    const s = side === 'right' ? 'r' : 'l';
    this.femur = bones.get(`Femur.${s}`);
    this.top = this.femur;
    // the right leg's numbers (the muscles' fields are found in the right side's frame)
    this.C = new THREE.Vector3(...leg.hip_centre);
    this.kneeC = new THREE.Vector3(...leg.rotation_point);
    this.shaft = this.kneeC.clone().sub(this.C).normalize();
    // lateral rotation turns the front of the right thigh toward -X
    const front = Z.clone().applyQuaternion(new THREE.Quaternion().setFromAxisAngle(this.shaft, 0.3));
    this.sgnR = front.x < 0 ? 1 : -1;
    // (hipTilt: the pelvis' backward tilt, in degrees, that takes up part of hip flexion near the end
    // of the range, or forward tilt (negative) near the end of extension: set by the player with
    // the pelvis' own tilt (SpineRig, pvTilt), so the thigh still points as hipFlex says while the
    // femur turns on the hip bone only by hipFlex - hipTilt; 0 in every other movement)
    this.restPose = Object.freeze({ hipFlex: 0, hipAbd: 0, hipRot: 0, hipTilt: 0 });
    this.pose = { ...this.restPose };
    this.version = 0;
    // how a two-joint muscle from the hip bone bends round the joint (MuscleDeformer.bendAtShoulder):
    // the stretch of its path from its origin to `zone` further down the femur's long axis turns
    // back with the hip bone, kept `clear` from the centre of the femoral head
    this.zone = 0.15;
    this.clear = 0.045;
    this.realign = true;
    // a muscle's thickening isn't pushed off a wall here (GirdleDeformer), and the centre of the
    // femoral head stays where it is (the hip bone doesn't move)
    this.noPush = true;
    this.centreMoves = false;
    this.turning = false;   // (rotation is being played on this side: rotByLength)
    this.flexing = false;   // (flexion or extension is being played on this side: rotByLength)
    // the muscles' moment arms for rotation (GirdleDeformer, MuscleDeformer), and how far down a
    // two-joint muscle's path from its origin it comes to turn with the femur as the thigh rotates
    this.rotArms = HIP_ROT_ARMS;
    this.rotZone = 0.15;
    // and for flexion, by the angle (HIP_FLEX_ARMS, flexBlend, flexExcursion)
    this.flexArms = HIP_FLEX_ARMS;
    // (the length of tensor fasciae latae's fibres, m: its excursion is taken as a share of it)
    this.flexFibre = { tensor_fasciae_latae: 0.15 };
    // muscles whose cross-sections don't turn with the straight line as the hip bends deep
    // (MuscleDeformer.bendAtShoulder)
    this.flatSheet = { tensor_fasciae_latae: true };
  }

  get limb() { return this.femur; }

  // whether a muscle from this bone crosses the hip on its way to the leg
  crossedBy(id) { return id.startsWith('Hip bone'); }

  // the femur's turn from rest, for a pose (right leg)
  turn(p) {
    return new THREE.Quaternion().setFromAxisAngle(Z, -p.hipAbd * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(X, -(p.hipFlex - (p.hipTilt || 0)) * DEG))
      .multiply(new THREE.Quaternion().setFromAxisAngle(this.shaft, this.sgnR * p.hipRot * DEG));
  }

  // this side's turn of the femur for a pose, in the world
  sideTurn(p) {
    const q = this.turn({ ...this.restPose, ...p });
    return this.side === 'left' ? mirrorQ(q) : q;
  }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    if (Object.keys(p).every((k) => p[k] === this.pose[k])) return false;
    this.pose = p;
    this.femur.quaternion.copy(this.isRest() ? new THREE.Quaternion() : this.sideTurn(p));
    this.version++;
    return true;
  }

  isRest() {
    return Object.keys(this.restPose).every((k) => this.pose[k] === this.restPose[k]);
  }

  // How far the muscles that cross the hip are shaped by their length alone (GirdleDeformer):
  // all of it while medial or lateral rotation (`turning`), or flexion or extension (`flexing`),
  // is played on this side (both set by the player, from the setup to the way home), so they
  // thicken as they shorten and nothing jumps as they light up or go out; none otherwise.
  rotByLength() { return this.turning || this.flexing ? 1 : 0; }

  // The hip's own flexion now (the thigh's, less the pelvis' tilt), degrees.
  jointFlex() { return this.pose.hipFlex - (this.pose.hipTilt || 0); }

  // How far the thigh's two-joint muscles are bent round the hip the smooth way (0 to 1,
  // MuscleDeformer.bendAtShoulder), by the hip's flexion: none from 0 to 25 degrees (abduction and
  // the rotations are played at 0, adduction at 25), all of it from 40 and in extension from 5.
  smoothBend() {
    const f = this.jointFlex();
    return Math.max(smooth(25, 40, f), smooth(0, -5, f));
  }

  // How far the muscles listed in HIP_FLEX_ARMS take their change in length from their moment
  // arms for flexion rather than from their straight lines (0 to 1), by the hip's flexion: none
  // from 0 to 25 degrees (so abduction, the rotations and adduction, played at 25, are as they
  // were), all of it from 40, and in extension from 5.
  flexBlend() {
    const f = this.jointFlex();
    return Math.max(smooth(25, 40, f), smooth(0, -5, f));
  }

  // A muscle's (or its part's) change in length (m) as the hip flexes from 0 to its angle now:
  // minus its moment arm for flexion summed over the angle (null if it isn't listed).
  flexExcursion(key, part = null) {
    let arms = this.flexArms[key];
    if (arms && !Array.isArray(arms)) arms = part ? arms[part] : null;
    if (!arms) return null;
    const f = this.jointFlex(), A = FLEX_ARM_ANGLES;
    // the arm at angle x (mm), straight between the listed angles and held beyond them
    const at = (x) => {
      if (x <= A[0]) return arms[0];
      for (let k = 1; k < A.length; k++) if (x <= A[k]) return arms[k - 1] + ((arms[k] - arms[k - 1]) * (x - A[k - 1])) / (A[k] - A[k - 1]);
      return arms[A.length - 1];
    };
    // (exact for a straight-line arm: the trapezoids between 0, the listed angles and f)
    const pts = [0, ...A.filter((x) => (f > 0 ? x > 0 && x < f : x < 0 && x > f)), f].sort((a, b) => a - b);
    let sum = 0;
    for (let k = 1; k < pts.length; k++) sum += ((at(pts[k - 1]) + at(pts[k])) / 2) * (pts[k] - pts[k - 1]);
    return (f >= 0 ? -sum : sum) * DEG * 0.001;
  }

  // the rotation now, medial positive (radians)
  medialRot() { return -this.pose.hipRot * DEG; }

  // The world turn that takes the femur, as posed now, to where it would be with no rotation about
  // its long axis (hipRot 0), every other angle the same: a turn about the centre of the femoral
  // head (null with no rotation). For a muscle's line of action with the rotation taken out (its
  // belly takes up its moment arm times the angle instead: HIP_ROT_ARMS).
  rotUndo() {
    if (!this.pose.hipRot) return null;
    const f = this.femur;
    f.updateWorldMatrix(true, false);
    const p = { ...this.pose, hipRot: 0 };
    const q = this.isRestPose(p) ? new THREE.Quaternion() : this.sideTurn(p);
    const W0 = f.parent.matrixWorld.clone().multiply(new THREE.Matrix4().compose(f.position, q, f.scale));
    return W0.multiply(f.matrixWorld.clone().invert());
  }

  isRestPose(p) { return Object.keys(this.restPose).every((k) => p[k] === this.restPose[k]); }

  // How a fibre from o (on the hip bone) to i (on the femur) changes length as the femur turns by a
  // small pose (both in this side's coordinates): negative if it shortens, so it works in that
  // movement. Tells the parts of a muscle apart by what they do (HIP_ATTACHMENTS' parts).
  shortening(o, i, pose) {
    const c = this.side === 'left' ? new THREE.Vector3(-this.C.x, this.C.y, this.C.z) : this.C;
    const moved = i.clone().sub(c).applyQuaternion(this.sideTurn(pose)).add(c);
    return o.distanceTo(moved) - o.distanceTo(i);
  }

  // The "wall" a muscle that crosses the hip thickens away from (GirdleDeformer's chest wall, for the
  // shoulder girdle): the femur's long axis at rest, from the centre of its head to the knee, so a
  // belly on the thigh thickens outward from the femur and one round the joint outward from the
  // centre of the head. Right leg's coordinates.
  nearestOnAxis(p) {
    const t = Math.min(1, Math.max(0, p.clone().sub(this.C).dot(this.shaft) / this.kneeC.distanceTo(this.C)));
    return this.C.clone().lerp(this.kneeC, t);
  }

  thoraxDistance(p) { return p.distanceTo(this.nearestOnAxis(p)); }

  wallNormal(p) {
    const n = p.clone().sub(this.nearestOnAxis(p));
    return p.copy(n.lengthSq() > 1e-12 ? n.normalize() : new THREE.Vector3(0, 0, 1));
  }
}

// The muscles that cross only the hip, from the trunk or the hip bone (A) to the femur (B), shaped
// like the muscles of the shoulder girdle (GirdleDeformer in girdle-rig.js, with the femur as the
// moving body: `limb`). 'parts': a muscle whose parts do different jobs, told apart by where their
// fibres arise: each fibre from an origin to the middle of the insertion is in the first part if it
// shortens as the femur turns by `pose`, otherwise in the second (the gluteus medius' and minimus'
// anterior fibres turn the thigh medially; the gluteus maximus' upper fibres abduct it and its lower
// ones adduct it; the adductor magnus' hamstring part, from the ischial tuberosity, extends it).
const VERT = (list) => list.map((v) => `Vertebra ${v}`);
const hip = (A, extra = {}) => ({ A, B: ['Femur.s'], limb: 'Femur', ...extra });
export const HIP_ATTACHMENTS = {
  psoas_major: hip([...VERT(['T12', 'L1', 'L2', 'L3', 'L4', 'L5']), 'Hip bone.s'], { pulley: true }),
  iliacus: hip(['Hip bone.s', 'Sacrum'], { pulley: true }),
  gluteus_maximus: hip(['Hip bone.s', 'Sacrum', 'Coccyx'], { parts: { pose: { hipAbd: 5 }, names: ['upper', 'lower'] } }),
  gluteus_medius: hip(['Hip bone.s'], { parts: { pose: { hipRot: -5 }, names: ['anterior', 'posterior'] } }),
  gluteus_minimus: hip(['Hip bone.s'], { parts: { pose: { hipRot: -5 }, names: ['anterior', 'posterior'] } }),
  piriformis: hip(['Sacrum', 'Hip bone.s']),
  obturator_internus: hip(['Hip bone.s']),
  gemellus_superior: hip(['Hip bone.s']),
  gemellus_inferior: hip(['Hip bone.s']),
  quadratus_femoris: hip(['Hip bone.s']),
  obturator_externus: hip(['Hip bone.s']),
  pectineus: hip(['Hip bone.s']),
  adductor_longus: hip(['Hip bone.s']),
  adductor_brevis: hip(['Hip bone.s']),
  adductor_magnus: hip(['Hip bone.s'], { parts: { pose: { hipFlex: -5 }, names: ['hamstring', 'adductor'] } }),
};

// The moment arm of each muscle that crosses the hip for medial rotation about the femur's long
// axis (m; negative for lateral rotation), with the hip otherwise at rest, as rotation is played:
// approximate published cadaver and model values (Dostal et al. 1986, Delp et al. 1999, Arnold et
// al. 2010), rounded. The short lateral rotators behind the joint (quadratus femoris, the obturators
// and the gemelli, piriformis) and the gluteus maximus turn the thigh out, with the largest arms;
// the anterior fibres of the gluteus medius and minimus and tensor fasciae latae turn it in, their
// posterior fibres out. The adductors' arms are small and differ between studies: here they follow
// the action table (adductor longus assists lateral rotation, the pectineus and the adductor
// magnus' hamstring part medial). As the thigh rotates, the belly of each muscle listed shortens (or
// stretches) by its moment arm times the angle, instead of by the change in its straight line of
// action, which cuts across the femoral neck and the greater trochanter the short rotators wrap
// round (so it shortened the gemellus superior by two thirds at 45 degrees, and shortened the
// anterior gluteus medius and minimus, the medial rotators, hardly at all, and tensor fasciae latae
// not at all, while stretching it either way); the iliopsoas and the rectus femoris hardly rotate
// the thigh and keep their length. The two-joint muscles (MuscleDeformer) take theirs on top of the
// length their path has with the thigh unrotated.
export const HIP_ROT_ARMS = {
  gluteus_medius: { anterior: 0.012, posterior: -0.012 },
  gluteus_minimus: { anterior: 0.01, posterior: -0.008 },
  gluteus_maximus: { upper: -0.015, lower: -0.02 },
  piriformis: -0.01, obturator_internus: -0.014, gemellus_superior: -0.01, gemellus_inferior: -0.012,
  quadratus_femoris: -0.016, obturator_externus: -0.012,
  pectineus: 0.003, adductor_longus: -0.005, adductor_brevis: -0.003, adductor_magnus: { hamstring: 0.005, adductor: -0.003 },
  psoas_major: 0, iliacus: 0,
  tensor_fasciae_latae: 0.01, sartorius: -0.006, gracilis: 0.003, semitendinosus: 0.004, semimembranosus: 0.004,
  biceps_femoris: -0.005, quadriceps_femoris: 0,
};

// The moment arm of each muscle that crosses the hip for flexion (mm; negative for extension) at
// the hip's flexion angles FLEX_ARM_ANGLES (degrees, negative for extension): approximate values
// from published models and cadaver studies (Delp et al. 1990 and 1999, Arnold et al. 2010,
// Nemeth and Ohlsen 1985), rounded. As the hip flexes beyond 25 degrees or extends (flexBlend),
// the muscles listed take their change in length from these, summed over the angle, instead of
// from their straight lines, which cut the corners the iliopsoas and tensor fasciae latae wrap
// round at the front of the hip (shortening the iliacus by 58 % and tensor fasciae latae by 70 %
// at the end of flexion), cross the back of the joint near its centre (so the gluteus maximus'
// upper fibres shortened again in deep flexion) or swing wide round the femoral neck (stretching
// quadratus femoris to more than twice its length). The arms of adductor longus and brevis and of
// the pectineus fall through zero in deep flexion, so they shorten early in flexion and lengthen
// again past about 60 degrees, as in the body.
const FLEX_ARM_ANGLES = [-20, 0, 30, 60, 90, 120];
const HIP_FLEX_ARMS = {
  iliacus: [16, 20, 24, 22, 15, 8],
  psoas_major: [16, 20, 22, 20, 14, 8],
  pectineus: [28, 30, 24, 14, 4, -2],
  adductor_longus: [30, 25, 15, 2, -10, -15],
  adductor_brevis: [24, 20, 10, 0, -8, -12],
  adductor_magnus: { hamstring: [-35, -40, -45, -45, -40, -35], adductor: [-5, -10, -15, -20, -20, -20] },
  gluteus_maximus: { upper: [-25, -30, -32, -32, -28, -24], lower: [-35, -40, -45, -45, -40, -35] },
  gluteus_medius: { anterior: [10, 10, 8, 5, 2, 0], posterior: [-15, -15, -10, -5, 0, 5] },
  gluteus_minimus: { anterior: [12, 12, 10, 6, 3, 0], posterior: [-8, -8, -5, -2, 0, 2] },
  quadratus_femoris: [-5, -6, -10, -12, -12, -10],
  tensor_fasciae_latae: [35, 38, 35, 28, 20, 12],
  sartorius: [38, 42, 40, 32, 22, 12],
};

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The points of a bone (at rest, in the world) within a box.
function bonePoints(bone, rest, box) {
  const out = [], p = new THREE.Vector3(), pa = bone.geometry.attributes.position;
  for (let i = 0; i < pa.count; i++) {
    p.fromBufferAttribute(pa, i).applyMatrix4(rest);
    if (box.containsPoint(p)) out.push(p.x, p.y, p.z);
  }
  return out;
}

// The vertices of a muscle within 4 mm of its closest approach to a bone, and their centre.
function contact(P, pts) {
  const n = P.length / 3, d = new Float32Array(n);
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
  const list = [], c = new THREE.Vector3();
  for (let i = 0; i < n; i++) if (d[i] < gap + 0.004) { list.push(i); c.x += P[3 * i]; c.y += P[3 * i + 1]; c.z += P[3 * i + 2]; }
  return { list, centre: c.divideScalar(Math.max(1, list.length)), gap };
}

function adjacency(P, index) {
  const n = P.length / 3, adj = Array.from({ length: n }, () => []);
  for (let k = 0; k < index.length; k += 3) {
    for (const [a, b] of [[index[k], index[k + 1]], [index[k + 1], index[k + 2]], [index[k + 2], index[k]]]) {
      const w = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
      adj[a].push([b, w]); adj[b].push([a, w]);
    }
  }
  return adj;
}

// The parts of the thigh's two-joint muscles that work apart at the hip, as weights per vertex:
//   * The rectus femoris, the one head of the quadriceps that crosses the hip (the four heads are
//     one surface). Its belly is the front of the thigh between the vasti: the strip of the surface
//     within about 2 cm either side of the line from its origin (where the muscle lies on the hip
//     bone, the anterior inferior iliac spine) to the top of the patella, in front of that line. Its
//     origin and the bend of the hip are 'origin' and 'patellaTop' (for HipBlend).
//   * The biceps femoris' long head, from the ischial tuberosity, and its short head, from the
//     linea aspera of the femur: each vertex belongs to the origin nearest it over the surface.
export function thighHeads(id, mesh, tendon, bones, restWorld, side) {
  const s = side === 'right' ? 'r' : 'l';
  const P = mesh.geometry.attributes.position.array, n = P.length / 3, index = mesh.geometry.index.array;
  const box = new THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position).expandByScalar(0.03);
  const hipBone = contact(P, bonePoints(bones.get(`Hip bone.${s}`), restWorld.get(`Hip bone.${s}`), box));
  if (!hipBone.list.length || hipBone.gap > 0.012) return null;
  if (id === 'biceps_femoris') {
    const femur = contact(P, bonePoints(bones.get(`Femur.${s}`), restWorld.get(`Femur.${s}`), box));
    if (!femur.list.length) return null;
    const w = partsBySource(P, adjacency(P, index), tendon, index, { long_head: hipBone.list, short_head: femur.list });
    return { partW: { long_head: w.long_head, short_head: w.short_head } };
  }
  // the quadriceps
  const pat = bones.get(`Patella.${s}`), pr = restWorld.get(`Patella.${s}`), pa = pat.geometry.attributes.position;
  const p = new THREE.Vector3();
  let top = null;
  for (let i = 0; i < pa.count; i++) {
    p.fromBufferAttribute(pa, i).applyMatrix4(pr);
    if (!top || p.y > top.y) top = p.clone();
  }
  const O = hipBone.centre, d = top.clone().sub(O).normalize();
  const fwd = new THREE.Vector3(0, 0, 1).addScaledVector(d, -d.z).normalize(), lat = d.clone().cross(fwd);
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    p.fromArray(P, 3 * i).sub(O);
    w[i] = (1 - smooth(0.018, 0.03, Math.abs(p.dot(lat)))) * smooth(-0.01, 0.01, p.dot(fwd));
  }
  return { partW: { rectus_femoris: relax(w, index, 4) }, origin: O, patellaTop: top };
}

// The rectus femoris bends round the hip (the rest of the quadriceps rides on the femur): the
// quadriceps is shaped as the knee has it (MuscleDeformer, its line from the femur to the patella),
// with the femur carried as the hip turns; then each vertex of the rectus femoris goes back toward
// where it would be if the hip were at rest, by a share that falls from all of it at its origin to
// none BLEND_ZONE further down the femur's long axis, and the stretch keeps at least its rest
// distance from the centre of the femoral head (within 8 cm of it), so it wraps round the front of
// the joint instead of cutting through it. Its belly takes up the change in the straight distance
// from its origin to the end of that stretch (its line of action at the hip), and thickens or thins
// by it as the knee's line does (MuscleDeformer).
const BLEND_ZONE = 0.16;
export class HipBlend {
  constructor(rig, heads, P, bones, restWorld) {
    this.rig = rig;
    const s = rig.side === 'right' ? 'r' : 'l';
    this.femurRestInv = restWorld.get(`Femur.${s}`).clone().invert();
    const mx = rig.side === 'right' ? 1 : -1;
    const C = new THREE.Vector3(rig.C.x * mx, rig.C.y, rig.C.z), a = new THREE.Vector3(rig.shaft.x * mx, rig.shaft.y, rig.shaft.z);
    this.C = C;
    const n = P.length / 3, rf = heads.partW.rectus_femoris;
    const t0 = heads.origin.clone().sub(C).dot(a);
    this.b = new Float32Array(n);
    this.r0 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = P[3 * i] - C.x, y = P[3 * i + 1] - C.y, z = P[3 * i + 2] - C.z;
      this.b[i] = rf[i] * (1 - smooth(t0, t0 + BLEND_ZONE, x * a.x + y * a.y + z * a.z));
      this.r0[i] = Math.hypot(x, y, z);
    }
    this.O = heads.origin.clone();
    // the end of the stretch that bends, on the line from the origin to the patella
    const d = heads.patellaTop.clone().sub(this.O);
    this.E = this.O.clone().addScaledVector(d.clone().normalize(), Math.min(d.length(), BLEND_ZONE / Math.max(0.2, d.clone().normalize().dot(a))));
    this.d0 = this.O.distanceTo(this.E);
    this.w = rf;
  }

  // the rectus femoris' change in length at the hip, as a share of its belly (lengthBelly)
  stretch(lengthBelly) {
    if (this.rig.isRest()) return 0;
    // (with the thigh rotated, as if it weren't: the rectus femoris hardly rotates it, and the
    // chord to the end of the stretch would change with the rotation: HIP_ROT_ARMS)
    const DF = this.rig.femur.matrixWorld.clone().multiply(this.femurRestInv);
    const U = this.rig.rotUndo();
    if (U) DF.premultiply(U);
    return (this.O.distanceTo(this.E.clone().applyMatrix4(DF)) - this.d0) / Math.max(0.05, lengthBelly);
  }

  // arr: the vertices in the world, as if the rectus femoris rode on the femur at the hip
  apply(arr) {
    if (this.rig.isRest()) return;
    const DFi = this.rig.femur.matrixWorld.clone().multiply(this.femurRestInv).invert().elements;
    const C = this.C, e = DFi;
    for (let i = 0, n = this.b.length; i < n; i++) {
      const b = this.b[i];
      if (b <= 0) continue;
      const x = arr[3 * i], y = arr[3 * i + 1], z = arr[3 * i + 2];
      // where it would be with the hip at rest
      const bx = e[0] * x + e[4] * y + e[8] * z + e[12], by = e[1] * x + e[5] * y + e[9] * z + e[13], bz = e[2] * x + e[6] * y + e[10] * z + e[14];
      let px = x + b * (bx - x), py = y + b * (by - y), pz = z + b * (bz - z);
      const r0 = this.r0[i], keep = 1 - smooth(0.06, 0.09, r0);
      if (keep > 0) {
        const vx = px - C.x, vy = py - C.y, vz = pz - C.z, r = Math.hypot(vx, vy, vz);
        if (r < r0 && r > 1e-6) { const m = (keep * (r0 - r)) / r; px += vx * m; py += vy * m; pz += vz * m; }
      }
      arr[3 * i] = px; arr[3 * i + 1] = py; arr[3 * i + 2] = pz;
    }
  }
}
