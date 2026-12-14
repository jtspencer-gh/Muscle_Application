import * as THREE from 'three';

// Joint rig of the arm, and how a muscle that crosses a moving joint changes shape.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
//
// The rig
// -------
// Bones turn about their pivots, but the elbow and the forearm turn about fitted axes
// (models/joint_axes.json), so the rig adds two nodes per arm and hangs the bones on them:
//   Humerus ─ Elbow hinge (on the elbow axis) ─ Ulna
//                                            └─ Forearm rotation (on the radial head to ulnar head axis) ─ Radius
//                                                 └─ Wrist flexion ─ Wrist deviation (both at the head of the capitate) ─ hand
// The bones keep their world position when they are hung there, so the rest pose is unchanged.
// The hand (the scaphoid and the lunate, and every bone hung below them) turns at the wrist as
// one piece, about the head of the capitate, where the wrist's axes of flexion and deviation
// cross. Its flexion axis runs across the hand, from the base of the index finger's metacarpal
// to the little finger's, at right angles to the forearm; its deviation axis runs from the
// palm to the back of the hand, at right angles to both.
//
// The pose of one arm, in degrees:
//   elbow   elbow flexion (0 = straight; the source skeleton stands with its elbows bent about
//           12 degrees, which is the rest pose, rig.restPose)
//   pron    forearm pronation counted from full supination (0 = the anatomical position, palm forward;
//           90 = mid-way, thumb forward; 180 = full pronation, palm back)
//   flex    wrist flexion (palm toward the forearm); negative is extension
//   dev     wrist ulnar deviation (little finger toward the forearm); negative is radial deviation
//
// How a muscle changes shape
// --------------------------
// Each muscle that pulls between two bones that can move apart has a line of action from its
// origin (the centre of the part that lies on the origin bone) to its insertion (the same on
// the insertion bone). At load every vertex is stored relative to that line: how far along it
// (u) and its offset across it. When the bones move:
//   * The line becomes a smooth curve from the moved origin to the moved insertion, that
//     leaves each end along that bone's own turn of the rest line, for as far as the muscle
//     lies on that side of the elbow. The brachioradialis, which lies mostly along the radius,
//     curls round the front of the bent elbow; the biceps leaves the radius at once and
//     bowstrings across it. At rest the curve is the straight rest line.
//   * Tendons keep their length; the fleshy belly takes up all of the change in length.
//   * Each cross-section is carried along the curve with a frame that starts as the origin
//     bone's and is turned about the curve to end as the insertion bone's, so a muscle that
//     crosses the forearm's turning axis winds and unwinds. Beyond its ends, the muscle rides
//     rigidly on the end's bone.
//   * A working muscle's belly thickens as it shortens (muscle keeps its volume) and a little
//     with the effort itself. The growth is about the deep side of each cross-section (the side
//     toward the bone), so the belly rises away from the bone instead of sinking into it.
//     A resting muscle that is shortened goes slack and keeps its thickness; one that is
//     stretched thins a little.
//   * A muscle that crosses the wrist bends round it with the hand: its curve is first found as if
//     the wrist were straight, and then the stretch of the curve within 2 cm of the wrist (the
//     length of the carpus that the tendons pass over) turns with the hand by degrees, about
//     the head of the capitate. So the tendons keep their distance from the wrist's centre and
//     wrap round it, as the retinacula hold them, instead of cutting across the bend; those on
//     the outside of the bend lengthen and those on the inside shorten, and the belly takes it.
//   * The pronator quadratus and the supinator only wind round the forearm's turning axis: each
//     point turns about the axis by how much nearer it lies to the radius than to the ulna.
// With the bones at rest and the muscle at rest, the shape is exactly the source mesh.

const DEG = Math.PI / 180;
const WRIST_ZONE = 0.02;      // half the length of the stretch of a tendon that bends round the wrist
const SHOULDER_ZONE = 0.05;   // how far down the humerus a muscle from the scapula bends round its head
const HEAD_CLEAR = 0.03;      // how far from the centre of the humeral head such a muscle's line keeps

// The bones each muscle that crosses the elbow or the forearm joints pulls between. Only
// these change shape; every other muscle rides rigidly on its bone. 'wrap' marks the two
// muscles that only wind round the forearm's turning axis between the ulna and the radius.
// 'digits' marks the muscles whose tendons run on into the fingers or the thumb: their line of
// action ends at one bone of the hand, and their slips in the digits bend with the digits'
// joints (DigitSlips).
export const ATTACHMENTS = {
  biceps_brachii: ['Scapula', 'Radius'],
  brachialis: ['Humerus', 'Ulna'],
  triceps_brachii: ['Scapula', 'Ulna'],
  pronator_teres: ['Humerus', 'Radius'],
  flexor_carpi_radialis: ['Humerus', 'Second metacarpal bone'],
  palmaris_longus: ['Humerus', 'Third metacarpal bone'],
  flexor_digitorum_superficialis: ['Humerus', 'Third metacarpal bone', 'digits'],
  flexor_carpi_ulnaris: ['Humerus', 'Pisiform bone'],
  flexor_digitorum_profundus: ['Ulna', 'Third metacarpal bone', 'digits'],
  flexor_pollicis_longus: ['Radius', 'First metacarpal bone', 'digits'],
  pronator_quadratus: ['Ulna', 'Radius', 'wrap'],
  brachioradialis: ['Humerus', 'Radius'],
  extensor_carpi_radialis_longus: ['Humerus', 'Second metacarpal bone'],
  extensor_carpi_radialis_brevis: ['Humerus', 'Third metacarpal bone'],
  anconeus: ['Humerus', 'Ulna'],
  extensor_digitorum: ['Humerus', 'Third metacarpal bone', 'digits'],
  extensor_digiti_minimi: ['Humerus', 'Fifth metacarpal bone', 'digits'],
  extensor_carpi_ulnaris: ['Humerus', 'Fifth metacarpal bone'],
  supinator: ['Ulna', 'Radius', 'wrap'],
  abductor_pollicis_longus: ['Ulna', 'First metacarpal bone', 'digits'],
  extensor_pollicis_brevis: ['Radius', 'First metacarpal bone', 'digits'],
  extensor_pollicis_longus: ['Ulna', 'First metacarpal bone', 'digits'],
  extensor_indicis: ['Ulna', 'Second metacarpal bone', 'digits'],
};


const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function rotAbout(point, axis, angle) {
  return new THREE.Matrix4().makeTranslation(point.x, point.y, point.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(axis, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-point.x, -point.y, -point.z));
}

// ------------------------------------------------------------------ the rig of one arm
export class ArmRig {
  constructor(side, axes, bones, root, hand) {
    this.side = side;
    const mx = side === 'right' ? 1 : -1;   // the axes are stored for the right arm
    const v = (a) => new THREE.Vector3(a[0] * mx, a[1], a[2]);
    this.shoulder = v(axes.shoulder_centre);
    this.elbowPoint = v(axes.elbow_point);
    this.elbowAxis = v(axes.elbow_axis).normalize();
    this.forearmPoint = v(axes.forearm_point);
    this.forearmAxis = v(axes.forearm_axis).normalize();
    this.ulnarHead = v(axes.ulnar_head);
    const s = side === 'right' ? 'r' : 'l';
    this.humerus = bones.get(`Humerus.${s}`);
    const ulna = bones.get(`Ulna.${s}`);
    const radius = bones.get(`Radius.${s}`);
    root.updateMatrixWorld(true);
    const local = (obj, world) => obj.worldToLocal(world.clone());
    this.elbow = new THREE.Object3D();
    this.elbow.name = `Elbow hinge.${s}`;
    this.elbow.position.copy(local(this.humerus, this.elbowPoint));
    this.humerus.add(this.elbow);
    this.elbow.updateMatrixWorld(true);
    this.forearm = new THREE.Object3D();
    this.forearm.name = `Forearm rotation.${s}`;
    this.forearm.position.copy(local(this.elbow, this.forearmPoint));
    this.elbow.add(this.forearm);
    this.elbow.updateMatrixWorld(true);
    this.elbow.attach(ulna);       // attach() keeps the world position
    this.forearm.attach(radius);
    this.radius = radius;
    // The wrist: at the head of the capitate (its contact with the lunate), with the axes from
    // the hand's own bones (see above).
    const at = (id) => bones.get(`${id}.${s}`).getWorldPosition(new THREE.Vector3());
    this.wristPoint = at('Capitate bone');
    this.handTip = at('Proximal phalanx of third finger of hand');   // head of the third metacarpal
    const down = this.forearmAxis.clone().multiplyScalar(this.forearmAxis.y > 0 ? -1 : 1);   // toward the hand
    this.forearmDown = down;
    const across = at('Fifth metacarpal bone').sub(at('Second metacarpal bone'));
    this.flexAxis = across.addScaledVector(down, -across.dot(down)).normalize();
    this.devAxis = down.clone().cross(this.flexAxis).normalize();
    this.wristFlex = new THREE.Object3D();
    this.wristFlex.name = `Wrist flexion.${s}`;
    this.wristFlex.position.copy(local(this.forearm, this.wristPoint));
    this.forearm.add(this.wristFlex);
    this.wristDev = new THREE.Object3D();
    this.wristDev.name = `Wrist deviation.${s}`;
    this.wristFlex.add(this.wristDev);
    root.updateMatrixWorld(true);
    this.wristDev.attach(bones.get(`Scaphoid bone.${s}`));
    this.wristDev.attach(bones.get(`Lunate bone.${s}`));
    // Rotation signs from the anatomy rather than from the axes' directions: flexion brings
    // the forearm forward (+Z); pronation swings the lateral side of the forearm forward.
    const below = this.elbowPoint.clone().add(new THREE.Vector3(0, -0.1, 0)).applyMatrix4(rotAbout(this.elbowPoint, this.elbowAxis, 0.5));
    this.sgnE = below.z > this.elbowPoint.z ? 1 : -1;
    const lateral = new THREE.Vector3(side === 'right' ? -1 : 1, 0, 0);
    const p0 = this.forearmPoint.clone().addScaledVector(this.forearmAxis, 0.18).addScaledVector(lateral, 0.02);
    const p1 = p0.clone().applyMatrix4(rotAbout(this.forearmPoint, this.forearmAxis, 0.3));
    this.sgnP = p1.z > p0.z ? 1 : -1;
    // Wrist flexion brings the fingers forward (the palm faces forward at rest); ulnar
    // deviation brings them toward the body's midline.
    const tip = this.wristPoint.clone().addScaledVector(down, 0.08);
    this.sgnF = tip.clone().applyMatrix4(rotAbout(this.wristPoint, this.flexAxis, 0.3)).z > tip.z ? 1 : -1;
    const medial = side === 'right' ? 1 : -1;
    this.sgnD = (tip.clone().applyMatrix4(rotAbout(this.wristPoint, this.devAxis, 0.3)).x - tip.x) * medial > 0 ? 1 : -1;
    // The source skeleton's elbow isn't quite straight: measure how far it is bent (the angle
    // between the humerus and the forearm, about the elbow axis), so the pose gives the true
    // angle and the movement can start from a straight elbow.
    const h = this.elbowPoint.clone().sub(this.shoulder), f = this.ulnarHead.clone().sub(this.elbowPoint);
    h.addScaledVector(this.elbowAxis, -h.dot(this.elbowAxis));
    f.addScaledVector(this.elbowAxis, -f.dot(this.elbowAxis));
    this.restElbow = Math.round(10 * this.sgnE * Math.atan2(h.clone().cross(f).dot(this.elbowAxis), h.dot(f)) / DEG) / 10;
    root.updateMatrixWorld(true);
    this.handRestInv = this.wristDev.matrixWorld.clone().invert();
    const rest = { elbow: this.restElbow, pron: 0, flex: 0, dev: 0 };
    this.setUpHand(hand, bones, root, v, s, rest);
    this.restPose = Object.freeze(rest);
    this.pose = { ...this.restPose };
    this.version = 0;
  }

