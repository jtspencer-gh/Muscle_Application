import * as THREE from 'three';
import { rotAbout, isAncestor } from './joint-rig.js?v=39';

// Joint rig of the leg: the knee, the patella gliding on the femur, the ankle, the subtalar
// joint and the toes' MTP joints.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
// The axes are fitted to the bones by tools/fit_knee_axes.py, tools/fit_ankle_axes.py and
// tools/fit_subtalar_axis.py and tools/fit_toe_axes.py (models/joint_axes.json, "leg"):
//   Femur ─ Knee hinge (on the flexion axis, through the centres of the two femoral condyles)
//              └─ Knee rotation (on the tibia's long axis) ─ Tibia ─ fibula
//                                                                └─ Ankle (on the axis of the talar dome) ─ Talus
//                                                                     └─ Subtalar (on its axis) ─ Calcaneus, Navicular ─ the rest of the foot
//                                                                          … each metatarsal ─ MTP joint (at its head) ─ that toe's phalanges
//         └─ Patella glide ─ Patella
// The bones keep their world position when they are hung there, so the rest pose is unchanged.
// The foot turns at the ankle as one piece, and below the talus at the subtalar joint as one
// piece (the calcaneus and the navicular together, with the bones beyond them); each toe turns
// at its MTP joint as one piece (its IP joints don't move).
//
// The pose of one leg, in degrees:
//   knee   knee flexion (0 = straight; the source skeleton's knee is a little off straight,
//          which is the rest pose, rig.restPose)
//   krot   rotation of the leg below the knee about the tibia's long axis; positive is medial
//          (the front of the tibia turns toward the midline), negative lateral
//   ankle  dorsiflexion (the top of the foot toward the shin); negative is plantarflexion.
//          0 is neutral, the sole at right angles to the tibia; the source skeleton stands a
//          little dorsiflexed, which is the rest pose
//   sub    inversion at the subtalar joint (the sole turns to face the midline), in degrees about
//          the joint's axis; negative is eversion. 0 is the rest pose, the sole flat on the ground
//   mtp1 … mtp5  flexion of each toe at its MTP joint (the toe toward the sole), 1 the big toe;
//          negative is extension. 0 is the rest pose, the toes flat on the ground
//
// The patella tilts through 0.7 of the knee's flexion and shifts, from a table fitted so that the
// patellar ligament keeps its length and the patella keeps its gap from the femur.

