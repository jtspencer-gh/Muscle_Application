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
const WRIST_ZONE = 0.02;   // half the length of the stretch of a tendon that bends round the wrist

// The bones each muscle that crosses the elbow or the forearm joints pulls between. Only
// these change shape; every other muscle rides rigidly on its bone. Tendons that reach the
// fingers use one hand bone, as the fingers don't move yet (they ride on it past the end of the
// line). 'wrap' marks the two muscles that only wind round the forearm's turning axis between
// the ulna and the radius.
export const ATTACHMENTS = {
  biceps_brachii: ['Scapula', 'Radius'],
  brachialis: ['Humerus', 'Ulna'],
  triceps_brachii: ['Scapula', 'Ulna'],
  pronator_teres: ['Humerus', 'Radius'],
  flexor_carpi_radialis: ['Humerus', 'Second metacarpal bone'],
  palmaris_longus: ['Humerus', 'Third metacarpal bone'],
  flexor_digitorum_superficialis: ['Humerus', 'Third metacarpal bone'],
  flexor_carpi_ulnaris: ['Humerus', 'Pisiform bone'],
  flexor_digitorum_profundus: ['Ulna', 'Third metacarpal bone'],
  flexor_pollicis_longus: ['Radius', 'First metacarpal bone'],
  pronator_quadratus: ['Ulna', 'Radius', 'wrap'],
  brachioradialis: ['Humerus', 'Radius'],
  extensor_carpi_radialis_longus: ['Humerus', 'Second metacarpal bone'],
  extensor_carpi_radialis_brevis: ['Humerus', 'Third metacarpal bone'],
  anconeus: ['Humerus', 'Ulna'],
  extensor_digitorum: ['Humerus', 'Third metacarpal bone'],
  extensor_digiti_minimi: ['Humerus', 'Fifth metacarpal bone'],
  extensor_carpi_ulnaris: ['Humerus', 'Fifth metacarpal bone'],
  supinator: ['Ulna', 'Radius', 'wrap'],
  abductor_pollicis_longus: ['Ulna', 'First metacarpal bone'],
  extensor_pollicis_brevis: ['Radius', 'First metacarpal bone'],
  extensor_pollicis_longus: ['Ulna', 'First metacarpal bone'],
  extensor_indicis: ['Ulna', 'Second metacarpal bone'],
};


const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function rotAbout(point, axis, angle) {
  return new THREE.Matrix4().makeTranslation(point.x, point.y, point.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(axis, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-point.x, -point.y, -point.z));
}

// ------------------------------------------------------------------ the rig of one arm
export class ArmRig {
  constructor(side, axes, bones, root) {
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
    this.restPose = Object.freeze({ elbow: this.restElbow, pron: 0, flex: 0, dev: 0 });
    this.pose = { ...this.restPose };
    this.version = 0;
  }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    if (p.elbow === this.pose.elbow && p.pron === this.pose.pron && p.flex === this.pose.flex && p.dev === this.pose.dev) return false;
    this.pose = p;
    this.elbow.quaternion.setFromAxisAngle(this.elbowAxis, this.sgnE * (p.elbow - this.restElbow) * DEG);
    this.forearm.quaternion.setFromAxisAngle(this.forearmAxis, this.sgnP * p.pron * DEG);
    this.wristFlex.quaternion.setFromAxisAngle(this.flexAxis, this.sgnF * p.flex * DEG);
    this.wristDev.quaternion.setFromAxisAngle(this.devAxis, this.sgnD * p.dev * DEG);
    this.version++;
    return true;
  }

  isRest() { return this.pose.elbow === this.restElbow && this.pose.pron === 0 && this.pose.flex === 0 && this.pose.dev === 0; }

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