  // The fingers and the thumb: a joint node on each fitted axis (models/joint_axes.json, "hand"),
  // between the bone nearer the wrist and the one beyond it, which hangs on the node. Each
  // finger turns at its MCP, PIP and DIP joints; the thumb at its CMC joint (abduction) and its
  // IP joint. A positive turn brings the farther bone the way the joint's `toward` points (the
  // palm for the fingers and for thumb abduction, the thumb's own palmar side at its IP joint).
  // Like the elbow, the source skeleton's fingers are a little bent: each joint's rest angle is
  // measured between the long axes of its two bones, so the pose gives true angles.
  setUpHand(hand, bones, root, v, s, rest) {
    this.handJoints = [];
    this.digits = [];
    if (!hand) return;
    const at = (bone) => bone.getWorldPosition(new THREE.Vector3());
    const farthest = (bone, from) => {
      const pos = bone.geometry.attributes.position, p = new THREE.Vector3(), best = new THREE.Vector3();
      let bd = -1;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(bone.matrixWorld);
        const d = p.distanceToSquared(from);
        if (d > bd) { bd = d; best.copy(p); }
      }
      return best;
    };
    const byKey = {};
    for (const [key, j] of Object.entries(hand.joints)) {
      const near = bones.get(`${j.near}.${s}`), far = bones.get(`${j.far}.${s}`);
      if (!near || !far) continue;
      root.updateMatrixWorld(true);
      const point = v(j.point), axis = v(j.axis).normalize(), toward = v(j.toward).normalize();
      const node = new THREE.Object3D();
      node.name = `${key} joint.${s}`;
      node.position.copy(near.worldToLocal(point.clone()));
      near.add(node);
      root.updateMatrixWorld(true);
      node.attach(far);
      const c = new THREE.Box3().setFromObject(far).getCenter(new THREE.Vector3());
      const moved = c.clone().applyMatrix4(rotAbout(point, axis, 0.3)).sub(c);
      const sgn = moved.dot(toward) > 0 ? 1 : -1;
      byKey[key] = { key: key.toLowerCase(), node, point, axis, toward, sgn, near, far };
      this.handJoints.push(byKey[key]);
    }
    root.updateMatrixWorld(true);
    // the digits, each a chain of joints along a line from the wrist to the fingertip; the line
    // also carries the tendons that bend round those joints (see DigitSlips)
    const chain = (id, keys, start) => {
      const joints = keys.map((k) => byKey[k]);
      if (joints.some((j) => !j)) return;
      const last = joints[joints.length - 1];
      const tip = farthest(last.far, last.point);
      this.digits.push({ id, joints, line: [start, ...joints.map((j) => j.point), tip] });
    };
    for (const f of [2, 3, 4, 5]) chain(`finger${f}`, [`MCP${f}`, `PIP${f}`, `DIP${f}`], at(byKey[`MCP${f}`].near));
    // the thumb's line starts 2.5 cm back from its CMC joint along the first metacarpal, over the
    // carpus where its tendons run
    if (byKey.CMC1 && byKey.IP1) {
      const cmc = byKey.CMC1, ip = byKey.IP1;
      const back = cmc.point.clone().sub(at(ip.near)).normalize();
      const start = cmc.point.clone().addScaledVector(back, 0.025);
      const joints = [cmc, ip];
      const tip = farthest(ip.far, ip.point);
      this.digits.push({ id: 'thumb', joints, line: [start, cmc.point, at(ip.near), ip.point, tip] });
    }
    // rest angles: between the long axes of the two bones, about the joint's axis; for thumb
    // abduction, the first metacarpal's angle out of the plane of the palm
    for (const d of this.digits) {
      const pts = d.line;
      d.joints.forEach((j) => {
        const i = pts.indexOf(j.point);
        const a = pts[i].clone().sub(pts[i - 1]), b = pts[i + 1].clone().sub(pts[i]);
        a.addScaledVector(j.axis, -a.dot(j.axis));
        b.addScaledVector(j.axis, -b.dot(j.axis));
        // thumb abduction: how far the first metacarpal stands out of the plane of the palm
        j.rest = j.key === 'cmc1'
          ? Math.round(10 * Math.asin(b.normalize().dot(j.toward)) / DEG) / 10
          : Math.round(10 * j.sgn * Math.atan2(a.clone().cross(b).dot(j.axis), a.dot(b)) / DEG) / 10;
        rest[j.key] = j.rest;
      });
    }
  }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    let same = true;
    for (const k of Object.keys(p)) if (p[k] !== this.pose[k]) { same = false; break; }
    if (same) return false;
    this.pose = p;
    this.elbow.quaternion.setFromAxisAngle(this.elbowAxis, this.sgnE * (p.elbow - this.restElbow) * DEG);
    this.forearm.quaternion.setFromAxisAngle(this.forearmAxis, this.sgnP * p.pron * DEG);
    this.wristFlex.quaternion.setFromAxisAngle(this.flexAxis, this.sgnF * p.flex * DEG);
    this.wristDev.quaternion.setFromAxisAngle(this.devAxis, this.sgnD * p.dev * DEG);
    for (const j of this.handJoints) j.node.quaternion.setFromAxisAngle(j.axis, this.turn(j));
    this.version++;
    return true;
  }

  // the joint a muscle's path bends round (see MuscleDeformer); the leg's rig gives its knee
  get hingePoint() { return this.elbowPoint; }

  // a hand joint's turn from rest, in radians, about its axis
  turn(j) { return j.sgn * (this.pose[j.key] - j.rest) * DEG; }

  isRest() {
    for (const k of Object.keys(this.restPose)) if (this.pose[k] !== this.restPose[k]) return false;
    return true;
  }

  // How the hand (everything beyond the wrist) has moved from rest, as a world matrix.
  handDelta() { return this.wristDev.matrixWorld.clone().multiply(this.handRestInv); }

  // Whether a muscle from originBone to insertBone crosses the wrist.
  crossesWrist(originBone, insertBone) {
    return isAncestor(this.wristFlex, insertBone) && !isAncestor(this.wristFlex, originBone);
  }

  // The joints between two bones (the origin bone is the nearer the body), each as the world
  // axis it turns about now and the signed angle it has turned through, for following the
  // wind of a muscle round the forearm past half a turn.
  jointsBetween(originBone, insertBone) {
    const out = [];
    for (const [node, axis, point, angle] of [
      [this.elbow, this.elbowAxis, this.elbowPoint, this.sgnE * (this.pose.elbow - this.restElbow) * DEG],
      [this.forearm, this.forearmAxis, this.forearmPoint, this.sgnP * this.pose.pron * DEG],
      [this.wristFlex, this.flexAxis, this.wristPoint, this.sgnF * this.pose.flex * DEG],
      [this.wristDev, this.devAxis, this.wristPoint, this.sgnD * this.pose.dev * DEG],
    ]) {
      if (!isAncestor(node, insertBone) || isAncestor(node, originBone)) continue;
      const w = axis.clone().transformDirection(node.parent.matrixWorld);
      out.push([w, angle, node.getWorldPosition(new THREE.Vector3())]);
    }
    return out;
  }

  // The bones' long axes at rest, to tell which side of a muscle faces the bone.
  limbSegments() {
    return [[this.shoulder, this.elbowPoint], [this.elbowPoint, this.ulnarHead], [this.wristPoint, this.handTip]];
  }
}

export function isAncestor(node, obj) {
  for (let o = obj; o; o = o.parent) if (o === node) return true;
  return false;
}

// ------------------------------------------------------------------ tendons in the fingers
// A muscle whose tendons run on into the fingers or the thumb (the long flexors and extensors of
// the digits) has, beyond the wrist, one slip per digit it reaches. Each slip has a centreline
// (the middle of the tendon, every 2 mm along the digit's line from the wrist to its tip) and
// each of its vertices is stored as an arc length along that centreline and an offset across it.
// When the digit's joints turn:
//   * The centreline is carried with the bones. Where it runs on the outside of a bend (the
//     extensors over the knuckles as the fingers flex) it wraps round the joint, keeping its
//     distance from the joint's axis, over 5 mm each side of the joint or 0.8 times that
//     distance if more (as far as the next joint allows). Where it runs on the
//     inside (the flexors), it takes a smooth short cut across the bend instead of folding, over
//     up to 1.6 times its distance from the axis each side, as the pulleys of the tendon sheath
//     hold it.
//   * The tendon keeps its length and slides: its end stays on the bone it inserts on, and the
//     slip's length change, the tendon's excursion, is taken up proximally, mostly in the palm
//     (where the tendon is a plain cord) and by the belly in the forearm, which shortens (and,
//     working, thickens) for the flexors and is drawn out for the extensors (MuscleDeformer).
//   * Each cross-section turns with the bones it lies on.
// A vertex near more than one slip (where the slips of one muscle part in the palm) follows each
// in proportion to how near it is, so they part without a seam.
const BIN = 0.002;   // spacing of the centreline samples
const DZ = 0.005;    // half the stretch a tendon wraps over, on the outside of a bend (at least)
const NEAR = 0.025;  // vertices further than this from every digit's line are not in a slip
const TOE_SMOOTHING = 16;   // the toes' centrelines: about 6 mm either way

