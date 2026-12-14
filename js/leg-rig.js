import * as THREE from 'three';
import { rotAbout, isAncestor } from './joint-rig.js?v=20';

// Joint rig of the leg: the knee, and the patella gliding on the femur.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
// The axes are fitted to the bones by tools/fit_knee_axes.py (models/joint_axes.json, "leg"):
//   Femur ─ Knee hinge (on the flexion axis, through the centres of the two femoral condyles)
//              └─ Knee rotation (on the tibia's long axis) ─ Tibia ─ fibula, foot
//         └─ Patella glide ─ Patella
// The bones keep their world position when they are hung there, so the rest pose is unchanged.
//
// The pose of one leg, in degrees:
//   knee   knee flexion (0 = straight; the source skeleton's knee is a little off straight,
//          which is the rest pose, rig.restPose)
//   krot   rotation of the leg below the knee about the tibia's long axis; positive is medial
//          (the front of the tibia turns toward the midline), negative lateral
//
// The patella tilts through 0.7 of the knee's flexion and shifts, from a table fitted so that the
// patellar ligament keeps its length and the patella keeps its gap from the femur.

const DEG = Math.PI / 180;
// the stretch of a muscle's path that bends round the knee: from this far above the knee's axis
// to this far below it (more of it below, where the calf muscles and the hamstrings' tendons have
// the room to turn)
const KNEE_ABOVE = 0.06, KNEE_BELOW = 0.1;
const PATELLA_ZONE = 0.035;  // half the stretch of the quadriceps tendon that bends with the patella

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The bones each muscle that crosses the knee pulls between, like ATTACHMENTS in joint-rig.js.
// The quadriceps pulls on the patella, and its patellar ligament runs on to the tibia: the
// fourth entry is the bone the stretch beyond its insertion runs on to.
export const LEG_ATTACHMENTS = {
  quadriceps_femoris: ['Femur', 'Patella', null, 'Tibia'],
  sartorius: ['Hip bone', 'Tibia'],
  gracilis: ['Hip bone', 'Tibia'],
  tensor_fasciae_latae: ['Hip bone', 'Tibia'],
  biceps_femoris: ['Hip bone', 'Fibula'],
  semitendinosus: ['Hip bone', 'Tibia'],
  semimembranosus: ['Hip bone', 'Tibia'],
  popliteus: ['Femur', 'Tibia'],
  gastrocnemius: ['Femur', 'Calcaneus'],
  plantaris: ['Femur', 'Calcaneus'],
};