const DEG = Math.PI / 180;
// the stretch of a muscle's path that bends round the knee: from this far above the knee's axis
// to this far below it (more of it below, where the calf muscles and the hamstrings' tendons have
// the room to turn)
const KNEE_ABOVE = 0.06, KNEE_BELOW = 0.1;
const PATELLA_ZONE = 0.035;  // half the stretch of the quadriceps tendon that bends with the patella
// the screw-home turn (krotOf): the leg turns out by SCREW_HOME degrees over the last SCREW_SPAN
// degrees of extension
const SCREW_HOME = 5, SCREW_SPAN = 20;
// the calf against the thigh (squeezeFrame, squeezeApply): fading in over these degrees of
// flexion, pressed flat over this much (m)
const SQUEEZE_FROM = [20, 60], SQUEEZE_SOFT = 0.006;
// The bend round the knee (kneeSetup, bendKnee): a muscle more than KNEE_INSIDE behind the
// flexion axis, or with a moment arm of at least KNEE_FLEXOR, bowstrings across the back of the
// knee; one that starts within KNEE_LEVEL of the axis's level takes its bridge from its origin;
// a bridge is at least KNEE_BRIDGE long; the corners are rounded off over about KNEE_ROUND (m);
// and the bend fades in over the first KNEE_FADE degrees.
const KNEE_BY_LENGTH = 10;   // kneeByLength, degrees
const KNEE_LEVEL = 0.01, KNEE_INSIDE = 0.004, KNEE_FLEXOR = 0.015, KNEE_BRIDGE = 0.05, KNEE_ROUND = 0.012, KNEE_FADE = 4;
// The knee flexors' moment arms (m), roughly their typical values about mid-range (Buford and
// others, 1997; Delp and others, 1990): each one's belly and tendon together shorten by this much
// for each radian of flexion. The iliotibial tract runs close to the axis and keeps its length.
// The popliteus's is small: it is mostly a rotator of the knee.
export const KNEE_ARMS = {
  semitendinosus: 0.040, semimembranosus: 0.035, biceps_femoris: 0.028, gracilis: 0.035,
  sartorius: 0.030, gastrocnemius: 0.020, plantaris: 0.020, popliteus: 0.005, tensor_fasciae_latae: 0,
};
// The moment arms of the muscles that cross the knee for medial rotation of the leg about the
// tibia's long axis (m; negative for lateral rotation), with the knee bent to 90 degrees, as its
// rotation is played: approximate published cadaver values (Buford and others 1997 and 2001, Delp
// and others 1990), rounded. The pes anserinus (semitendinosus, gracilis, sartorius) and the
// semimembranosus turn the leg in, with the popliteus, which lies across the back of the knee
// from the lateral femoral condyle to the back of the tibia; the biceps femoris, on the fibular
// head, turns it out, and the iliotibial tract a little. The gastrocnemius, the plantaris and the
// quadriceps hardly rotate the knee and keep their length. As the leg turns, the belly of each
// muscle listed shortens (or stretches) by its moment arm times the angle (kneeRotExcursion),
// whatever the length of its path round the knee: before, the rotation changed no muscle's length.
export const KNEE_ROT_ARMS = {
  semitendinosus: 0.02, gracilis: 0.016, sartorius: 0.016, semimembranosus: 0.008, popliteus: 0.008,
  biceps_femoris: -0.016, tensor_fasciae_latae: -0.005,
};
// Which stretch of a muscle's path turns with the foot at the ankle, by where it lies round the
// ankle's axis, seen along the axis: the angle from straight up the leg, in degrees. In front,
// the extensors' tendons go over onto the foot from 45 degrees (well above the joint, under the
// extensor retinaculum) to 100 (just below the level of the axis); behind, the tendons stay
// with the leg until they have rounded the malleoli and the calcaneal tendon until it nears
// the calcaneus, from 90 degrees (level with the axis) to 135.
const ANKLE_FRONT = [45, 100], ANKLE_BACK = [60, 110];
const ANKLE_EASE = 0.01;   // the share is eased along the path over about this much (m)
// The ankle's moment arms (m), typical values about mid-range (Maganaris and others, 1998-2000;
// Klein and others, 1996; Spoor and others, 1990): + plantarflexes, - dorsiflexes. Each one's belly
// and tendon together shorten by this much for each radian of plantarflexion (bendAnkle,
// ankleExcursion).
export const ANKLE_ARMS = {
  gastrocnemius: 0.05, soleus: 0.05, plantaris: 0.045,
  tibialis_posterior: 0.015, flexor_digitorum_longus: 0.015, flexor_hallucis_longus: 0.018,
  fibularis_longus: 0.015, fibularis_brevis: 0.015,
  tibialis_anterior: -0.04, extensor_hallucis_longus: -0.03, extensor_digitorum_longus: -0.028, fibularis_tertius: -0.028,
};
// On the inside of the bend, how far the bridge across the ankle goes over to a straight line: the
// calcaneal tendon wholly (it runs free behind the ankle); the tendons the retinacula hold in front
// of the ankle and behind the malleoli, by ANKLE_CORD_DEFAULT.
const ANKLE_CORD = { gastrocnemius: 1, soleus: 1, plantaris: 1 };
const ANKLE_CORD_DEFAULT = 0.6;
// the bend fades in over this many degrees; the corners are rounded off over about ANKLE_ROUND (m);
// the ankle's muscles are shaped by length alone from ANKLE_BY_LENGTH degrees from rest
const ANKLE_FADE = 4, ANKLE_ROUND = 0.012, ANKLE_BY_LENGTH = 4;
// the cross-sections keep their bones' frames at the path's very ends, over this much (m)
const ANKLE_END_FRAME = 0.005;
// the ankle's companions (subOf, mtpOf), degrees
const ANKLE_INVERT = 5, ANKLE_EVERT = 3, ANKLE_TOES = 10;
const ANKLE_END = 0.02;    // the path reaches the foot over this much (m), by its insertion
// The share of a muscle that turns with the foot below the talus at the subtalar joint is from
// which bones each part of it lies nearer, eased over about this much (m) either way: the
// tibia, the fibula and the talus, or the calcaneus, the navicular and the bones beyond them.
const SUBTALAR_EASE = 0.003;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Where a path turned by degrees round a joint doubles back on itself, on the inside of a deep bend
// (where a sample's step no longer goes on along the path), take a smooth short cut across the
// bend instead, as a tendon bowstrings (LegRig.bendPath and bendAnkle). Leaves len as it was.
// The cut ends at sample `end` at the latest (the samples beyond it lie on the bone).
function cutFolds(path, end = path.S) {
  const { S, P, T, R, len } = path;
  const v = new THREE.Vector3(), mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
  let first = -1, last = -1;
  const seg = new THREE.Vector3(), dir = new THREE.Vector3();
  for (let j = 0; j < end; j++) {
    seg.set(P[3 * j + 3] - P[3 * j], P[3 * j + 4] - P[3 * j + 1], P[3 * j + 5] - P[3 * j + 2]);
    dir.set(T[3 * j] + T[3 * j + 3], T[3 * j + 1] + T[3 * j + 4], T[3 * j + 2] + T[3 * j + 5]).normalize();
    if (seg.dot(dir) < 0.35 * (len[j + 1] - len[j])) { if (first < 0) first = j; last = j + 1; }
  }
  if (first >= 0) {
    // the short cut: a cubic between the ends of that stretch, a few samples beyond it, leaving
    // and arriving along the turned path
    const ja = Math.max(0, first - 4), jb = Math.min(end, last + 4);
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
}

// The bones each muscle that crosses the knee or the ankle pulls between, like ATTACHMENTS in
// joint-rig.js. The quadriceps pulls on the patella, and its patellar ligament runs on to the
// tibia: the fourth entry is the bone the stretch beyond its insertion runs on to.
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
  // The muscles that cross the ankle. The foot turns as one piece, so a muscle whose tendon
  // runs on into the foot pulls, here, on the bone where it goes over onto the foot, and the
  // rest of its tendon rides with the foot: the tendons behind the malleoli on the bone they
  // turn onto (the long flexors on the talus, in the groove on its back; the fibularis longus
  // and brevis on the side of the calcaneus), the extensors of the toes on the cuneiforms they
  // pass over. The tibialis anterior, the fibularis tertius and the tibialis posterior pull on
  // their own insertions, though the tibialis posterior's line, like its tendon, passes close
  // behind the axis, on the talus. The soleus's mesh stops short of the calcaneal tendon it
  // shares with the gastrocnemius ('joins'): its line runs on to the calcaneus, and the stretch
  // beyond its mesh is tendon. 'digits' marks the long extensors and flexors of the toes: their
  // tendons in the toes bend with the toes' MTP joints (DigitSlips in joint-rig.js).
  tibialis_anterior: ['Tibia', 'Medial cuneiform bone'],
  extensor_hallucis_longus: ['Fibula', 'Medial cuneiform bone', 'digits'],
  extensor_digitorum_longus: ['Fibula', 'Lateral cuneiform bone', 'digits'],
  fibularis_tertius: ['Fibula', 'Fifth metatarsal bone'],
  fibularis_longus: ['Fibula', 'Calcaneus'],
  fibularis_brevis: ['Fibula', 'Calcaneus'],
  soleus: ['Tibia', 'Calcaneus', 'joins'],
  flexor_hallucis_longus: ['Fibula', 'Talus', 'digits'],
  flexor_digitorum_longus: ['Tibia', 'Talus', 'digits'],
  tibialis_posterior: ['Tibia', 'Talus'],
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
    // the femur's long axis, pointing down the leg, and the bones' rest matrices, for bending the
    // muscles' paths round the knee (bendPath)
    this.thighDown = this.kneePoint.clone().sub(this.hip).normalize();
    root.updateMatrixWorld(true);
    this.femurRestInv = this.femur.matrixWorld.clone().invert();
    this.tibiaRestInv = tibia.matrixWorld.clone().invert();
    this.patellaRestInv = patella.matrixWorld.clone().invert();
    this.setUpAnkle(leg.ankle, bones, root, v, s);
    this.setUpSubtalar(leg.subtalar, bones, root, v, s);
    // (the knee's medial or lateral rotation is being played on this side, from its setup to its
    // way home: the knee's contact pass then keeps the pushes it finds with the leg unrotated and
    // turns them with it, ElbowContact's twist)
    this.turning = false;
    const rest = { knee: this.restKnee, krot: 0, ankle: this.restAnkle, sub: 0 };
    this.setUpToes(leg.toes, bones, root, v, s, rest);
    this.restPose = Object.freeze(rest);
    this.pose = { ...this.restPose };
    this.version = 0;
  }

  // The ankle: a node on the axis fitted to the talar dome, between the tibia and the talus,
  // which carries the rest of the foot.
  setUpAnkle(ankle, bones, root, v, s) {
    this.anklePoint = v(ankle.point);
    this.ankleAxis = v(ankle.axis).normalize();
    this.restAnkle = ankle.rest_dorsiflexion;
    this.talus = bones.get(`Talus.${s}`);
    this.ankleNode = new THREE.Object3D();
    this.ankleNode.name = `Ankle.${s}`;
    this.ankleNode.position.copy(this.tibia.worldToLocal(this.anklePoint.clone()));
    this.tibia.add(this.ankleNode);
    root.updateMatrixWorld(true);
    this.ankleNode.attach(this.talus);
    root.updateMatrixWorld(true);
    this.talusRestInv = this.talus.matrixWorld.clone().invert();
    // dorsiflexion brings the toes up
    const toe = this.anklePoint.clone().add(new THREE.Vector3(0, 0, 0.1));
    this.sgnA = toe.clone().applyMatrix4(rotAbout(this.anklePoint, this.ankleAxis, 0.3)).y > toe.y ? 1 : -1;
    // seen along the axis: straight up the leg, and forward
    this.ankleUp = this.tibAxis.clone().addScaledVector(this.ankleAxis, -this.tibAxis.dot(this.ankleAxis)).normalize();
    this.ankleFwd = this.ankleAxis.clone().cross(this.ankleUp);
    if (this.ankleFwd.z < 0) this.ankleFwd.negate();
  }

  // The subtalar joint: a node on the talus, on the axis fitted to the surfaces the talus sits on
  // (those of the calcaneus and the navicular), which carries the calcaneus and the navicular and
  // with them the rest of the foot.
  setUpSubtalar(sub, bones, root, v, s) {
    this.subPoint = v(sub.point);
    this.subAxis = v(sub.axis).normalize();
    this.subNode = new THREE.Object3D();
    this.subNode.name = `Subtalar.${s}`;
    this.subNode.position.copy(this.talus.worldToLocal(this.subPoint.clone()));
    this.talus.add(this.subNode);
    root.updateMatrixWorld(true);
    this.calcaneus = bones.get(`Calcaneus.${s}`);
    this.subNode.attach(this.calcaneus);
    this.subNode.attach(bones.get(`Navicular bone.${s}`));
    root.updateMatrixWorld(true);
    this.calcRestInv = this.calcaneus.matrixWorld.clone().invert();
    // inversion turns the sole to face the midline
    const down = new THREE.Vector3(0, -1, 0).applyMatrix4(rotAbout(new THREE.Vector3(), this.subAxis, 0.3));
    this.sgnS = down.x * (this.side === 'right' ? 1 : -1) > 0 ? 1 : -1;
    // the bones at rest on either side of the joint, to tell which side each part of a muscle
    // lies on (subtalarShare)
    const pts = (list) => {
      const out = [];
      const p = new THREE.Vector3();
      for (const b of list) {
        if (!b || !b.geometry) continue;
        const pos = b.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) { p.fromBufferAttribute(pos, i).applyMatrix4(b.matrixWorld); out.push(p.x, p.y, p.z); }
      }
      return new Float32Array(out);
    };
    this.abovePts = pts([this.tibia, bones.get(`Fibula.${s}`), this.talus]);
    const below = [];
    this.subNode.traverse((o) => { if (o.geometry) below.push(o); });
    this.belowPts = pts(below);
  }

  // The toes: a joint node at each MTP joint (models/joint_axes.json, "leg"."toes"), on the
  // metatarsal, which carries that toe's phalanges. A positive turn brings the toe the way the
  // joint's `toward` points (toward the sole). Each toe is also a digit, a line from the base of
  // its metatarsal through its joints to its tip, which carries the long tendons of the toes as
  // they bend round the joint (DigitSlips in joint-rig.js), as the hand's digits do.
  setUpToes(toes, bones, root, v, s, rest) {
    this.toeJoints = [];
    this.digits = [];
    if (!toes) return;
    const at = (bone) => bone.getWorldPosition(new THREE.Vector3());
    for (const [key, j] of Object.entries(toes.joints)) {
      const near = bones.get(`${j.near}.${s}`), far = bones.get(`${j.far}.${s}`);
      const chain = j.beyond.map((id) => bones.get(`${id}.${s}`));
      if (!near || !far || chain.some((b) => !b)) continue;
      root.updateMatrixWorld(true);
      const point = v(j.point), axis = v(j.axis).normalize(), toward = v(j.toward).normalize();
      const node = new THREE.Object3D();
      node.name = `${key} joint.${s}`;
      node.position.copy(near.worldToLocal(point.clone()));
      near.add(node);
      root.updateMatrixWorld(true);
      node.attach(far);
      root.updateMatrixWorld(true);
      const c = new THREE.Box3().setFromObject(far).getCenter(new THREE.Vector3());
      const moved = c.clone().applyMatrix4(rotAbout(point, axis, 0.3)).sub(c);
      const joint = { key: key.toLowerCase(), node, point, axis, toward, sgn: moved.dot(toward) > 0 ? 1 : -1, near, far, rest: 0 };
      this.toeJoints.push(joint);
      rest[joint.key] = 0;
      // the toe's line: the base of the metatarsal, the joint, the bases of the phalanges beyond
      // the proximal one, and the tip (the point of the last phalanx furthest from the joint)
      const last = chain[chain.length - 1];
      const pos = last.geometry.attributes.position, p = new THREE.Vector3(), tip = new THREE.Vector3();
      let bd = -1;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(last.matrixWorld);
        const d = p.distanceToSquared(point);
        if (d > bd) { bd = d; tip.copy(p); }
      }
      this.digits.push({ id: `toe${key.slice(3)}`, joints: [joint], line: [at(near), point, ...chain.slice(1).map(at), tip] });
    }
  }

  // a toe joint's turn from rest, in radians, about its axis
  turn(j) { return j.sgn * (this.mtpOf(this.pose, j.key) - j.rest) * DEG; }

  // How the foot below the talus has moved from rest, as a world matrix (the toes' tendons are
  // shaped in its rest frame, then carried with it).
  footDelta() { return this.calcaneus.matrixWorld.clone().multiply(this.calcRestInv); }

  get hingePoint() { return this.kneePoint; }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    if (Object.keys(p).every((k) => p[k] === this.pose[k])) return false;
    this.pose = p;
    this.ankleNode.quaternion.setFromAxisAngle(this.ankleAxis, this.sgnA * (p.ankle - this.restAnkle) * DEG);
    this.subNode.quaternion.setFromAxisAngle(this.subAxis, this.sgnS * this.subOf(p) * DEG);
    const flex = p.knee - this.restKnee;   // the table counts from the rest pose
    this.hinge.quaternion.setFromAxisAngle(this.kneeAxis, this.sgnK * flex * DEG);
    this.rot.quaternion.setFromAxisAngle(this.tibAxis, this.sgnR * this.krotOf(p) * DEG);
    this.glide.quaternion.setFromAxisAngle(this.kneeAxis, this.sgnK * this.tilt * flex * DEG);
    this.glide.position.copy(this.patellaHome).add(this.patellaShift(flex));
    for (const j of this.toeJoints) j.node.quaternion.setFromAxisAngle(j.axis, this.turn(j));
    this.version++;
    return true;
  }

  // The leg's turn about the tibia's long axis, in degrees (medial positive): the pose's, plus the
  // screw-home turn, which follows the knee's flexion alone. As the knee flexes from straight the
  // tibia turns medially by SCREW_HOME over the first SCREW_SPAN degrees and then holds; as it
  // straightens the tibia turns back out, locking the straight knee.
  krotOf(p) { return p.krot + SCREW_HOME * smooth(0, SCREW_SPAN, p.knee); }

  // The companions of the ankle's turn, which follow the ankle's angle alone (none with the
  // ankle at rest, so every other movement is as it was): as the foot points down it turns its
  // sole a little inward at the subtalar joint (up to ANKLE_INVERT degrees), as it comes up a
  // little outward (up to ANKLE_EVERT); and the toes lift a little at the end of dorsiflexion (up
  // to ANKLE_TOES degrees of extension at their MTP joints), as the long extensors that help lift
  // the foot pull on them.
  subOf(p) {
    const d = p.ankle - this.restAnkle;
    return p.sub + ANKLE_INVERT * smooth(0, 50, -d) - ANKLE_EVERT * smooth(0, 20, d);
  }
  mtpOf(p, key) {
    return p[key] - ANKLE_TOES * smooth(0, 20, p.ankle - this.restAnkle);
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

  isRest() {
    return Object.keys(this.restPose).every((k) => this.pose[k] === this.restPose[k]);
  }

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

  // The tibia's move from rest (a muscle that crosses the ankle has its path found first as if
  // the ankle were at rest, its insertion carried with the tibia, and then bent round the ankle).
  tibiaDelta() { return this.tibia.matrixWorld.clone().multiply(this.tibiaRestInv); }

  // Whether a muscle from originBone to insertBone crosses the ankle (and so the subtalar joint
  // too, as its tendon runs on into the foot, or ends on the calcaneus or beyond).
  crossesAnkle(originBone, insertBone) {
    return isAncestor(this.ankleNode, insertBone) && !isAncestor(this.ankleNode, originBone);
  }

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
    cutFolds(path);
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // How a muscle that crosses the knee to the leg below it bends round the knee (bendKnee), worked
  // out once from where it lies at rest (m: its MuscleDeformer). A muscle that passes behind the
  // knee's flexion axis (the inside of the bend: the hamstrings, gracilis, sartorius, the
  // gastrocnemius, the plantaris, the popliteus) takes a straight short cut across the back of the
  // knee as it flexes, as a tendon bowstrings, so it shortens. One in front of the axis, or on it (the iliotibial tract), wraps round the knee
  // instead, keeping its distance from the axis. Its belly takes up its moment arm (KNEE_ARMS)
  // times the angle (kneeExcursion), whatever the bridge's own length, as the fingers' tendons do.
  kneeSetup(m) {
    const n = this.kneeAxis, a = this.thighDown, Ck = this.kneePoint, C = this.rotPoint;
    // behind: the way a point just below the knee moves as the knee starts to flex
    const below = Ck.clone().addScaledVector(a, 0.05);
    const behind = below.clone().applyMatrix4(rotAbout(Ck, n, this.sgnK * 0.01)).sub(below);
    behind.addScaledVector(n, -behind.dot(n)).addScaledVector(a, -behind.dot(a)).normalize();
    // the middle of the muscle at the level of the axis, across the axis
    const P = m.rest, c = new THREE.Vector3(), p = new THREE.Vector3();
    let cnt = 0;
    for (const band of [0.012, 0.03, 0.06]) {
      c.set(0, 0, 0); cnt = 0;
      for (let i = 0; i < P.length; i += 3) {
        p.set(P[i], P[i + 1], P[i + 2]).sub(Ck);
        if (Math.abs(p.dot(a)) < band) { c.add(p); cnt++; }
      }
      if (cnt >= 6) break;
    }
    if (cnt) c.divideScalar(cnt);
    c.addScaledVector(n, -c.dot(n));
    const lies = c.dot(behind);
    const arm = KNEE_ARMS[m.key] ?? Math.max(0, lies);
    const O = m.O, d0 = m.d0, L = m.L;
    const tkOf = (u) => O.clone().addScaledVector(d0, u).sub(C).dot(a);
    // (a muscle that starts at about the level of the axis, as the popliteus does, takes the
    // bridge from its origin itself: a straight cord off the femur, rather than a short stretch
    // that stays on the femur and then turns sharply)
    const o = tkOf(0);
    const loMin = o > -KNEE_LEVEL ? o - 0.01 : o + 0.005, hiMax = tkOf(L) - 0.003;
    let lo = Math.max(-KNEE_ABOVE, loMin), hi = Math.min(KNEE_BELOW, hiMax);
    // a bridge at least KNEE_BRIDGE long (longer above the knee for a muscle that ends close below it)
    if (hi - lo < KNEE_BRIDGE) lo = Math.max(loMin, hi - KNEE_BRIDGE);
    return { inside: arm >= KNEE_FLEXOR || lies > KNEE_INSIDE, arm, lo, hi };
  }

  // In deep flexion the calf presses on the back of the thigh, and both flatten where they meet
  // (the knee's contact pass, elbow-contact.js, calls these). The meeting is the plane through the
  // knee's flexion axis that halves the angle between the thigh and the leg: the part of each
  // muscle that lies behind the knee and above the axis at rest is kept on the thigh's side of it,
  // the part below the axis on the leg's, and each is pressed flat against it where it would
  // cross (smoothly, over SQUEEZE_SOFT). Near the axis (the tendons that cross it) nothing is held.
  // squeezeWeights: per point at rest, how much it is held to the thigh's side and to the leg's.
  squeezeWeights(rest) {
    const n = this.kneeAxis, a = this.thighDown, Ck = this.kneePoint, C = this.rotPoint;
    const below = Ck.clone().addScaledVector(a, 0.05);
    const behind = below.clone().applyMatrix4(rotAbout(Ck, n, this.sgnK * 0.01)).sub(below);
    behind.addScaledVector(n, -behind.dot(n)).addScaledVector(a, -behind.dot(a)).normalize();
    const w = new Float32Array((rest.length / 3) * 2), p = new THREE.Vector3();
    let any = false;
    for (let i = 0; i < rest.length / 3; i++) {
      p.set(rest[3 * i], rest[3 * i + 1], rest[3 * i + 2]);
      const back = smooth(0.012, 0.03, p.clone().sub(Ck).dot(behind));
      const leg = smooth(-0.015, 0.015, p.sub(C).dot(a));
      w[2 * i] = back * (1 - leg); w[2 * i + 1] = back * leg;
      if (back > 0) any = true;
    }
    return any ? w : null;
  }

  // The plane now (or null with the knee too straight for it): a point on it, its normal toward the
  // leg's side, and how much of the squeeze applies (fading in from SQUEEZE_FROM degrees).
  squeezeFrame() {
    const flex = this.pose.knee - this.restKnee;
    const g = smooth(SQUEEZE_FROM[0], SQUEEZE_FROM[1], flex);
    if (g === 0) return null;
    const u = this.thighDown.clone().applyAxisAngle(this.kneeAxis, (this.sgnK * flex * DEG) / 2);
    const DF = this.femurDelta();
    return { C: this.kneePoint.clone().applyMatrix4(DF), u: u.transformDirection(DF), g };
  }

  // Press the points of one muscle (W, world x y z in turn; w from squeezeWeights) against the plane.
  squeezeApply(W, w, { C, u, g }) {
    const h = SQUEEZE_SOFT;
    // the distance kept on a side: as it was where it was more than h inside it, none past h beyond
    // it, and smoothly between
    const keep = (x) => (x >= h ? x : x <= -h ? 0 : ((x + h) * (x + h)) / (4 * h));
    for (let i = 0, n = W.length / 3; i < n; i++) {
      const wt = w[2 * i], wl = w[2 * i + 1];
      if (wt === 0 && wl === 0) continue;
      const d = (W[3 * i] - C.x) * u.x + (W[3 * i + 1] - C.y) * u.y + (W[3 * i + 2] - C.z) * u.z;
      // (toward the thigh's side for the one, the leg's for the other)
      const m = g * (wl * (keep(d) - d) - wt * (keep(-d) + d));
      if (m === 0) continue;
      W[3 * i] += m * u.x; W[3 * i + 1] += m * u.y; W[3 * i + 2] += m * u.z;
    }
  }

  // How far a muscle that crosses the knee is shaped by its length alone (MuscleDeformer.update):
  // none with the knee straight (so the knee's muscles are as they were in the other joints'
  // movements), all of it from KNEE_BY_LENGTH degrees of flexion.
  kneeByLength() {
    return smooth(0, KNEE_BY_LENGTH, this.pose.knee - Math.max(0, this.restKnee));
  }

  // How much a muscle that crosses the knee to the leg (kneeSetup's info) is shortened by the
  // knee's flexion from straight, in metres: its moment arm times the angle.
  kneeExcursion(info) {
    return info.arm * Math.max(0, this.pose.knee - Math.max(0, this.restKnee)) * DEG;
  }

  // How much the knee's rotation shortens a muscle that crosses it (KNEE_ROT_ARMS), in metres: its
  // moment arm times the angle played (krot, medial positive; the screw-home turn, which comes
  // with flexion, is in kneeExcursion's moment arms).
  kneeRotExcursion(key) {
    return (KNEE_ROT_ARMS[key] || 0) * this.pose.krot * DEG;
  }

  // Bend a muscle's path, found as if the knee were straight (DS carries the insertion with the
  // femur), round the knee (a muscle from the thigh or the hip bone to the leg below the knee; its
  // setup from kneeSetup). The stretch of the path above the bridge stays with the thigh, the
  // stretch below it turns with the leg, and the bridge joins them:
  //   inside (behind the axis): a straight line between the bridge's ends, the bowstring;
  //   outside: the same line, pushed out from the axis to where the path would be if it turned
  //     with the leg by degrees (so it keeps its distance from the axis and wraps round the knee).
  // The corners where the bridge meets the thigh and the leg are rounded off (KNEE_ROUND), and the
  // cross-sections turn with the leg by degrees along the bridge, then are turned to follow the
  // path. Everything follows the knee's angle continuously (nothing switches on or off), and at
  // a small angle the bend fades into the turn by degrees, which is the path itself when straight.
  bendKnee(path, DS, info) {
    const { S, P, T, R, len } = path;
    const DSi = DS.clone().invert();
    const qS = new THREE.Quaternion().setFromRotationMatrix(DS);
    const W = this.tibia.matrixWorld.clone().multiply(this.tibiaRestInv).multiply(DSi);
    const q = new THREE.Quaternion().setFromRotationMatrix(W);
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    if (q.w > 1 - 1e-12) return;
    const angle = 2 * Math.acos(Math.min(1, q.w));
    const a = this.thighDown.clone().applyQuaternion(qS);
    const n = this.kneeAxis.clone().applyQuaternion(qS);
    const C = this.rotPoint.clone().applyMatrix4(DS);
    const Ck = this.kneePoint.clone().applyMatrix4(DS);
    const { lo, hi, inside } = info;
    const tk = new Float64Array(S + 1);
    for (let j = 0; j <= S; j++) tk[j] = (P[3 * j] - C.x) * a.x + (P[3 * j + 1] - C.y) * a.y + (P[3 * j + 2] - C.z) * a.z;
    // the bridge's ends on the path as it is (straight knee), the lower one turned with the leg
    const pointAt = (t) => {
      let j = 0;
      while (j < S - 1 && tk[j + 1] < t) j++;
      const f = Math.min(1, Math.max(0, (t - tk[j]) / Math.max(1e-9, tk[j + 1] - tk[j])));
      return new THREE.Vector3(P[3 * j] + f * (P[3 * j + 3] - P[3 * j]), P[3 * j + 1] + f * (P[3 * j + 4] - P[3 * j + 1]), P[3 * j + 2] + f * (P[3 * j + 5] - P[3 * j + 2]));
    };
    const A = pointAt(lo);
    const B = pointAt(hi).sub(C).applyQuaternion(q).add(C);
    const gate = smooth(0, KNEE_FADE, angle / DEG);
    const id = new THREE.Quaternion(), qq = new THREE.Quaternion(), v = new THREE.Vector3(), X = new THREE.Vector3();
    const y2 = new THREE.Vector3(), x2 = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    const Told = new Float64Array(T);
    for (let j = 0; j <= S; j++) {
      const j3 = 3 * j;
      const w = smooth(lo, hi, tk[j]);
      if (w === 0) continue;
      qq.copy(id).slerp(q, w);
      // turned by degrees
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z).applyQuaternion(qq).add(C);
      if (tk[j] > lo && tk[j] < hi) {
        const t = (tk[j] - lo) / (hi - lo);
        X.copy(A).lerp(B, t);
        if (!inside) {
          // pushed out from the axis to the turned path's distance from it
          y2.copy(v).sub(Ck); y2.addScaledVector(n, -y2.dot(n));
          const ry = y2.length();
          if (ry > 1e-6) {
            y2.divideScalar(ry);
            x2.copy(X).sub(Ck);
            const d = x2.dot(y2);
            if (d < ry) X.addScaledVector(y2, ry - d);
          }
        }
        v.lerp(X, gate);
      }
      P[j3] = v.x; P[j3 + 1] = v.y; P[j3 + 2] = v.z;
      v.fromArray(T, j3).applyQuaternion(qq).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(qq));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
    }
    // round off the corners: the path near the bridge, smoothed along its length (by the length
    // at the straight knee, so the smoothing doesn't change with the angle but by the shape)
    const sig = KNEE_ROUND, out = new Float64Array(P);
    for (let j = 1; j < S; j++) {
      const dist = Math.max(lo - tk[j], tk[j] - hi, 0);
      const mask = gate * (1 - smooth(1.5 * sig, 3 * sig, dist));
      if (mask === 0) continue;
      let x = 0, y = 0, z = 0, wsum = 0;
      for (let k = 0; k <= S; k++) {
        const g = Math.exp(-0.5 * ((len[k] - len[j]) / sig) ** 2);
        if (g < 1e-4) continue;
        x += g * P[3 * k]; y += g * P[3 * k + 1]; z += g * P[3 * k + 2]; wsum += g;
      }
      // (near the ends of the path the smoothing fades, so they stay on their bones)
      const m = mask * smooth(0, 2 * sig, Math.min(len[j], len[S] - len[j]));
      out[3 * j] += m * (x / wsum - P[3 * j]); out[3 * j + 1] += m * (y / wsum - P[3 * j + 1]); out[3 * j + 2] += m * (z / wsum - P[3 * j + 2]);
    }
    P.set(out);
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
    // the cross-sections follow the path: each frame turned from the tangent it was turned to
    // onto the path's own tangent there (where the path has moved off the turned one)
    const t0 = new THREE.Vector3(), t1 = new THREE.Vector3(), rq = new THREE.Quaternion();
    for (let j = 0; j <= S; j++) {
      const jl = Math.max(0, j - 1), jh = Math.min(S, j + 1);
      t1.set(P[3 * jh] - P[3 * jl], P[3 * jh + 1] - P[3 * jl + 1], P[3 * jh + 2] - P[3 * jl + 2]);
      if (t1.lengthSq() < 1e-14) continue;
      t1.normalize();
      t0.fromArray(T, 3 * j);
      const dist = Math.max(lo - tk[j], tk[j] - hi, 0);
      const m = gate * (1 - smooth(1.5 * sig, 3 * sig, dist));
      if (m === 0) continue;
      rq.setFromUnitVectors(t0, t1);
      qq.copy(id).slerp(rq, m);
      t0.applyQuaternion(qq).toArray(T, 3 * j);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(qq));
      R[j] = mq.multiply(mr.fromArray(R[j])).elements.slice();
    }
  }

  // Bend a muscle's path, found as if the ankle were at rest (DT carries its insertion with the
  // tibia), round the ankle. Each sample of the path turns with the foot about the ankle's axis
  // by its share, from none on the leg to all of it on the foot: the share is from where the
  // sample lies round the axis at rest (ANKLE_FRONT, ANKLE_BACK), eased along the path, and the
  // path reaches the foot, over ANKLE_END, by where the muscle lies on its insertion bone
  // (onInsertion, a share of the path; the last ANKLE_END at the latest), so it ends on its
  // insertion and the calcaneal tendon stays on the back of the calcaneus. That reach is only
  // below the level of the axis (a line that runs close by the axis, like the tibialis
  // posterior's, stays with the leg above it), and the path's last 5 mm reach the foot always. A muscle keeps
  // its distance from the axis and wraps round the ankle: the extensors' tendons in front of it
  // as the foot plantarflexes, the calcaneal tendon and the tendons behind the malleoli as it
  // dorsiflexes. On the inside of the bend (the bend shortens the muscle, by the sign of its
  // moment arm, ANKLE_ARMS) the bridge, the stretch from where the path starts to turn to where
  // it turns wholly, goes over to a straight line between its ends by ANKLE_CORD of the way (the
  // calcaneal tendon wholly, the tendons held by the retinacula partly), so it never folds back
  // on itself. The bridge is fixed by the path at rest, the corners are rounded off over
  // ANKLE_ROUND, the cross-sections follow the path, and the bend fades in over the first
  // ANKLE_FADE degrees: everything follows the angle continuously, with nothing switching on or
  // off. key: the muscle's id.
  bendAnkle(path, DT, onInsertion = 1, key = null) {
    const { S, P, T, R, len } = path;
    const W = this.talus.matrixWorld.clone().multiply(this.talusRestInv).multiply(DT.clone().invert());
    const q = new THREE.Quaternion().setFromRotationMatrix(W);
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    if (q.w > 1 - 1e-12) return;
    const C = this.anklePoint.clone().applyMatrix4(DT);
    const DTi = DT.clone().invert();
    const raw = new Float64Array(S + 1), w = new Float64Array(S + 1), below = new Float64Array(S + 1);
    const v = new THREE.Vector3();
    for (let j = 0; j <= S; j++) {
      v.fromArray(P, 3 * j).applyMatrix4(DTi).sub(this.anklePoint);
      below[j] = 1 - smooth(-0.005, 0.01, v.dot(this.ankleUp));
      const phi = Math.atan2(v.dot(this.ankleFwd), v.dot(this.ankleUp)) / DEG;
      raw[j] = phi >= 0 ? smooth(ANKLE_FRONT[0], ANKLE_FRONT[1], phi) : smooth(ANKLE_BACK[0], ANKLE_BACK[1], -phi);
    }
    for (let j = 0; j <= S; j++) {
      let a = 0, b = 0;
      for (let k = 0; k <= S; k++) {
        const g = Math.exp(-0.5 * ((len[k] - len[j]) / ANKLE_EASE) ** 2);
        a += g * raw[k]; b += g;
      }
      const on = Math.min(onInsertion * len[S], len[S] - ANKLE_END);
      w[j] = Math.max(a / b, below[j] * smooth(on - ANKLE_END, on, len[j]), smooth(len[S] - 0.005, len[S], len[j]));
    }
    // (the shares only grow toward the insertion)
    for (let j = 1; j <= S; j++) w[j] = Math.max(w[j], w[j - 1]);
    // The bridge: the stretch of the path from where it starts to turn with the foot to where it
    // turns wholly with it, by length along the path at rest (the same at every angle).
    const L0 = Float64Array.from(len);
    let jlo = 0, jhi = S;
    while (jlo < S && w[jlo + 1] < 0.005) jlo++;
    while (jhi > 0 && w[jhi - 1] > 0.995) jhi--;
    if (jhi <= jlo) jhi = Math.min(S, jlo + 1);
    const lo = L0[jlo], hi = L0[jhi];
    // On the inside of the bend (the bend shortens the muscle: behind the axis as the foot
    // plantarflexes, in front of it as the foot dorsiflexes) the bridge takes a straight line
    // across, by CORD of the way: the calcaneal tendon wholly, the tendons held by retinacula
    // partly. On the outside it wraps round the joint, turned by degrees.
    const angle = 2 * Math.acos(Math.min(1, q.w));
    const dA = this.pose.ankle - this.restAnkle;
    const arm = ANKLE_ARMS[key] || 0;
    const inside = arm * dA < 0;
    const cord = inside ? (ANKLE_CORD[key] ?? ANKLE_CORD_DEFAULT) : 0;
    const gate = smooth(0, ANKLE_FADE, angle / DEG);
    const id = new THREE.Quaternion(), qq = new THREE.Quaternion(), X = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    const A = new THREE.Vector3().fromArray(P, 3 * jlo);
    const B = new THREE.Vector3().fromArray(P, 3 * jhi).sub(C).applyQuaternion(q).add(C);
    for (let j = 0; j <= S; j++) {
      if (w[j] === 0) continue;
      const j3 = 3 * j;
      qq.copy(id).slerp(q, w[j]);
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z).applyQuaternion(qq).add(C);
      if (cord > 0 && L0[j] > lo && L0[j] < hi) {
        X.copy(A).lerp(B, (L0[j] - lo) / (hi - lo));
        v.lerp(X, cord * gate);
      }
      P[j3] = v.x; P[j3 + 1] = v.y; P[j3 + 2] = v.z;
      v.fromArray(T, j3).applyQuaternion(qq).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(qq));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
    }
    // round off the corners: the path near the bridge, smoothed along its length at rest (so the
    // smoothing doesn't change with the angle), fading out near the path's ends
    const sig = ANKLE_ROUND, out = new Float64Array(P);
    for (let j = 1; j < S; j++) {
      const dist = Math.max(lo - L0[j], L0[j] - hi, 0);
      const mask = gate * (1 - smooth(1.5 * sig, 3 * sig, dist));
      if (mask === 0) continue;
      let x = 0, y = 0, z = 0, wsum = 0;
      for (let k = 0; k <= S; k++) {
        const g = Math.exp(-0.5 * ((L0[k] - L0[j]) / sig) ** 2);
        if (g < 1e-4) continue;
        x += g * P[3 * k]; y += g * P[3 * k + 1]; z += g * P[3 * k + 2]; wsum += g;
      }
      const m = mask * smooth(0, 2 * sig, Math.min(L0[j], L0[S] - L0[j]));
      out[3 * j] += m * (x / wsum - P[3 * j]); out[3 * j + 1] += m * (y / wsum - P[3 * j + 1]); out[3 * j + 2] += m * (z / wsum - P[3 * j + 2]);
    }
    P.set(out);
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
    // the cross-sections follow the path: each frame turned from the tangent it was turned to
    // onto the path's own tangent there
    const t0 = new THREE.Vector3(), t1 = new THREE.Vector3(), rq = new THREE.Quaternion();
    for (let j = 0; j <= S; j++) {
      const dist = Math.max(lo - L0[j], L0[j] - hi, 0);
      // (fading out near the path's ends, so the ends keep their bones' frames, and the tendon
      // beyond them, carried with those frames, doesn't swing)
      const m = gate * (1 - smooth(1.5 * sig, 3 * sig, dist)) * smooth(0, ANKLE_END_FRAME, Math.min(L0[j], L0[S] - L0[j]));
      if (m === 0) continue;
      const jl = Math.max(0, j - 1), jh = Math.min(S, j + 1);
      t1.set(P[3 * jh] - P[3 * jl], P[3 * jh + 1] - P[3 * jl + 1], P[3 * jh + 2] - P[3 * jl + 2]);
      if (t1.lengthSq() < 1e-14) continue;
      t1.normalize();
      t0.fromArray(T, 3 * j);
      rq.setFromUnitVectors(t0, t1);
      qq.copy(id).slerp(rq, m);
      t0.applyQuaternion(qq).toArray(T, 3 * j);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(qq));
      R[j] = mq.multiply(mr.fromArray(R[j])).elements.slice();
    }
  }

  // How far a muscle that crosses the ankle is shaped by its length alone (MuscleDeformer.update):
  // none with the ankle at rest, all of it from ANKLE_BY_LENGTH degrees either way.
  ankleByLength() {
    return smooth(0, ANKLE_BY_LENGTH, Math.abs(this.pose.ankle - this.restAnkle));
  }

  // Whether a muscle thickens inward as the ankle turns (MuscleDeformer): the soleus, under the
  // gastrocnemius' aponeurosis.
  growsInward(key) { return key === 'soleus'; }

  // How much a muscle that crosses the ankle is shortened by the ankle's turn from rest, in
  // metres: its moment arm (ANKLE_ARMS) times the angle of plantarflexion (negative as it is
  // stretched).
  ankleExcursion(key) {
    return (ANKLE_ARMS[key] || 0) * (this.restAnkle - this.pose.ankle) * DEG;
  }

  // Whether a bone turns with the foot at the subtalar joint.
  belowSubtalar(bone) { return isAncestor(this.subNode, bone); }

  // How much of each point of a muscle at rest (P, x y z in turn) turns with the foot at the
  // subtalar joint, from which side of the joint the bones nearest it lie on: 0 nearer the tibia,
  // the fibula or the talus, 1 nearer the calcaneus, the navicular or the bones beyond them, eased
  // over SUBTALAR_EASE. Only bones within `box` count.
  subtalarShare(P, box) {
    const near = (pts) => {
      const out = [];
      for (let j = 0; j < pts.length; j += 3) {
        if (pts[j] >= box.min.x && pts[j] <= box.max.x && pts[j + 1] >= box.min.y && pts[j + 1] <= box.max.y && pts[j + 2] >= box.min.z && pts[j + 2] <= box.max.z) out.push(pts[j], pts[j + 1], pts[j + 2]);
      }
      return out;
    };
    const A = near(this.abovePts), B = near(this.belowPts);
    const n = P.length / 3, w = new Float32Array(n);
    const dist = (pts, x, y, z) => {
      let best = Infinity;
      for (let j = 0; j < pts.length; j += 3) {
        const dx = x - pts[j], dy = y - pts[j + 1], dz = z - pts[j + 2];
        const q = dx * dx + dy * dy + dz * dz;
        if (q < best) best = q;
      }
      return Math.sqrt(best);
    };
    for (let i = 0; i < n; i++) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      w[i] = B.length ? (A.length ? smooth(-SUBTALAR_EASE, SUBTALAR_EASE, dist(A, x, y, z) - dist(B, x, y, z)) : 1) : 0;
    }
    return w;
  }

  // The foot's turn at the subtalar joint, now, in world space: the rotation from the talus to
  // the bones below it, and a point on the joint's axis.
  subtalarTurn() {
    const Wt = this.talus.matrixWorld.clone().multiply(this.talusRestInv);
    const W = this.calcaneus.matrixWorld.clone().multiply(this.calcRestInv).multiply(Wt.clone().invert());
    const q = new THREE.Quaternion().setFromRotationMatrix(W);
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    return { q, C: this.subPoint.clone().applyMatrix4(Wt), still: q.w > 1 - 1e-12 };
  }

  // Bend a muscle's path, already bent round the ankle, round the subtalar joint: each sample
  // turns with the foot below the talus by its share (share[j], from where that part of the
  // muscle lies at rest: subtalarShare), about the joint's axis, points and frames alike.
  bendSubtalar(path, share) {
    const { q, C, still } = this.subtalarTurn();
    if (still) return;
    const { S, P, T, R, len } = path;
    const id = new THREE.Quaternion(), qq = new THREE.Quaternion(), v = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    for (let j = 0; j <= S; j++) {
      if (share[j] === 0) continue;
      const j3 = 3 * j;
      qq.copy(id).slerp(q, share[j]);
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z).applyQuaternion(qq);
      P[j3] = C.x + v.x; P[j3 + 1] = C.y + v.y; P[j3 + 2] = C.z + v.z;
      v.fromArray(T, j3).applyQuaternion(qq).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(qq));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
    }
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // The length of a line through points at rest (pts, x y z in turn) when each turns with the
  // foot at the subtalar joint by its share, less its length at rest: how much longer the
  // subtalar joint's turn makes a tendon's course.
  subtalarStretch(pts, share) {
    const a = this.sgnS * this.subOf(this.pose) * DEG;
    if (a === 0) return 0;
    const n = pts.length / 3, cur = new THREE.Vector3(), prev = new THREE.Vector3(), r0 = new THREE.Vector3(), r1 = new THREE.Vector3();
    let d = 0;
    for (let k = 0; k < n; k++) {
      r1.fromArray(pts, 3 * k);
      cur.copy(r1).applyMatrix4(rotAbout(this.subPoint, this.subAxis, a * share[k]));
      if (k) d += cur.distanceTo(prev) - r1.distanceTo(r0);
      prev.copy(cur); r0.copy(r1);
    }
    return d;
  }

  // The leg's joints between two bones (the origin bone is the nearer the body): the world axis
  // each turns about now, the angle it has turned through, and a point on it.
  jointsBetween(originBone, insertBone) {
    const out = [];
    for (const [node, axis, angle] of [
      [this.hinge, this.kneeAxis, this.sgnK * (this.pose.knee - this.restKnee) * DEG],
      [this.rot, this.tibAxis, this.sgnR * this.krotOf(this.pose) * DEG],
      [this.ankleNode, this.ankleAxis, this.sgnA * (this.pose.ankle - this.restAnkle) * DEG],
      [this.subNode, this.subAxis, this.sgnS * this.subOf(this.pose) * DEG],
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

  get pose() {
    const p = Object.assign({}, ...this.parts.map((r) => r.pose));
    // the scapula's share of a shoulder movement, for the readout (not a pose key)
    const g = this.parts.find((r) => r.extra !== undefined);
    if (g && g.extra) Object.defineProperty(p, 'urotShare', { value: g.extra, enumerable: false });
    return p;
  }

  // The shoulder joint's rig (when there is one) tells the girdle's how far the scapula turns with
  // the arm (the scapulohumeral rhythm), and is posed after it, on the scapula.
  setPose(pose) {
    let changed = false;
    const sh = this.parts.find((r) => r.urotFor);
    for (const r of this.parts) {
      const own = {};
      for (const k of Object.keys(r.restPose)) if (pose[k] !== undefined) own[k] = pose[k];
      if (r.setPose(own, sh && r === sh.girdle ? sh.urotFor(pose) : undefined)) changed = true;
    }
    return changed;
  }

  updateMatrixWorld() {
    for (const r of this.parts) (r.top || r.humerus || r.femur).updateMatrixWorld(true);
  }
}