function lineProjector(line) {
  const A = [0];
  for (let k = 1; k < line.length; k++) A.push(A[k - 1] + line[k].distanceTo(line[k - 1]));
  const seg = new THREE.Vector3(), q = new THREE.Vector3();
  const project = (p) => {
    let bd = Infinity, bt = 0;
    for (let k = 0; k + 1 < line.length; k++) {
      seg.subVectors(line[k + 1], line[k]);
      const len = seg.length();
      let u = q.subVectors(p, line[k]).dot(seg) / (len * len);
      if (k > 0 || u > 0) u = Math.min(1, Math.max(0, u));   // before the start: negative
      const d = q.copy(line[k]).addScaledVector(seg, u).distanceTo(p);
      if (d < bd) { bd = d; bt = A[k] + u * len; }
    }
    return { t: bt, dist: bd };
  };
  return { A, project };
}

// index and fraction of t within ascending samples x (extrapolating past the ends)
function locate(x, t) {
  const n = x.length;
  if (t <= x[0]) return [0, (t - x[0]) / Math.max(1e-9, x[1] - x[0])];
  if (t >= x[n - 1]) return [n - 2, 1 + (t - x[n - 1]) / Math.max(1e-9, x[n - 1] - x[n - 2])];
  let lo = 0, hi = n - 2;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (x[mid] <= t) lo = mid; else hi = mid - 1; }
  return [lo, (t - x[lo]) / Math.max(1e-9, x[lo + 1] - x[lo])];
}

const lerp3 = (A, j, f, out) => out.set(
  A[3 * j] + f * (A[3 * j + 3] - A[3 * j]), A[3 * j + 1] + f * (A[3 * j + 4] - A[3 * j + 1]), A[3 * j + 2] + f * (A[3 * j + 5] - A[3 * j + 2]));

export class DigitSlips {
  // smoothing: how many times the centreline is smoothed. The toes' tendons have fewer vertices
  // to each 2 mm than the fingers', so their centrelines are smoothed more (TOE_SMOOTHING).
  // index: the mesh's triangles, to tell which digit each vertex's tendon goes to by following
  // the tendon along the surface (the toes': see below); without it, by the nearest digit's line.
  constructor(P, rig, smoothing = 2, index = null) {
    this.rig = rig;
    this.slips = [];
    const n = P.length / 3;
    const digits = rig.digits || [];
    if (!digits.length) return;
    const proj = digits.map((d) => lineProjector(d.line));
    const p = new THREE.Vector3();
    const T = digits.map(() => new Float32Array(n));
    const D = digits.map(() => new Float32Array(n));
    const best = new Int8Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      p.fromArray(P, 3 * i);
      let bd = NEAR;
      digits.forEach((d, c) => {
        const r = proj[c].project(p);
        T[c][i] = r.t; D[c][i] = r.dist;
        if (r.t > 0 && r.dist < bd) { bd = r.dist; best[i] = c; }
      });
    }
    // The toes' tendons fan out across the top and the sole of the foot from where they part, so
    // near their bases a tendon can lie nearer another toe's line than its own. With the mesh,
    // each vertex goes instead with the digit whose tendon it reaches first along the surface,
    // from the stretch of each slip over and beyond its first joint, where the tendons lie along
    // their own toes.
    if (index) {
      const adj = Array.from({ length: n }, () => []);
      for (let k = 0; k < index.length; k += 3) {
        for (const [a, b] of [[index[k], index[k + 1]], [index[k + 1], index[k + 2]], [index[k + 2], index[k]]]) {
          if (best[a] < 0 || best[b] < 0) continue;
          const w = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
          adj[a].push(b, w); adj[b].push(a, w);
        }
      }
      const dist = new Float64Array(n).fill(Infinity), lab = new Int8Array(n).fill(-1), done = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const c = best[i];
        if (c < 0) continue;
        const d = digits[c], j0 = d.joints[0];
        const t0 = proj[c].A[d.line.indexOf(j0.point)];
        if (T[c][i] > t0 - 0.005) { dist[i] = 0; lab[i] = c; }
      }
      for (;;) {
        let a = -1, bd = Infinity;
        for (let i = 0; i < n; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; a = i; }
        if (a < 0) break;
        done[a] = 1;
        const nb = adj[a];
        for (let k = 0; k < nb.length; k += 2) {
          const b = nb[k], d = dist[a] + nb[k + 1];
          if (d < dist[b]) { dist[b] = d; lab[b] = lab[a]; }
        }
      }
      for (let i = 0; i < n; i++) if (lab[i] >= 0 && T[lab[i]][i] > 0) best[i] = lab[i];
    }
    digits.forEach((d, c) => {
      const own = [];
      let tEnd = 0;
      for (let i = 0; i < n; i++) if (best[i] === c) { own.push(i); tEnd = Math.max(tEnd, T[c][i]); }
      if (own.length < 8) return;
      const A = proj[c].A;
      // the joints it crosses (or reaches into, like the abductor pollicis longus at the base of
      // the thumb's metacarpal)
      const joints = d.joints.map((j) => ({ j, t: A[d.line.indexOf(j.point)] })).filter((x) => tEnd > x.t - 0.002);
      if (!joints.length) return;
      // centreline: the middle of each 2 mm of the slip
      const K = Math.max(2, Math.ceil(tEnd / BIN));
      const cen = Array.from({ length: K }, () => new THREE.Vector3());
      const cnt = new Float64Array(K);
      for (const i of own) {
        const k = Math.min(K - 1, Math.floor(T[c][i] / BIN));
        cen[k].x += P[3 * i]; cen[k].y += P[3 * i + 1]; cen[k].z += P[3 * i + 2]; cnt[k]++;
      }
      for (let k = 0; k < K; k++) if (cnt[k]) cen[k].divideScalar(cnt[k]);
      fillGaps(new Float64Array(K), cnt, cen);
      for (let r = 0; r < smoothing; r++) smoothVecs(cen);
      const tk = Float64Array.from({ length: K }, (_, k) => (k + 0.5) * BIN);
      const C = new Float64Array(3 * K), Tg = new Float64Array(3 * K), len = new Float64Array(K);
      cen.forEach((v, k) => v.toArray(C, 3 * k));
      for (let k = 1; k < K; k++) len[k] = len[k - 1] + cen[k].distanceTo(cen[k - 1]);
      const tg = new THREE.Vector3();
      for (let k = 0; k < K; k++) {
        tg.subVectors(cen[Math.min(K - 1, k + 1)], cen[Math.max(0, k - 1)]).normalize().toArray(Tg, 3 * k);
      }
      // frames carried along the rest centreline, starting square to the world
      const Q = [];
      let q = new THREE.Quaternion();
      const ta = new THREE.Vector3(), tb = new THREE.Vector3();
      for (let k = 0; k < K; k++) {
        if (k) q = new THREE.Quaternion().setFromUnitVectors(ta.fromArray(Tg, 3 * k - 3), tb.fromArray(Tg, 3 * k)).multiply(q);
        Q.push(q.clone());
      }
      const Qm = Q.map((x) => new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(x)).elements.slice());
      // each joint: which side of it the slip runs on, how far from its axis, and the stretch it bends over
      const at = (t, out) => { const [j, f] = locate(tk, t); return lerp3(C, j, f, out); };
      const js = joints.map(({ j, t }, m) => {
        const off = at(t, new THREE.Vector3()).sub(j.point);
        off.addScaledVector(j.axis, -off.dot(j.axis));
        const prev = m ? joints[m - 1].t : 0, next = m + 1 < joints.length ? joints[m + 1].t : Infinity;
        const room = 0.45 * Math.min(t - prev, next - t);
        const z = Math.min(Math.max(DZ, 0.8 * off.length()), room);
        return { joint: j, t, side: off.dot(j.toward) > 0 ? 1 : -1, z, W: Math.max(z, Math.min(1.6 * off.length(), room)) };
      });
      // where the slide is taken up: mostly before the first joint's stretch (the palm)
      const sB = js[0].t - js[0].W;
      const G = new Float64Array(K);
      for (let k = 1; k < K; k++) G[k] = G[k - 1] + (tk[k] < sB ? 1 : 0.1) * (len[k] - len[k - 1]);
      for (let k = 1; k < K; k++) G[k] /= G[K - 1];
      // the vertices near this slip
      const verts = [];
      const v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        if (T[c][i] <= 0 || D[c][i] > NEAR) continue;
        const [j, f] = locate(tk, T[c][i]);
        const s0 = len[j] + f * (len[j + 1] - len[j]);
        lerp3(C, j, f, v);
        verts.push({ i, s0, d: v.distanceTo(p.fromArray(P, 3 * i)) });
      }
      this.slips.push({ digit: d.id, joints: js, K, tk, C, Tg, len, Qm, G, tEnd, own: own.length, verts });
    });
    if (!this.slips.length) return;
    // per vertex: the slips it follows, with weights, its arc length and its offset in the slip's frame
    const near = new Map();
    for (const [c, sl] of this.slips.entries()) for (const x of sl.verts) {
      if (!near.has(x.i)) near.set(x.i, []);
      near.get(x.i).push([c, x.s0, x.d]);
    }
    this.vi = []; this.vw = [];
    const off = new THREE.Vector3(), cen = new THREE.Vector3(), tg = new THREE.Vector3();
    for (const [i, list] of near) {
      const dmin = Math.min(...list.map((x) => x[2]));
      const fade = 1 - smooth(0.008, 0.02, dmin);
      if (fade <= 0) continue;
      const keep = list.filter((x) => x[2] < dmin + 0.004).map((x) => [...x, Math.exp(-(((x[2] - dmin) / 0.0015) ** 2))]);
      const tot = keep.reduce((a, x) => a + x[3], 0);
      const ws = [];
      for (const [c, s0, , w] of keep) {
        const sl = this.slips[c];
        const [j, f] = locate(sl.len, s0);
        const jj = Math.min(sl.K - 2, j), ff = Math.min(1, Math.max(0, f));
        lerp3(sl.C, jj, ff, cen);
        if (s0 < 0) cen.addScaledVector(tg.fromArray(sl.Tg, 0), s0);
        else if (s0 > sl.len[sl.K - 1]) cen.addScaledVector(tg.fromArray(sl.Tg, 3 * (sl.K - 1)), s0 - sl.len[sl.K - 1]);
        off.fromArray(P, 3 * i).sub(cen);
        // into the frame at s0 (transpose of the rest frame)
        const A = sl.Qm[jj], B = sl.Qm[jj + 1], m = 1 - ff;
        const R = A.map((a, e) => m * a + ff * B[e]);
        ws.push({ c, w: (fade * w) / tot, s0, ox: R[0] * off.x + R[1] * off.y + R[2] * off.z, oy: R[3] * off.x + R[4] * off.y + R[5] * off.z, oz: R[6] * off.x + R[7] * off.y + R[8] * off.z });
      }
      this.vi.push(i); this.vw.push(ws);
    }
    for (const sl of this.slips) delete sl.verts;
  }

  get active() { return this.slips.length > 0; }

  // Shape the slips for the hand's pose. Returns the mean change in the slips' length (the
  // tendon's excursion; negative when the fingers' joints have shortened it).
  pose() {
    const rig = this.rig;
    let sum = 0, wsum = 0;
    const m4 = new THREE.Matrix4(), M = new THREE.Matrix4(), v = new THREE.Vector3(), t3 = new THREE.Vector3();
    for (const sl of this.slips) {
      const th = sl.joints.map((x) => rig.turn(x.joint));
      sl.still = th.every((a) => Math.abs(a) < 1e-9);
      sl.delta = 0;
      if (sl.still) { wsum += sl.own; continue; }
      const { K, tk, C, Tg, Qm, joints, tEnd } = sl;
      // the inside of a bend: the side the far bone turns toward (flexion turns toward `toward`)
      const inside = joints.map((x, m) => x.side * Math.sign(th[m] * x.joint.sgn) > 0);
      const lohi = joints.map((x, m) => {
        const h = inside[m] ? x.W : x.z;
        const hi = Math.min(x.t + h, tEnd);
        return [hi - 2 * h, hi];
      });
      const Mt = (t, out) => {
        out.identity();
        joints.forEach((x, m) => {
          const w = smooth(lohi[m][0], lohi[m][1], t);
          if (w > 0) out.multiply(m4.copy(rotAbout(x.joint.point, x.joint.axis, th[m] * w)));
        });
        return out;
      };
      const Cd = new Float64Array(3 * K), Rd = [], Rk = [];
      const rot = new THREE.Matrix3();
      for (let k = 0; k < K; k++) {
        Mt(tk[k], M);
        v.fromArray(C, 3 * k).applyMatrix4(M).toArray(Cd, 3 * k);
        rot.setFromMatrix4(M);
        Rk.push(rot.clone());
      }
      // on the inside of a bend: a smooth short cut between the ends of the stretch
      joints.forEach((x, m) => {
        if (!inside[m] || lohi[m][1] >= tEnd - 1e-6) return;
        const [ta, tb] = lohi[m];
        const ends = [ta, tb].map((t) => {
          const [j, f] = locate(tk, t);
          const r = lerp3(C, j, f, new THREE.Vector3());
          const tr = lerp3(Tg, j, f, new THREE.Vector3()).normalize();
          const Mx = Mt(t, new THREE.Matrix4());
          return { r, tr, d: r.clone().applyMatrix4(Mx), td: tr.clone().transformDirection(Mx) };
        });
        const herm = (a, b, ta_, tb_, u, out) => {
          const mlen = a.distanceTo(b), u2 = u * u, u3 = u2 * u;
          return out.set(0, 0, 0).addScaledVector(a, 2 * u3 - 3 * u2 + 1).addScaledVector(ta_, (u3 - 2 * u2 + u) * mlen)
            .addScaledVector(b, -2 * u3 + 3 * u2).addScaledVector(tb_, (u3 - u2) * mlen);
        };
        const hr = new THREE.Vector3(), hd = new THREE.Vector3();
        for (let k = 0; k < K; k++) {
          if (tk[k] <= ta || tk[k] >= tb) continue;
          const u = (tk[k] - ta) / (tb - ta);
          herm(ends[0].r, ends[1].r, ends[0].tr, ends[1].tr, u, hr);
          herm(ends[0].d, ends[1].d, ends[0].td, ends[1].td, u, hd);
          v.fromArray(C, 3 * k).sub(hr).applyMatrix3(Rk[k]).add(hd).toArray(Cd, 3 * k);
        }
      });
      const lend = new Float64Array(K);
      for (let k = 1; k < K; k++) lend[k] = lend[k - 1] + Math.hypot(Cd[3 * k] - Cd[3 * k - 3], Cd[3 * k + 1] - Cd[3 * k - 2], Cd[3 * k + 2] - Cd[3 * k - 1]);
      for (let k = 0; k < K; k++) Rd.push(Rk[k].clone().multiply(new THREE.Matrix3().fromArray(Qm[k])).elements.slice());
      const Td = new Float64Array(3 * K);
      for (let k = 0; k < K; k++) {
        const a = Math.max(0, k - 1), b = Math.min(K - 1, k + 1);
        t3.set(Cd[3 * b] - Cd[3 * a], Cd[3 * b + 1] - Cd[3 * a + 1], Cd[3 * b + 2] - Cd[3 * a + 2]).normalize().toArray(Td, 3 * k);
      }
      sl.delta = lend[K - 1] - sl.len[K - 1];
      sl.def = { Cd, Rd, Td, lend };
      sum += sl.delta * sl.own; wsum += sl.own;
    }
    return wsum ? sum / wsum : 0;
  }

  // Each slip vertex's move, in the hand's rest frame, written into out[3i..] (added to what is there).
  displace(P, out) {
    const v = new THREE.Vector3(), cen = new THREE.Vector3(), tg = new THREE.Vector3();
    for (let n = 0; n < this.vi.length; n++) {
      const i = this.vi[n];
      let dx = 0, dy = 0, dz = 0;
      for (const x of this.vw[n]) {
        const sl = this.slips[x.c];
        if (sl.still) continue;
        const { Cd, Rd, Td, lend } = sl.def;
        const K = sl.K;
        // the slide: s0 moves by the slip's length change, taken up by G
        const [gj, gf] = locate(sl.len, x.s0);
        const g = x.s0 <= 0 ? 0 : x.s0 >= sl.len[K - 1] ? 1 : sl.G[gj] + gf * (sl.G[gj + 1] - sl.G[gj]);
        const s = x.s0 + sl.delta * g;
        const [j0, f0] = locate(lend, s);
        const j = Math.min(K - 2, j0), f = Math.min(1, Math.max(0, f0));
        lerp3(Cd, j, f, cen);
        if (s < 0) cen.addScaledVector(tg.fromArray(Td, 0), s);
        else if (s > lend[K - 1]) cen.addScaledVector(tg.fromArray(Td, 3 * (K - 1)), s - lend[K - 1]);
        const A = Rd[j], B = Rd[j + 1], m = 1 - f;
        v.set(
          m * (A[0] * x.ox + A[3] * x.oy + A[6] * x.oz) + f * (B[0] * x.ox + B[3] * x.oy + B[6] * x.oz),
          m * (A[1] * x.ox + A[4] * x.oy + A[7] * x.oz) + f * (B[1] * x.ox + B[4] * x.oy + B[7] * x.oz),
          m * (A[2] * x.ox + A[5] * x.oy + A[8] * x.oz) + f * (B[2] * x.ox + B[5] * x.oy + B[8] * x.oz)).add(cen);
        dx += x.w * (v.x - P[3 * i]); dy += x.w * (v.y - P[3 * i + 1]); dz += x.w * (v.z - P[3 * i + 2]);
      }
      out[3 * i] += dx; out[3 * i + 1] += dy; out[3 * i + 2] += dz;
    }
  }
}