export class LegRig {
  constructor(side, leg, bones, root) {
    this.side = side;
    const mx = side === 'right' ? 1 : -1;   // the axes are stored for the right leg
    const v = (a) => new THREE.Vector3(a[0] * mx, a[1], a[2]);
    this.hip = v(leg.hip_centre);
    this.kneePoint = v(leg.knee_point);
    this.kneeAxis = v(leg.knee_axis).normalize();
    this.rotPoint = v(leg.rotation_point);
    this.tibAxis = v(leg.tibial_axis).normalize();
    this.ankle = v(leg.ankle_centre);
    const s = side === 'right' ? 'r' : 'l';
    this.femur = bones.get(`Femur.${s}`);
    const tibia = bones.get(`Tibia.${s}`);
    const patella = bones.get(`Patella.${s}`);
    root.updateMatrixWorld(true);
    const local = (obj, world) => obj.worldToLocal(world.clone());
    this.hinge = new THREE.Object3D();
    this.hinge.name = `Knee hinge.${s}`;
    this.hinge.position.copy(local(this.femur, this.kneePoint));
    this.femur.add(this.hinge);
    this.hinge.updateMatrixWorld(true);
    this.rot = new THREE.Object3D();
    this.rot.name = `Knee rotation.${s}`;
    this.rot.position.copy(local(this.hinge, this.rotPoint));
    this.hinge.add(this.rot);
    root.updateMatrixWorld(true);
    this.rot.attach(tibia);
    this.tibia = tibia;
    // the patella, on a node at its own centre
    this.patellaCentre = v(leg.patella.centre);
    this.patellaHome = local(this.femur, this.patellaCentre);
    this.glide = new THREE.Object3D();
    this.glide.name = `Patella glide.${s}`;
    this.glide.position.copy(this.patellaHome);
    this.femur.add(this.glide);
    root.updateMatrixWorld(true);
    this.glide.attach(patella);
    this.patella = patella;
    this.tilt = leg.patella.tilt;
    this.shift = leg.patella.shift.map(([deg, x, y, z]) => [deg, new THREE.Vector3(x * mx, y, z)]);
    // Rotation signs from the anatomy: flexion takes the ankle back (-Z); medial rotation turns
    // the front of the tibia toward the midline.
    const back = this.ankle.clone().applyMatrix4(rotAbout(this.kneePoint, this.kneeAxis, 0.3));
    this.sgnK = back.z < this.ankle.z ? 1 : -1;
    const front = this.rotPoint.clone().addScaledVector(this.tibAxis, -0.05).add(new THREE.Vector3(0, 0, 0.03));
    const turned = front.clone().applyMatrix4(rotAbout(this.rotPoint, this.tibAxis, 0.3));
    const medial = side === 'right' ? 1 : -1;
    this.sgnR = (turned.x - front.x) * medial > 0 ? 1 : -1;
    // The source skeleton's knee isn't quite straight: measure the angle between the femur and
    // the tibia about the flexion axis, so the pose gives the true angle.
    const f = this.kneePoint.clone().sub(this.hip), t = this.ankle.clone().sub(this.kneePoint);
    f.addScaledVector(this.kneeAxis, -f.dot(this.kneeAxis));
    t.addScaledVector(this.kneeAxis, -t.dot(this.kneeAxis));
    this.restKnee = Math.round(10 * this.sgnK * Math.atan2(f.clone().cross(t).dot(this.kneeAxis), f.dot(t)) / DEG) / 10;
    this.restPose = Object.freeze({ knee: this.restKnee, krot: 0 });
    // the femur's long axis, pointing down the leg, and the bones' rest matrices, for bending the
    // muscles' paths round the knee (bendPath)
    this.thighDown = this.kneePoint.clone().sub(this.hip).normalize();
    root.updateMatrixWorld(true);
    this.femurRestInv = this.femur.matrixWorld.clone().invert();
    this.tibiaRestInv = tibia.matrixWorld.clone().invert();
    this.patellaRestInv = patella.matrixWorld.clone().invert();
    this.pose = { ...this.restPose };
    this.version = 0;
  }