function isAncestor(node, obj) {
  for (let o = obj; o; o = o.parent) if (o === node) return true;
  return false;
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
  constructor({ mesh, tendon, hangId, originId, insertId, bones, restWorld, rig, wrap = false }) {
    this.mesh = mesh;
    this.rig = rig;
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
    const geo = mesh.geometry;
    this.pos = geo.attributes.position;
    this.rest = new Float32Array(this.pos.array);
    this.colors = geo.attributes.color;
    const P = this.rest, n = P.length / 3;

    // line of action
    const box = new THREE.Box3().setFromBufferAttribute(this.pos).expandByScalar(0.03);
    const oc = contactCentre(P, boneWorldPoints(this.originBone, restWorld.get(originId), box));
    const ic = contactCentre(P, boneWorldPoints(this.insertBone, restWorld.get(insertId), box));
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
    const ue = rig.elbowPoint.clone().sub(O).dot(d0);
    let h0 = Math.min(0.6 * L, Math.max(0.05 * L, ue));
    let h1 = Math.min(0.6 * L, Math.max(0.05 * L, L - ue));
    if (h0 + h1 > 0.9 * L) { const k = (0.9 * L) / (h0 + h1); h0 *= k; h1 *= k; }
    this.h0 = h0; this.h1 = h1;
    this.activity = 0;
    this.seen = { version: -1, activity: -1 };
    this.lengthRatio = 1;
  }

  // Reshape for the current pose of the bones and how hard the muscle works (0 to 1).
  update(activity) {
    if (this.seen.version === this.rig.version && this.seen.activity === activity) return;
    const recolor = this.seen.activity !== activity;
    this.seen.version = this.rig.version;
    this.seen.activity = activity;
    if (recolor) this.paint(activity);
    const arr = this.pos.array;
    if (this.rig.isRest() && activity === 0) {
      arr.set(this.rest);
      this.lengthRatio = 1;
      this.finish();
      return;
    }
    const DO = this.originBone.matrixWorld.clone().multiply(this.originRestInv);
    const DI = this.insertBone.matrixWorld.clone().multiply(this.insertRestInv);
    // the insertion as if the wrist were straight
    const DS = this.crossWrist ? this.rig.radius.matrixWorld.clone().multiply(this.radiusRestInv) : DI;
    const toLocal = this.hang.matrixWorld.clone().multiply(this.hangRestInv).invert();
    if (this.wrap) { this.updateWrap(DO, toLocal, activity); return; }
    const qO = new THREE.Quaternion().setFromRotationMatrix(DO);
    const qI = new THREE.Quaternion().setFromRotationMatrix(DS);
    const path = this.path(DO, DS, qO, qI);
    if (this.crossWrist) this.bendAtWrist(path, DS, DI);
    const S = path.S, Lc = path.len[S];

    // belly length and thickening
    const k = Math.max(0.3, (Lc - this.LT) / Math.max(1e-6, this.LB));
    const kScale = this.LT + k * this.LB > 1e-6 ? Lc / (this.LT + k * this.LB) : 1;
    this.lengthRatio = k;
    const passive = k < 1 ? 1 : Math.pow(k, -0.25);
    // a muscle belly can't keep all of its volume in its cross-section when it is very short
    // (it spreads along the bone too), so the thickening is capped at a third
    const working = (k < 1 ? Math.min(1.3, 1 / Math.sqrt(k)) : passive) * (1 + 0.05 * activity);
    const thick = passive + (working - passive) * activity;

    const L = this.L, u = this.u, perp = this.perp, g = this.g, grow = this.grow;
    const P = path.P, T = path.T, R = path.R, len = path.len;
    for (let i = 0, n = u.length; i < n; i++) {
      const i3 = 3 * i;
      const ui = u[i];
      // arc length along the new path, and the sample it falls in
      let s, j, f, ext = 0;
      if (ui <= 0) { j = 0; f = 0; ext = ui; } else if (ui >= L) { j = S - 1; f = 1; ext = ui - L; } else {
        s = (this.ct[i] + k * this.cb[i]) * kScale;
        j = path.find(s);
        f = (s - len[j]) / Math.max(1e-9, len[j + 1] - len[j]);
      }
      const gr = (thick - 1) * grow[i];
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
      }
      arr[i3] = px; arr[i3 + 1] = py; arr[i3 + 2] = pz;
    }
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
    const twistTo = this.crossWrist ? this.rig.radius : this.insertBone;   // the wrist's own turn comes after (bendAtWrist)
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

  paint(a) {
    const col = this.colors.array, td = this.tendon;
    const b = COLORS.belly.clone().lerp(COLORS.bellyActive, a);
    const t = COLORS.tendon.clone().lerp(COLORS.tendonActive, a);
    for (let i = 0; i < td.length; i++) {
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
function relax(w, index, times) {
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