// ------------------------------------------------------------------ one side of one muscle
const NB = 48;  // cross-sections along the line of action

function boneWorldPoints(bone, rest, box) {
  const out = [];
  if (!bone || !bone.geometry) return out;
  const pos = bone.geometry.attributes.position;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(rest);
    if (box.containsPoint(p)) out.push(p.x, p.y, p.z);
  }
  return out;
}

// Centre of the part of the muscle that lies on the bone: the vertices within 4 mm of the
// closest approach to the bone.
function contactCentre(P, bonePts) {
  const n = P.length / 3;
  const d = new Float32Array(n);
  let dmin = Infinity;
  for (let i = 0; i < n; i++) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    let best = Infinity;
    for (let j = 0; j < bonePts.length; j += 3) {
      const dx = x - bonePts[j], dy = y - bonePts[j + 1], dz = z - bonePts[j + 2];
      const q = dx * dx + dy * dy + dz * dz;
      if (q < best) best = q;
    }
    d[i] = Math.sqrt(best);
    if (d[i] < dmin) dmin = d[i];
  }
  const c = new THREE.Vector3();
  let w = 0;
  for (let i = 0; i < n; i++) {
    if (d[i] > dmin + 0.004) continue;
    c.x += P[3 * i]; c.y += P[3 * i + 1]; c.z += P[3 * i + 2]; w++;
  }
  return { centre: c.divideScalar(w || 1), gap: dmin, d };
}

const EVERYWHERE = new THREE.Box3(new THREE.Vector3(-1e3, -1e3, -1e3), new THREE.Vector3(1e3, 1e3, 1e3));

// The point of the bone nearest the muscle, as contactCentre gives it.
function nearestOnBone(P, bonePts) {
  let best = Infinity, at = 0;
  for (let i = 0; i < P.length; i += 3) {
    for (let j = 0; j < bonePts.length; j += 3) {
      const dx = P[i] - bonePts[j], dy = P[i + 1] - bonePts[j + 1], dz = P[i + 2] - bonePts[j + 2];
      const q = dx * dx + dy * dy + dz * dz;
      if (q < best) { best = q; at = j; }
    }
  }
  return { centre: new THREE.Vector3(bonePts[at], bonePts[at + 1], bonePts[at + 2]), gap: Math.sqrt(best) };
}

function closestOnSegment(p, a, b) {
  const ab = b.clone().sub(a);
  const t = Math.min(1, Math.max(0, p.clone().sub(a).dot(ab) / ab.lengthSq()));
  return a.clone().addScaledVector(ab, t);
}

const COLORS = {
  belly: new THREE.Color(0xa3323a),
  bellyActive: new THREE.Color(0xf0524a),
  tendon: new THREE.Color(0xe4dccb),
  tendonActive: new THREE.Color(0xfff3dc),
};