  get hingePoint() { return this.kneePoint; }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    if (p.knee === this.pose.knee && p.krot === this.pose.krot) return false;
    this.pose = p;
    const flex = p.knee - this.restKnee;   // the table counts from the rest pose
    this.hinge.quaternion.setFromAxisAngle(this.kneeAxis, this.sgnK * flex * DEG);
    this.rot.quaternion.setFromAxisAngle(this.tibAxis, this.sgnR * p.krot * DEG);
    this.glide.quaternion.setFromAxisAngle(this.kneeAxis, this.sgnK * this.tilt * flex * DEG);
    this.glide.position.copy(this.patellaHome).add(this.patellaShift(flex));
    this.version++;
    return true;
  }

  // the patella's shift at `flex` degrees of flexion from rest, from the fitted table (straight
  // on past its ends)
  patellaShift(flex) {
    const T = this.shift, n = T.length;
    let i = 0;
    while (i < n - 2 && T[i + 1][0] <= flex) i++;
    const [d0, a] = T[i], [d1, b] = T[i + 1];
    return a.clone().lerp(b, (flex - d0) / (d1 - d0));
  }

  isRest() { return this.pose.knee === this.restPose.knee && this.pose.krot === this.restPose.krot; }

  crossesWrist() { return false; }

  // How a muscle from originBone to insertBone bends round the knee: 'patella' for one that pulls
  // on the patella (the quadriceps), 'tibia' for one that crosses the knee to the leg below it,
  // null for one that doesn't cross the knee.
  bendKind(originBone, insertBone) {
    if (isAncestor(this.glide, insertBone)) return 'patella';
    if (isAncestor(this.hinge, insertBone) && !isAncestor(this.hinge, originBone)) return 'tibia';
    return null;
  }

  // The femur's move from rest (a muscle's path is first found as if the knee were straight, with
  // its insertion carried with the femur, and then bent round the knee).
  femurDelta() { return this.femur.matrixWorld.clone().multiply(this.femurRestInv); }

  // Bend a muscle's path, found as if the knee were straight (DS carries the insertion with the
  // femur), round the knee, like the wrist's (MuscleDeformer.bendAtWrist):
  //   'tibia': the stretch of the path from KNEE_ABOVE above the knee to KNEE_BELOW below it, measured along the femur,
  //     turns with the leg below the knee by degrees, about the knee's axes (where they cross),
  //     points and frames alike; it ends at the insertion and starts at the origin at the latest.
  //     So a muscle on the outside of the bend keeps its distance from the knee and wraps round
  //     it. On the inside of the bend (the hamstrings and the calf muscles behind the knee as it
  //     flexes) that would fold the path back on itself, so there the path takes a smooth short
  //     cut across the bend between the ends of the stretch instead, as a tendon bowstrings.
  //   'patella': the quadriceps tendon turns with the patella. The patella's move is a turn about
  //     a centre in the end of the femur (it glides round the femur's end), so the stretch of the
  //     tendon within 2 * PATELLA_ZONE above the insertion turns about that centre by degrees and
  //     wraps round the end of the femur.
  bendPath(path, DS, kind) {
    const { S, P, T, R, len } = path;
    const DSi = DS.clone().invert();
    const qS = new THREE.Quaternion().setFromRotationMatrix(DS);
    const a = this.thighDown.clone().applyQuaternion(qS);
    let W, C;
    if (kind === 'patella') {
      W = this.patella.matrixWorld.clone().multiply(this.patellaRestInv).multiply(DSi);
    } else {
      W = this.tibia.matrixWorld.clone().multiply(this.tibiaRestInv).multiply(DSi);
      C = this.rotPoint.clone().applyMatrix4(DS);
    }
    const q = new THREE.Quaternion().setFromRotationMatrix(W);
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    if (q.w > 1 - 1e-12) return;
    if (kind === 'patella') {
      // the centre of the turn: the point the patella's move leaves where it is
      const half = Math.acos(Math.min(1, q.w)), n = new THREE.Vector3(q.x, q.y, q.z).normalize();
      const t = new THREE.Vector3().setFromMatrixPosition(W);
      t.addScaledVector(n, -t.dot(n));
      C = t.clone().add(n.clone().cross(t).multiplyScalar(1 / Math.tan(half))).multiplyScalar(0.5);
      const on = this.kneePoint.clone().applyMatrix4(DS);
      C.addScaledVector(n, on.dot(n) - C.dot(n));
    }
    const tk = new Float64Array(S + 1);
    for (let j = 0; j <= S; j++) tk[j] = (P[3 * j] - C.x) * a.x + (P[3 * j + 1] - C.y) * a.y + (P[3 * j + 2] - C.z) * a.z;
    let lo, hi;
    if (kind === 'patella') {
      hi = tk[S]; lo = hi - 2 * PATELLA_ZONE;
    } else {
      hi = Math.min(KNEE_BELOW, tk[S]); lo = Math.max(-KNEE_ABOVE, tk[0]);
      if (hi - lo < 0.01) lo = hi - 0.01;
    }
    const id = new THREE.Quaternion(), qq = new THREE.Quaternion(), v = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    for (let j = 0; j <= S; j++) {
      const j3 = 3 * j;
      const w = smooth(lo, hi, tk[j]);
      if (w === 0) continue;
      qq.copy(id).slerp(q, w);
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z).applyQuaternion(qq);
      P[j3] = C.x + v.x; P[j3 + 1] = C.y + v.y; P[j3 + 2] = C.z + v.z;
      v.fromArray(T, j3).applyQuaternion(qq).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(qq));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
    }
    // On the inside of a deep bend the turned path doubles back on itself: find where it does
    // (where a sample's step no longer goes on along the path), and take the short cut there.
    let first = -1, last = -1;
    const seg = new THREE.Vector3(), dir = new THREE.Vector3();
    for (let j = 0; j < S; j++) {
      seg.set(P[3 * j + 3] - P[3 * j], P[3 * j + 4] - P[3 * j + 1], P[3 * j + 5] - P[3 * j + 2]);
      dir.set(T[3 * j] + T[3 * j + 3], T[3 * j + 1] + T[3 * j + 4], T[3 * j + 2] + T[3 * j + 5]).normalize();
      if (seg.dot(dir) < 0.35 * (len[j + 1] - len[j])) { if (first < 0) first = j; last = j + 1; }
    }
    if (first >= 0) {
      // the short cut: a cubic between the ends of that stretch, a few samples beyond it, leaving
      // and arriving along the turned path
      const ja = Math.max(0, first - 4), jb = Math.min(S, last + 4);
      if (jb - ja > 1) {
        const A = new THREE.Vector3().fromArray(P, 3 * ja), B = new THREE.Vector3().fromArray(P, 3 * jb);
        const tA = new THREE.Vector3().fromArray(T, 3 * ja), tB = new THREE.Vector3().fromArray(T, 3 * jb);
        // the sharper the bend, the straighter the cut (a tendon bowstrings across a deep bend
        // rather than looping round it)
        const m = A.distanceTo(B) * Math.max(0.25, Math.sqrt(Math.max(0, (1 + tA.dot(tB)) / 2)));
        const d = new THREE.Vector3();
        for (let j = ja + 1; j < jb; j++) {
          const u = (len[j] - len[ja]) / (len[jb] - len[ja]), u2 = u * u, u3 = u2 * u;
          v.set(0, 0, 0).addScaledVector(A, 2 * u3 - 3 * u2 + 1).addScaledVector(tA, (u3 - 2 * u2 + u) * m)
            .addScaledVector(B, -2 * u3 + 3 * u2).addScaledVector(tB, (u3 - u2) * m);
          v.toArray(P, 3 * j);
          d.set(0, 0, 0).addScaledVector(A, 6 * u2 - 6 * u).addScaledVector(tA, (3 * u2 - 4 * u + 1) * m)
            .addScaledVector(B, -6 * u2 + 6 * u).addScaledVector(tB, (3 * u2 - 2 * u) * m);
          if (d.lengthSq() > 1e-14) d.normalize().toArray(T, 3 * j);
        }
        // the cross-sections follow the cut: frames carried along it from its start, turned
        // about it by degrees to meet the frame at its end
        const qf = (j) => new THREE.Quaternion().setFromRotationMatrix(m4.setFromMatrix3(mr.fromArray(R[j])));
        const ta = new THREE.Vector3(), tb = new THREE.Vector3();
        const F = [qf(ja)];
        for (let j = ja + 1; j <= jb; j++) {
          ta.fromArray(T, 3 * j - 3); tb.fromArray(T, 3 * j);
          F.push(new THREE.Quaternion().setFromUnitVectors(ta, tb).multiply(F[F.length - 1]));
        }
        const rel = qf(jb).multiply(F[F.length - 1].clone().invert());
        tb.fromArray(T, 3 * jb);
        const psi = 2 * Math.atan2(rel.x * tb.x + rel.y * tb.y + rel.z * tb.z, rel.w);
        const tw = new THREE.Quaternion();
        for (let j = ja + 1; j < jb; j++) {
          const u = (len[j] - len[ja]) / (len[jb] - len[ja]);
          tw.setFromAxisAngle(ta.fromArray(T, 3 * j), psi * u).multiply(F[j - ja]);
          R[j] = mq.setFromMatrix4(m4.makeRotationFromQuaternion(tw)).elements.slice();
        }
      }
    }
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // The knee's joints between two bones (the origin bone is the nearer the body): the world axis
  // each turns about now, the angle it has turned through, and a point on it.
  jointsBetween(originBone, insertBone) {
    const out = [];
    for (const [node, axis, angle] of [
      [this.hinge, this.kneeAxis, this.sgnK * (this.pose.knee - this.restKnee) * DEG],
      [this.rot, this.tibAxis, this.sgnR * this.pose.krot * DEG],
    ]) {
      if (!isAncestor(node, insertBone) || isAncestor(node, originBone)) continue;
      const w = axis.clone().transformDirection(node.parent.matrixWorld);
      out.push([w, angle, node.getWorldPosition(new THREE.Vector3())]);
    }
    return out;
  }

  // The bones' long axes at rest, to tell which side of a muscle faces the bone.
  limbSegments() {
    return [[this.hip, this.kneePoint], [this.kneePoint, this.ankle]];
  }
}

// The joints of one side of the body that move, as one rig for the player: the arm's and the
// leg's poses together. Each part keeps its own pose and version, so a muscle of the arm is only
// reshaped when the arm moves.
export class SideRig {
  constructor(parts) {
    this.parts = parts;
    this.restPose = Object.freeze(Object.assign({}, ...parts.map((r) => r.restPose)));
  }

  get pose() { return Object.assign({}, ...this.parts.map((r) => r.pose)); }

  setPose(pose) {
    let changed = false;
    for (const r of this.parts) {
      const own = {};
      for (const k of Object.keys(r.restPose)) if (pose[k] !== undefined) own[k] = pose[k];
      if (r.setPose(own)) changed = true;
    }
    return changed;
  }

  updateMatrixWorld() {
    for (const r of this.parts) (r.humerus || r.femur).updateMatrixWorld(true);
  }
}