export class MuscleDeformer {
  // mesh: the side's mesh (geometry in rest-pose world coordinates, hung on hangBone)
  constructor({ mesh, tendon, hangId, originId, insertId, bones, restWorld, rig, wrap = false, digits = false, beyondId = null, joins = false, shoulder = null, partW = null, hipBlend = null }) {
    this.mesh = mesh;
    this.rig = rig;
    // A muscle from the scapula (the biceps, the triceps' long head) crosses the shoulder joint
    // too: its path is found as if the shoulder were at rest (the origin carried with the
    // humerus), then bent round the head of the humerus (bendAtShoulder). One from the hip bone
    // to the leg (the hamstrings, sartorius, gracilis, tensor fasciae latae) crosses the hip the
    // same way: `shoulder` is then the hip's rig, and the femur is carried and bent round.
    this.shoulder = shoulder && shoulder.crossedBy(originId) ? shoulder : null;
    if (this.shoulder) {
      const hid = shoulder.limb.userData.id;
      this.humerus = bones.get(hid);
      this.humerusRestInv = restWorld.get(hid).clone().invert();
      this.zone = shoulder.zone ?? SHOULDER_ZONE;
      this.clear = shoulder.clear ?? HEAD_CLEAR;
    }
    // The rectus femoris, the one head of the quadriceps that crosses the hip (hip-rig.js, HipBlend)
    this.hipBlend = hipBlend;
    // the parts of a muscle whose heads do different jobs (the biceps' long and short heads, the
    // triceps' long head): part -> weight per vertex
    this.partW = partW;
    this.tendon = tendon;
    this.hang = bones.get(hangId);
    this.hangRestInv = restWorld.get(hangId).clone().invert();
    this.originBone = bones.get(originId);
    this.insertBone = bones.get(insertId);
    this.originRestInv = restWorld.get(originId).clone().invert();
    this.insertRestInv = restWorld.get(insertId).clone().invert();
    // A muscle that crosses the wrist: its curve is found first as if the wrist were straight
    // (the insertion carried with the radius), then bent round the wrist (see bendAtWrist).
    this.crossWrist = rig.crossesWrist(this.originBone, this.insertBone);
    if (this.crossWrist) this.radiusRestInv = restWorld.get(rig.radius.userData.id).clone().invert();
    // A muscle that crosses the knee is bent round it the same way, by the leg's rig (LegRig.bendPath).
    this.kneeBend = rig.bendKind ? rig.bendKind(this.originBone, this.insertBone) : null;
    // And one that crosses the ankle, round the ankle (LegRig.bendAnkle), after the knee if it
    // crosses both.
    this.ankleBend = rig.crossesAnkle ? rig.crossesAnkle(this.originBone, this.insertBone) : false;
    const geo = mesh.geometry;
    this.pos = geo.attributes.position;
    this.rest = new Float32Array(this.pos.array);
    this.colors = geo.attributes.color;
    const P = this.rest, n = P.length / 3;

    // line of action
    const box = new THREE.Box3().setFromBufferAttribute(this.pos).expandByScalar(0.03);
    const oc = contactCentre(P, boneWorldPoints(this.originBone, restWorld.get(originId), box));
    // A muscle whose mesh stops short of its insertion, on a tendon it shares with another
    // ('joins': the soleus, on the calcaneal tendon): its line ends on the point of the insertion
    // bone nearest the muscle.
    const ic = joins ? nearestOnBone(P, boneWorldPoints(this.insertBone, restWorld.get(insertId), EVERYWHERE)) : contactCentre(P, boneWorldPoints(this.insertBone, restWorld.get(insertId), box));
    this.gaps = [oc.gap, ic.gap];
    this.wrap = wrap;
    if (wrap) {
      // how far each vertex goes round with the insertion bone: by how much nearer to it it
      // lies than to the origin bone, eased over the surface
      const w = new Float32Array(n);
      for (let i = 0; i < n; i++) w[i] = oc.d[i] / Math.max(1e-6, oc.d[i] + ic.d[i]);
      this.wrapW = relax(w, geo.index.array, 20);
    }
    this.O = oc.centre;
    this.I = ic.centre;
    this.L = this.O.distanceTo(this.I);
    this.d0 = this.I.clone().sub(this.O).normalize();
    const L = this.L, O = this.O, d0 = this.d0;
    // A muscle whose tendon runs on past the bone it pulls on to another (the quadriceps: its
    // patellar ligament runs from the patella to the tibia): beyond the insertion bone's far end
    // the tendon blends from riding on the insertion bone to riding on that bone, reaching it at
    // the centre of the part that lies on it.
    this.beyond = null;
    if (beyondId) {
      const bc = contactCentre(P, boneWorldPoints(bones.get(beyondId), restWorld.get(beyondId), box));
      const ib = boneWorldPoints(this.insertBone, restWorld.get(insertId), new THREE.Box3(new THREE.Vector3(-1e3, -1e3, -1e3), new THREE.Vector3(1e3, 1e3, 1e3)));
      let uA = -Infinity;
      for (let j = 0; j < ib.length; j += 3) uA = Math.max(uA, (ib[j] - O.x) * d0.x + (ib[j + 1] - O.y) * d0.y + (ib[j + 2] - O.z) * d0.z);
      const uT = bc.centre.clone().sub(O).dot(d0);
      if (uT > uA + 0.005) this.beyond = { bone: bones.get(beyondId), restInv: restWorld.get(beyondId).clone().invert(), uA, uT };
    }

    // per vertex: distance along the line, offset across it
    this.u = new Float32Array(n);
    this.perp = new Float32Array(3 * n);
    const p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      p.fromArray(P, 3 * i).sub(O);
      const u = p.dot(d0);
      this.u[i] = u;
      p.addScaledVector(d0, -u);
      this.perp[3 * i] = p.x; this.perp[3 * i + 1] = p.y; this.perp[3 * i + 2] = p.z;
    }
    // A muscle that crosses the ankle: from where along its line it lies on its insertion bone
    // (within 12 mm of its closest approach: the calcaneal tendon over the back of the
    // calcaneus), as a share of the line, so that stretch turns wholly with the foot.
    this.onInsertion = 1;
    if (this.ankleBend && ic.d) {
      for (let i = 0; i < n; i++) {
        if (ic.d[i] < ic.gap + 0.012 && this.u[i] > 0.5 * L) this.onInsertion = Math.min(this.onInsertion, this.u[i] / L);
      }
    }

    // cross-sections: how much of each is tendon, where its centre is, and its deep side
    const bin = (u) => Math.min(NB - 1, Math.max(0, Math.floor((u / L) * NB)));
    const tf = new Float64Array(NB), cnt = new Float64Array(NB);
    const cen = Array.from({ length: NB }, () => new THREE.Vector3());
    for (let i = 0; i < n; i++) {
      if (this.u[i] < 0 || this.u[i] > L) continue;
      const b = bin(this.u[i]);
      tf[b] += tendon[i] / 255; cnt[b]++;
      cen[b].x += this.perp[3 * i]; cen[b].y += this.perp[3 * i + 1]; cen[b].z += this.perp[3 * i + 2];
    }
    for (let b = 0; b < NB; b++) {
      if (cnt[b]) { tf[b] /= cnt[b]; cen[b].divideScalar(cnt[b]); } else tf[b] = -1;
    }
    fillGaps(tf, cnt, cen);
    if (joins) {
      // beyond the end of the mesh, the shared tendon
      let last = NB - 1;
      while (last > 0 && !cnt[last]) last--;
      for (let b = last + 1; b < NB; b++) tf[b] = 1;
    }
    const deep = cen.map((c, b) => {
      const at = O.clone().addScaledVector(d0, ((b + 0.5) / NB) * L).add(c);
      let best = null, bd = Infinity;
      for (const [a, e] of rig.limbSegments()) {
        const q = closestOnSegment(at, a, e);
        const dd = q.distanceTo(at);
        if (dd < bd) { bd = dd; best = q; }
      }
      const dir = best.sub(at);
      dir.addScaledVector(d0, -dir.dot(d0));
      return dir.lengthSq() > 1e-10 ? dir.normalize() : new THREE.Vector3();
    });
    const rDeep = new Float64Array(NB);
    for (let i = 0; i < n; i++) {
      if (this.u[i] < 0 || this.u[i] > L) continue;
      const b = bin(this.u[i]);
      p.fromArray(this.perp, 3 * i).sub(cen[b]);
      rDeep[b] = Math.max(rDeep[b], p.dot(deep[b]));
    }
    const anchor = cen.map((c, b) => c.clone().addScaledVector(deep[b], rDeep[b]));
    for (let k = 0; k < 3; k++) smoothVecs(anchor);
    // belly share of each cross-section, eased so the thickening has no steps
    const belly = Array.from(tf, (t) => 1 - t);
    for (let k = 0; k < 3; k++) smoothNums(belly);

    // per vertex: the share of tendon and belly from the origin to here (they add up to u),
    // how much it thickens and the vector it thickens along
    const ct = new Float64Array(NB + 1), cb = new Float64Array(NB + 1);
    for (let b = 0; b < NB; b++) {
      ct[b + 1] = ct[b] + (tf[b]) * (L / NB);
      cb[b + 1] = cb[b] + (1 - tf[b]) * (L / NB);
    }
    this.LT = ct[NB]; this.LB = cb[NB];
    this.ct = new Float32Array(n);
    this.cb = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.g = new Float32Array(3 * n);
    const fade = Math.min(0.02, 0.15 * L);   // no thickening right at the attachments
    for (let i = 0; i < n; i++) {
      const u = this.u[i];
      const x = Math.min(NB, Math.max(0, (u / L) * NB));
      const b = Math.min(NB - 1, Math.floor(x)), f = x - b;
      if (u <= 0) { this.ct[i] = 0; this.cb[i] = 0; } else if (u >= L) { this.ct[i] = ct[NB]; this.cb[i] = cb[NB]; } else {
        this.ct[i] = ct[b] + f * (ct[b + 1] - ct[b]);
        this.cb[i] = cb[b] + f * (cb[b + 1] - cb[b]);
      }
      // anchor and belly share, interpolated between cross-section centres
      const xc = Math.min(NB - 1, Math.max(0, x - 0.5));
      const b0 = Math.min(NB - 2, Math.floor(xc)), fc = xc - b0;
      const a = anchor[b0].clone().lerp(anchor[b0 + 1], fc);
      const bel = belly[b0] + fc * (belly[b0 + 1] - belly[b0]);
      this.grow[i] = Math.max(0, bel) * smooth(0, fade, u) * smooth(0, fade, L - u);
      this.g[3 * i] = this.perp[3 * i] - a.x;
      this.g[3 * i + 1] = this.perp[3 * i + 1] - a.y;
      this.g[3 * i + 2] = this.perp[3 * i + 2] - a.z;
    }
    // How far the path leaves each end along its bone before it turns toward the other: the
    // share of the muscle on that side of the elbow (most of the brachioradialis lies along the
    // radius, so it curls round the front of the bent elbow; the biceps leaves the radius at
    // once, so it bowstrings).
    const ue = rig.hingePoint.clone().sub(O).dot(d0);
    let h0 = Math.min(0.6 * L, Math.max(0.05 * L, ue));
    let h1 = Math.min(0.6 * L, Math.max(0.05 * L, L - ue));
    if (h0 + h1 > 0.9 * L) { const k = (0.9 * L) / (h0 + h1); h0 *= k; h1 *= k; }
    this.h0 = h0; this.h1 = h1;
    // tendons that run on into the fingers or the thumb
    this.slips = null;
    this.dt = null;
    if (this.crossWrist && digits) {
      const slips = new DigitSlips(P, rig);
      if (slips.active) {
        this.slips = slips;
        // where the tendon slides: from the end of the belly to the wrist, by the share of that
        // stretch of tendon passed
        let bB = 0;
        while (bB < NB && cb[bB] < 0.98 * cb[NB]) bB++;
        const ctB = ct[bB];
        const uW = Math.min(L, Math.max(0, rig.wristPoint.clone().sub(O).dot(d0) - WRIST_ZONE));
        const xw = (uW / L) * NB, bw = Math.min(NB - 1, Math.floor(xw));
        let ctW = ct[bw] + (xw - bw) * (ct[bw + 1] - ct[bw]);
        if (ctW - ctB < 0.01) ctW = ct[NB];
        this.dt = new Float32Array(n);
        for (let i = 0; i < n; i++) this.dt[i] = this.u[i] >= L ? 1 : Math.min(1, Math.max(0, (this.ct[i] - ctB) / Math.max(1e-3, ctW - ctB)));
      }
    }
    // A muscle that crosses the ankle crosses the subtalar joint too: each part of it turns with
    // the foot below the talus by a share from which bones it lies nearer at rest (the leg's
    // and the talus, or those below the joint; LegRig.subtalarShare). Along its line the share
    // is a share of each cross-section, so the cross-sections turn whole; it only grows toward
    // the insertion, and it reaches all of it at an insertion below the joint (the calcaneus,
    // the cuneiforms, the fifth metatarsal). The tendon beyond the line's end, in the foot,
    // turns by its own share, eased over the surface.
    this.st = null;
    if (this.ankleBend && rig.subtalarShare) {
      const raw = rig.subtalarShare(P, box);
      const sb = new Float64Array(NB), sc = new Float64Array(NB);
      for (let i = 0; i < n; i++) {
        if (this.u[i] < 0 || this.u[i] > L) continue;
        const b = bin(this.u[i]);
        sb[b] += raw[i]; sc[b]++;
      }
      let last = 0;
      for (let b = 0; b < NB; b++) { last = Math.max(last, sc[b] ? sb[b] / sc[b] : last); sb[b] = last; }
      for (let k = 0; k < 3; k++) smoothNums(sb);
      const below = rig.belowSubtalar(this.insertBone);
      const S = 48;   // the path's samples (path())
      const share = new Float64Array(S + 1);
      for (let j = 0; j <= S; j++) {
        const x = Math.min(NB - 1, Math.max(0, (j / S) * NB - 0.5));
        const b0 = Math.min(NB - 2, Math.floor(x));
        share[j] = sb[b0] + (x - b0) * (sb[b0 + 1] - sb[b0]);
        if (below) share[j] = Math.max(share[j], smooth(L - 0.02, L, (j / S) * L));
      }
      share[0] = Math.min(share[0], 0);
      const end = share[S];
      // the tendon beyond the line's end
      const tail = relax(raw, geo.index.array, 10);
      let anyTail = false;
      for (let i = 0; i < n; i++) {
        if (this.u[i] > L) { tail[i] = Math.max(0, tail[i] - end); if (tail[i] > 0.01) anyTail = true; } else tail[i] = 0;
      }
      this.st = { share, tail: anyTail ? tail : null };
      // The subtalar joint's turn changes the length of the tendon's own course, the line through
      // the middles of its cross-sections every 5 mm along the muscle, each part turning by its
      // share: the path, a straight line at rest, would give the moment arm of the line from
      // the origin to the insertion instead, though the tendons in front of the ankle turn down
      // the leg and then along the top of the foot, and those behind the malleoli turn round
      // them. The tendon keeps its length, so the belly takes up the change and the tendon
      // between the belly and the insertion slides by it, as the fingers' tendons do (also for
      // a line that ends on the talus, the tibialis posterior's and the long flexors' of the
      // toes, whose tendons run on into the foot below the joint).
      const pts = [], sh = [];
      let uMin = Infinity, uMax = -Infinity;
      for (let i = 0; i < n; i++) { uMin = Math.min(uMin, this.u[i]); uMax = Math.max(uMax, this.u[i]); }
      for (let a = uMin; a < uMax; a += 0.005) {
        let x = 0, y = 0, z = 0, s = 0, w = 0;
        for (let i = 0; i < n; i++) {
          const ui = this.u[i];
          if (ui < a || ui >= a + 0.005) continue;
          x += P[3 * i]; y += P[3 * i + 1]; z += P[3 * i + 2];
          const xj = (Math.min(L, Math.max(0, ui)) / L) * S, j = Math.min(S - 1, Math.floor(xj));
          s += share[j] + (xj - j) * (share[j + 1] - share[j]) + tail[i];
          w++;
        }
        if (w < 3) continue;
        pts.push(x / w, y / w, z / w); sh.push(s / w);
      }
      // the soleus's course runs on, past its mesh, down the calcaneal tendon to its insertion
      if (joins) { pts.push(this.I.x, this.I.y, this.I.z); sh.push(end); }
      // the shares along the course only grow toward the insertion
      for (let k = 1; k < sh.length; k++) sh[k] = Math.max(sh[k], sh[k - 1]);
      this.st.course = { pts: new Float32Array(pts), share: sh };
      if (!this.dt) {
        let bB = 0;
        while (bB < NB && cb[bB] < 0.98 * cb[NB]) bB++;
        const ctB = ct[bB], ctW = ct[NB];
        this.dt = new Float32Array(n);
        for (let i = 0; i < n; i++) this.dt[i] = this.u[i] >= L ? 1 : Math.min(1, Math.max(0, (this.ct[i] - ctB) / Math.max(1e-3, ctW - ctB)));
      }
    }
    // Tendons that run on into the toes (the long extensors and flexors of the toes): one slip per
    // toe, which bends with the toe's MTP joint, as in the fingers. The tendon slides by the
    // change in the slips' length, and the belly takes it up, as at the subtalar joint (dt).
    if (this.ankleBend && digits && rig.digits && this.dt) {
      const slips = new DigitSlips(P, rig, TOE_SMOOTHING, geo.index.array);
      if (slips.active) this.slips = slips;
    }
    // the shoulder joint's bend: the stretch of the path from the origin to ZONE further down the
    // humerus' long axis turns back with the scapula by degrees (see bendAtShoulder)
    if (this.shoulder) {
      const C = this.shoulder.C.clone(), a = this.shoulder.shaft.clone();
      if (this.rig.side === 'left') { C.x = -C.x; a.x = -a.x; }
      this.shC = C; this.shA = a;
      this.shT0 = O.clone().sub(C).dot(a) + 0.005;
    }
    this.activity = 0;
    this.seen = { version: -1, key: '' };
    this.lengthRatio = 1;
  }

  // per-vertex effort: the parts named in the movement at their effort, the rest at the whole's
  vertexActivity(i, a, parts) {
    if (!this.partW || !parts) return a;
    let v = parts.whole || 0;
    for (const [k, w] of Object.entries(this.partW)) if (parts[k]) v = Math.max(v, w[i] * parts[k]);
    return v;
  }

  // Bend the path round the head of the humerus. It was found with the origin carried with the
  // humerus (DH); the scapula has turned from there by DO * DH^-1, a turn about the centre of
  // the humeral head. Each sample of the path turns back with the scapula by a share that falls
  // from all of it at the origin to none SHOULDER_ZONE further down the humerus' long axis (its
  // frame turns so, too), and the stretch then takes the straight line from the origin (below);
  // the belly takes the change in length.
  bendAtShoulder(path, DO, DH) {
    const G = DO.clone().multiply(DH.clone().invert());
    const qG = new THREE.Quaternion().setFromRotationMatrix(G);
    if (Math.abs(qG.w) > 1 - 1e-12) return;
    const C = this.shC.clone().applyMatrix4(DH);
    const a = this.shA.clone().applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(DH));
    const lo = this.shT0, hi = lo + this.zone;
    const { S, P, T, R, len } = path;
    let jE = 0;
    const q = new THREE.Quaternion(), id = new THREE.Quaternion(), v = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    for (let j = 0; j <= S; j++) {
      const j3 = 3 * j;
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z);
      const w = 1 - smooth(lo, hi, v.dot(a));
      if (w === 0) continue;
      q.copy(id).slerp(qG, w);
      v.applyQuaternion(q);
      P[j3] = C.x + v.x; P[j3 + 1] = C.y + v.y; P[j3 + 2] = C.z + v.z;
      v.fromArray(T, j3).applyQuaternion(q).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(q));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
      if (w > 0) jE = j + 1;
    }
    // Turned by degrees, the stretch sweeps round the joint at its own distance from the centre,
    // which on the inside of a large turn (the triceps' long head with the arm overhead) carries
    // it far off the bone. So it takes the straight line from the origin to the end of the
    // stretch instead, as a tendon pulled taut does, kept outside the head of the humerus (at
    // HEAD_CLEAR from its centre, or its own distance at rest if that is less).
    if (jE > 1 && jE < S) {
      const O = new THREE.Vector3(P[0], P[1], P[2]), E = new THREE.Vector3(P[3 * jE], P[3 * jE + 1], P[3 * jE + 2]);
      for (let j = 1; j < jE; j++) {
        const j3 = 3 * j;
        const r = Math.hypot(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z);
        v.copy(O).lerp(E, j / jE);
        const d = v.distanceTo(C), rmin = Math.min(r, this.clear);
        if (d < rmin) v.sub(C).multiplyScalar(rmin / Math.max(1e-6, d)).add(C);
        P[j3] = v.x; P[j3 + 1] = v.y; P[j3 + 2] = v.z;
      }
      const t0 = new THREE.Vector3(), rq = new THREE.Quaternion();
      for (let j = 0; j < jE; j++) {
        const a = Math.max(0, j - 1), b = j + 1;
        t0.fromArray(T, 3 * j);
        v.set(P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]).normalize().toArray(T, 3 * j);
        // the hip's (realign): the cross-sections turn with the straight line too, so a broad
        // tendon of origin (the hamstrings' on the ischial tuberosity) isn't sheared into blades
        if (this.shoulder.realign) {
          mq.setFromMatrix4(m4.makeRotationFromQuaternion(rq.setFromUnitVectors(t0, v)));
          R[j] = mq.multiply(mr.fromArray(R[j])).elements.slice();
        }
      }
    }
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // Reshape for the current pose of the bones and how hard the muscle works (0 to 1).
  update(activity, parts = null) {
    if (!this.partW) parts = null;
    // every head named, at the same effort (the knee's flexion names both heads of the biceps
    // femoris): the whole muscle works
    if (parts) {
      const ks = Object.keys(this.partW);
      if (ks.length > 1 && ks.every((k) => parts[k] === parts[ks[0]])) parts = null;
    }
    const key = `${activity}|${parts ? JSON.stringify(parts) : ''}`;
    const prox = this.shoulder || (this.hipBlend && this.hipBlend.rig);
    const version = this.rig.version + (prox ? 1e6 * prox.version : 0);
    if (this.seen.version === version && this.seen.key === key) return;
    const recolor = this.seen.key !== key;
    this.seen.version = version;
    this.seen.key = key;
    if (recolor) this.paint(activity, parts);
    const arr = this.pos.array;
    const shoulderMoved = this.shoulder && !this.shoulder.isRest();
    const hipMoved = this.hipBlend && !this.hipBlend.rig.isRest();
    if (this.rig.isRest() && !shoulderMoved && !hipMoved && activity === 0) {
      arr.set(this.rest);
      this.lengthRatio = 1;
      this.finish();
      return;
    }
    let DO = this.originBone.matrixWorld.clone().multiply(this.originRestInv);
    // a muscle that crosses the shoulder: its path as if the shoulder were at rest, bent after
    const DOs = DO;
    const DH = shoulderMoved ? this.humerus.matrixWorld.clone().multiply(this.humerusRestInv) : null;
    if (DH) DO = DH;
    // a muscle that crosses the wrist is carried to the hand; its slips in the digits are shaped after
    const DI = this.crossWrist ? this.rig.handDelta() : this.insertBone.matrixWorld.clone().multiply(this.insertRestInv);
    // the insertion as if the wrist were straight
    // (or the knee straight, or the ankle at rest)
    const DS = this.crossWrist ? this.rig.radius.matrixWorld.clone().multiply(this.radiusRestInv)
      : this.kneeBend ? this.rig.femurDelta() : this.ankleBend ? this.rig.tibiaDelta() : DI;
    const toLocal = this.hang.matrixWorld.clone().multiply(this.hangRestInv).invert();
    if (this.wrap) { this.updateWrap(DO, toLocal, activity); return; }
    const qO = new THREE.Quaternion().setFromRotationMatrix(DO);
    const qI = new THREE.Quaternion().setFromRotationMatrix(DS);
    const path = this.path(DO, DS, qO, qI);
    const DB = this.beyond ? this.beyond.bone.matrixWorld.clone().multiply(this.beyond.restInv) : null;
    if (this.crossWrist) this.bendAtWrist(path, DS, DI);
    if (DH) this.bendAtShoulder(path, DOs, DH);
    if (this.kneeBend) this.rig.bendPath(path, DS, this.kneeBend);
    if (this.ankleBend) this.rig.bendAnkle(path, this.rig.tibiaDelta(), this.onInsertion);
    // the subtalar joint's turn: the path follows it, and the belly takes up the change in the
    // length of the tendon's own course (less the path's, which the path's length counts)
    let Est = 0;
    if (this.st) {
      const before = path.len[path.S];
      this.rig.bendSubtalar(path, this.st.share);
      Est = this.rig.subtalarStretch(this.st.course.pts, this.st.course.share) - (path.len[path.S] - before);
    }
    const S = path.S, Lc = path.len[S];
    // the tendons' excursion in the digits (negative when the joints there shorten their path),
    // or at the subtalar joint
    const E = (this.slips ? this.slips.pose() : 0) + Est;

    // belly length and thickening: the tendons keep their length, so the belly spans the path,
    // less the tendons, plus the excursion; the tendon between the belly and the wrist slides
    // by the excursion (dt)
    const k = Math.max(0.3, (Lc + E - this.LT) / Math.max(1e-6, this.LB));
    const kScale = this.LT + k * this.LB - E > 1e-6 ? Lc / (this.LT + k * this.LB - E) : 1;
    const dt = this.dt;
    this.lengthRatio = k;
    const passive = k < 1 ? 1 : Math.pow(k, -0.25);
    // a muscle belly can't keep all of its volume in its cross-section when it is very short
    // (it spreads along the bone too), so the thickening is capped at a third
    const working = (k < 1 ? Math.min(1.3, 1 / Math.sqrt(k)) : passive) * (1 + 0.05 * activity);
    const thickOf = (a) => passive + (working - passive) * a;
    const thick0 = thickOf(activity);
    // the rectus femoris' belly also takes up its change in length at the hip (HipBlend)
    const dRF = hipMoved ? this.hipBlend.stretch(this.LB) : 0;
    const thickAt = (kk, a) => {
      kk = Math.max(0.3, kk);
      const pa = kk < 1 ? 1 : Math.pow(kk, -0.25);
      return pa + ((kk < 1 ? Math.min(1.3, 1 / Math.sqrt(kk)) : pa) * (1 + 0.05 * a) - pa) * a;
    };
    if (this.hipBlend) this.partRatio = { rectus_femoris: k + dRF };

    const L = this.L, u = this.u, perp = this.perp, g = this.g, grow = this.grow;
    const P = path.P, T = path.T, R = path.R, len = path.len;
    for (let i = 0, n = u.length; i < n; i++) {
      const i3 = 3 * i;
      const ui = u[i];
      // arc length along the new path, and the sample it falls in
      let s, j, f, ext = 0;
      if (ui <= 0) { j = 0; f = 0; ext = ui; } else if (ui >= L) { j = S - 1; f = 1; ext = ui - L; } else {
        s = (this.ct[i] + k * this.cb[i] - (dt ? E * dt[i] : 0)) * kScale;
        j = path.find(s);
        f = (s - len[j]) / Math.max(1e-9, len[j + 1] - len[j]);
      }
      const ai = this.partW && parts ? this.vertexActivity(i, activity, parts) : activity;
      const gr = ((dRF ? thickAt(k + dRF * this.hipBlend.w[i], ai) : this.partW && parts ? thickOf(ai) : thick0) - 1) * grow[i];
      const x = perp[i3] + gr * g[i3], y = perp[i3 + 1] + gr * g[i3 + 1], z = perp[i3 + 2] + gr * g[i3 + 2];
      const A = R[j], B = R[j + 1], m = 1 - f;
      const j3 = 3 * j, k3 = 3 * (j + 1);
      // offset turned by the frames at both ends of the sample, blended
      const wx = m * (A[0] * x + A[3] * y + A[6] * z) + f * (B[0] * x + B[3] * y + B[6] * z);
      const wy = m * (A[1] * x + A[4] * y + A[7] * z) + f * (B[1] * x + B[4] * y + B[7] * z);
      const wz = m * (A[2] * x + A[5] * y + A[8] * z) + f * (B[2] * x + B[5] * y + B[8] * z);
      let px = m * P[j3] + f * P[k3] + wx, py = m * P[j3 + 1] + f * P[k3 + 1] + wy, pz = m * P[j3 + 2] + f * P[k3 + 2] + wz;
      if (ext) {
        // beyond an end: carried rigidly with that end's bone (path tangent and frame match it)
        const t3 = ext < 0 ? 0 : 3 * S;
        px += T[t3] * ext; py += T[t3 + 1] * ext; pz += T[t3 + 2] * ext;
        if (DB && ui > this.beyond.uA) {
          // and on past it, blending onto the next bone
          const b = smooth(this.beyond.uA, this.beyond.uT, ui), e = DB.elements;
          const rx = this.rest[i3], ry = this.rest[i3 + 1], rz = this.rest[i3 + 2];
          px += b * (e[0] * rx + e[4] * ry + e[8] * rz + e[12] - px);
          py += b * (e[1] * rx + e[5] * ry + e[9] * rz + e[13] - py);
          pz += b * (e[2] * rx + e[6] * ry + e[10] * rz + e[14] - pz);
        }
      }
      arr[i3] = px; arr[i3 + 1] = py; arr[i3 + 2] = pz;
    }
    if (this.st && this.st.tail) {
      // the tendon beyond the line's end in the foot turns on with the foot below the talus by
      // its own share
      const { q, C, still } = this.rig.subtalarTurn();
      if (!still) {
        const tail = this.st.tail, id = new THREE.Quaternion(), qq = new THREE.Quaternion(), v = new THREE.Vector3();
        for (let i = 0, n = u.length; i < n; i++) {
          if (tail[i] === 0) continue;
          qq.copy(id).slerp(q, tail[i]);
          v.set(arr[3 * i] - C.x, arr[3 * i + 1] - C.y, arr[3 * i + 2] - C.z).applyQuaternion(qq);
          arr[3 * i] = C.x + v.x; arr[3 * i + 1] = C.y + v.y; arr[3 * i + 2] = C.z + v.z;
        }
      }
    }
    if (this.slips && this.slips.slips.some((sl) => !sl.still)) {
      // the slips' moves, made in the hand's rest frame, turned with the hand (or in the foot's,
      // turned with the foot below the talus, for the toes)
      const d = this.slipMove || (this.slipMove = new Float32Array(arr.length));
      d.fill(0);
      this.slips.displace(this.rest, d);
      const e = (this.crossWrist ? DI : this.rig.footDelta()).elements;
      for (let i = 0; i < arr.length; i += 3) {
        const x = d[i], y = d[i + 1], z = d[i + 2];
        if (x === 0 && y === 0 && z === 0) continue;
        arr[i] += e[0] * x + e[4] * y + e[8] * z;
        arr[i + 1] += e[1] * x + e[5] * y + e[9] * z;
        arr[i + 2] += e[2] * x + e[6] * y + e[10] * z;
      }
    }
    // the rectus femoris bends round the hip
    if (hipMoved) this.hipBlend.apply(arr);
    // into the mesh's own frame (it hangs on its bone)
    const l = toLocal.elements;
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i], y = arr[i + 1], z = arr[i + 2];
      arr[i] = l[0] * x + l[4] * y + l[8] * z + l[12];
      arr[i + 1] = l[1] * x + l[5] * y + l[9] * z + l[13];
      arr[i + 2] = l[2] * x + l[6] * y + l[10] * z + l[14];
    }
    this.finish();
  }

  // The path from the moved origin to the moved insertion: a cubic curve that leaves the origin
  // along the origin bone's turn of the rest line, and arrives along the insertion bone's turn
  // of it. At rest it is the straight rest line. Sampled with, at each sample, the frame that
  // carries a cross-section there: transported along the curve from the origin bone's frame,
  // and turned about the curve to meet the insertion bone's frame at the far end.
  path(DO, DI, qO, qI) {
    const S = 48;
    const O1 = this.O.clone().applyMatrix4(DO), I1 = this.I.clone().applyMatrix4(DI);
    const tO = this.d0.clone().applyQuaternion(qO), tI = this.d0.clone().applyQuaternion(qI);
    const c1 = O1.clone().addScaledVector(tO, this.h0), c2 = I1.clone().addScaledVector(tI, -this.h1);
    const P = new Float64Array(3 * (S + 1)), T = new Float64Array(3 * (S + 1)), len = new Float64Array(S + 1);
    const q = new THREE.Vector3(), d = new THREE.Vector3();
    for (let j = 0; j <= S; j++) {
      const s = j / S, r = 1 - s;
      q.set(0, 0, 0).addScaledVector(O1, r * r * r).addScaledVector(c1, 3 * r * r * s).addScaledVector(c2, 3 * r * s * s).addScaledVector(I1, s * s * s);
      d.set(0, 0, 0).addScaledVector(c1.clone().sub(O1), 3 * r * r).addScaledVector(c2.clone().sub(c1), 6 * r * s).addScaledVector(I1.clone().sub(c2), 3 * s * s);
      if (d.lengthSq() < 1e-14) d.copy(j === 0 ? tO : tI);
      d.normalize();
      q.toArray(P, 3 * j); d.toArray(T, 3 * j);
      if (j) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
    }
    // frames, transported along the curve
    const frames = [];
    const ta = new THREE.Vector3(), tb = new THREE.Vector3();
    let F = new THREE.Quaternion().setFromUnitVectors(tO, ta.fromArray(T, 0)).multiply(qO);
    frames.push(F.clone());
    for (let j = 1; j <= S; j++) {
      ta.fromArray(T, 3 * j - 3); tb.fromArray(T, 3 * j);
      F = new THREE.Quaternion().setFromUnitVectors(ta, tb).multiply(F);
      frames.push(F.clone());
    }
    // the twist left over at the insertion. Past half a turn the quaternion can't tell which
    // way it went, so follow the joints that turned.
    const tEnd = tb.fromArray(T, 3 * S).clone();
    const FI = new THREE.Quaternion().setFromUnitVectors(tI, tEnd).multiply(qI);
    const rel = FI.multiply(frames[S].clone().invert());
    let psi = 2 * Math.atan2(rel.x * tEnd.x + rel.y * tEnd.y + rel.z * tEnd.z, rel.w);
    let est = 0;
    const chord = I1.clone().sub(O1).normalize();
    // the wrist's, the knee's and the ankle's own turns come after (bendAtWrist, LegRig.bendPath,
    // LegRig.bendAnkle)
    const twistTo = this.crossWrist ? this.rig.radius : this.kneeBend ? this.rig.femur : this.ankleBend ? this.rig.tibia : this.insertBone;
    for (const [axis, angle] of this.rig.jointsBetween(this.originBone, twistTo)) est += angle * axis.dot(chord);
    psi += 2 * Math.PI * Math.round((est - psi) / (2 * Math.PI));
    const R = [];
    const m = new THREE.Matrix3(), tw = new THREE.Quaternion();
    for (let j = 0; j <= S; j++) {
      tw.setFromAxisAngle(ta.fromArray(T, 3 * j), psi * (len[j] / Math.max(1e-9, len[S])));
      m.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(tw.multiply(frames[j])));
      R.push(m.elements.slice());
    }
    const find = (s) => {
      let lo = 0, hi = S - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (len[mid] <= s) lo = mid; else hi = mid - 1; }
      return lo;
    };
    return { S, P, T, R, len, find };
  }

  // Bend the curve of a muscle that crosses the wrist round the wrist. The curve was found as if
  // the wrist were straight (DS carries the insertion with the radius); the hand has turned from
  // there by DI * DS^-1, a turn about the head of the capitate. The stretch of the curve within
  // WRIST_ZONE of the wrist, measured along the forearm, turns with the hand by degrees (none on
  // the forearm side, all of it from the end of the stretch on), points and frames alike, so the
  // tendons keep their distance from the wrist's centre and wrap round it. The stretch ends at
  // the insertion at the latest, so a muscle that inserts at the wrist (the flexor carpi
  // ulnaris, on the pisiform) ends exactly on its bone.
  bendAtWrist(path, DS, DI) {
    const W = DI.clone().multiply(DS.clone().invert());
    const qW = new THREE.Quaternion().setFromRotationMatrix(W);
    if (Math.abs(qW.w) > 1 - 1e-12) return;
    const qS = new THREE.Quaternion().setFromRotationMatrix(DS);
    const C = this.rig.wristPoint.clone().applyMatrix4(DS);
    const a = this.rig.forearmDown.clone().applyQuaternion(qS);
    const { S, P, T, R, len } = path;
    const tEnd = (P[3 * S] - C.x) * a.x + (P[3 * S + 1] - C.y) * a.y + (P[3 * S + 2] - C.z) * a.z;
    const hi = Math.min(WRIST_ZONE, tEnd), lo = hi - 2 * WRIST_ZONE;
    const q = new THREE.Quaternion(), id = new THREE.Quaternion(), v = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    for (let j = 0; j <= S; j++) {
      const j3 = 3 * j;
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z);
      const w = smooth(lo, hi, v.dot(a));
      if (w === 0) continue;
      q.copy(id).slerp(qW, w);
      v.applyQuaternion(q);
      P[j3] = C.x + v.x; P[j3 + 1] = C.y + v.y; P[j3 + 2] = C.z + v.z;
      v.fromArray(T, j3).applyQuaternion(q).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(q));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
    }
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // A muscle that only winds round the turning axis: each vertex is carried with the origin
  // bone and then turned about the axis by its share of the turn. It keeps its distance from
  // the axis, so it wraps instead of cutting across. Working, it swells a little.
  updateWrap(DO, toLocal, activity) {
    const arr = this.pos.array, rest = this.rest, w = this.wrapW;
    const joints = this.rig.jointsBetween(this.originBone, this.insertBone);
    const m = new THREE.Matrix4(), v = new THREE.Vector3();
    const swell = 1 + 0.05 * activity;
    const c = this.O.clone().lerp(this.I, 0.5).applyMatrix4(DO);
    for (let i = 0, n = w.length; i < n; i++) {
      v.fromArray(rest, 3 * i);
      if (swell !== 1) v.applyMatrix4(DO).sub(c).multiplyScalar(swell).add(c);
      else v.applyMatrix4(DO);
      for (const [axis, angle, point] of joints) {
        m.copy(rotAbout(point, axis, angle * w[i]));
        v.applyMatrix4(m);
      }
      v.applyMatrix4(toLocal).toArray(arr, 3 * i);
    }
    this.finish();
  }

  finish() {
    const geo = this.mesh.geometry;
    this.pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }

  paint(a, parts = null) {
    const col = this.colors.array, td = this.tendon;
    const b = COLORS.belly.clone().lerp(COLORS.bellyActive, a);
    const t = COLORS.tendon.clone().lerp(COLORS.tendonActive, a);
    for (let i = 0; i < td.length; i++) {
      if (parts) {
        const ai = this.vertexActivity(i, a, parts);
        b.copy(COLORS.belly).lerp(COLORS.bellyActive, ai);
        t.copy(COLORS.tendon).lerp(COLORS.tendonActive, ai);
      }
      const k = td[i] / 255;
      col[3 * i] = b.r + (t.r - b.r) * k;
      col[3 * i + 1] = b.g + (t.g - b.g) * k;
      col[3 * i + 2] = b.b + (t.b - b.b) * k;
    }
    this.colors.needsUpdate = true;
  }
}

// A muscle that moves no joint here can still be lit when it works (none yet, but the
// player treats every muscle the same way).
export class MusclePainter {
  constructor({ mesh, tendon }) {
    this.colors = mesh.geometry.attributes.color;
    this.tendon = tendon;
    this.last = 0;
  }
  update(activity) {
    if (activity === this.last) return;
    this.last = activity;
    MuscleDeformer.prototype.paint.call(this, activity);
  }
}

// Average each value with its neighbours on the mesh, a few times over.
export function relax(w, index, times) {
  const n = w.length;
  const sum = new Float32Array(n), cnt = new Float32Array(n);
  let a = w;
  for (let t = 0; t < times; t++) {
    sum.fill(0); cnt.fill(0);
    for (let i = 0; i < index.length; i += 3) {
      const x = index[i], y = index[i + 1], z = index[i + 2];
      sum[x] += a[y] + a[z]; sum[y] += a[x] + a[z]; sum[z] += a[x] + a[y];
      cnt[x] += 2; cnt[y] += 2; cnt[z] += 2;
    }
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) b[i] = cnt[i] ? 0.5 * a[i] + 0.5 * (sum[i] / cnt[i]) : a[i];
    a = b;
  }
  return a;
}

function fillGaps(tf, cnt, cen) {
  const n = tf.length;
  for (let b = 0; b < n; b++) {
    if (cnt[b]) continue;
    let lo = b - 1; while (lo >= 0 && !cnt[lo]) lo--;
    let hi = b + 1; while (hi < n && !cnt[hi]) hi++;
    const from = lo >= 0 ? lo : hi, to = hi < n ? hi : lo;
    if (from < 0 || to >= n || from === undefined) { tf[b] = 1; continue; }
    const f = to === from ? 0 : (b - from) / (to - from);
    tf[b] = tf[from] + f * (tf[to] - tf[from]);
    cen[b].copy(cen[from]).lerp(cen[to], f);
  }
}

function smoothNums(a) {
  const c = a.slice();
  for (let i = 0; i < a.length; i++) a[i] = (c[Math.max(0, i - 1)] + 2 * c[i] + c[Math.min(a.length - 1, i + 1)]) / 4;
}

function smoothVecs(a) {
  const c = a.map((v) => v.clone());
  for (let i = 0; i < a.length; i++) {
    a[i].copy(c[Math.max(0, i - 1)]).add(c[i].clone().multiplyScalar(2)).add(c[Math.min(a.length - 1, i + 1)]).divideScalar(4);
  }
}
