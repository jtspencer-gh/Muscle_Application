import * as THREE from 'three';
import { relax } from './joint-rig.js?v=39';

// The spine: how the thoracic and lumbar vertebrae and the neck turn, how the ribs and the sternum
// go with them, and how the muscles of the trunk and the neck change shape.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
//
// The rig
// -------
// The skeleton already hangs the vertebrae as a chain on the sacrum: Sacrum ─ L5 ─ L4 ─ … ─ T1 ─ C7
// ─ … ─ the skull, and each vertebra's pivot is the centre of the disc below it, so turning a
// vertebra turns it, and everything above, about that disc. The pelvis (the sacrum and the hip
// bones, with the legs) stays still, and the neck and the head ride on T1. The pose of the trunk
// and the neck, in degrees:
//
//   spFlex  flexion, the trunk bending forward (negative is extension, back)
//   spLat   lateral flexion to the right (negative is to the left)
//   spRot   rotation to the right: the front of the chest turns to the right (negative is left)
//   nkFlex, nkLat, nkRot   the same for the neck, relative to T1 (the face turns in rotation)
//   hdFlex, hdLat          the head's nodding (flexion, negative is extension) and lateral flexion
//                          at the atlanto-occipital joint, relative to the atlas
//   hdRot                  the head's rotation at the atlanto-axial joint: the atlas, and the head
//                          on it, turning about the dens, relative to the axis
//
// Each movement is spread over the 17 joints from L5-S1 to T1-T2 in proportion to each joint's
// typical range (White and Panjabi, 1990, Clinical Biomechanics of the Spine, representative
// values: SHARE): flexion and extension mostly in the lumbar spine and at the thoracolumbar
// junction, lateral flexion fairly evenly, rotation mostly in the thoracic spine. Flexion turns
// each vertebra about the line across the body through its pivot, lateral flexion about the line
// from front to back at right angles to the spine there, rotation about the spine's own line
// there (from the pivot to the next one up). All 0 at rest, the anatomical position.
//
// The neck: its movements are spread the same way over its joints (NECK_SHARE, also from White
// and Panjabi): flexion, extension and lateral flexion over the six from C7-T1 to C2-C3, mostly
// at C4-C5 and C5-C6; rotation over those and the atlanto-axial joint (C1-C2), which takes half
// of it, as in the body (the joints below it allow only about 35 degrees). The atlas turns about
// the dens. The head rides on the atlas.
//
// The head: nodding (flexion and extension) and lateral flexion at the atlanto-occipital joint, the
// cranium turning about its pivot (the contact of the occipital condyles on the atlas), about the
// line across the body for nodding and the line from front to back at right angles to the top of
// the neck for lateral flexion. Its rotation is the atlanto-axial joint's: hdRot adds to the turn
// the atlas takes there about the dens in rotation of the neck, and the head goes with the atlas.
//
// The ribcage: each rib hangs on its own thoracic vertebra, but the first seven reach the sternum
// through their costal cartilages, so the sternum can't follow any one vertebra. It takes the
// mean turn of T1 to T7 and the shift that keeps the middle of the cartilages' sternal ends where
// those vertebrae carry them. Each of ribs 1 to 10 then turns a little at its head (the
// costovertebral joint), the least turn that takes the far end of its cartilage to where the
// sternum carries it, and the cartilage itself bends the rest of the way: each point of it goes
// with the rib at the rib's end and with the sternum at the far end, blended in between. The
// floating ribs (11 and 12) just go with their vertebrae. The clavicles hang on the sternum, and
// the shoulder girdle and the arms on them, so the shoulders go with the sternum (and keep their
// own poses relative to it).

const DEG = Math.PI / 180;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// the vertebrae that turn, from the bottom: each turns at the disc below it
export const LEVELS = ['L5', 'L4', 'L3', 'L2', 'L1', 'T12', 'T11', 'T10', 'T9', 'T8', 'T7', 'T6', 'T5', 'T4', 'T3', 'T2', 'T1'];
const vid = (l) => `Vertebra ${l}`;

// each joint's share of a movement: its typical range in degrees (White and Panjabi, 1990), the joint
// below the named vertebra (L5: L5-S1, T1: T1-T2). Flexion and extension share the same weights.
const SHARE = {
  flex: { L5: 17, L4: 16, L3: 15, L2: 14, L1: 12, T12: 12, T11: 12, T10: 9, T9: 6, T8: 6, T7: 6, T6: 5, T5: 4, T4: 4, T3: 4, T2: 4, T1: 4 },
  lat: { L5: 3, L4: 6, L3: 8, L2: 6, L1: 6, T12: 8, T11: 9, T10: 7, T9: 6, T8: 6, T7: 6, T6: 6, T5: 6, T4: 6, T3: 6, T2: 6, T1: 5 },
  rot: { L5: 1, L4: 2, L3: 2, L2: 2, L1: 2, T12: 2, T11: 2, T10: 2, T9: 4, T8: 7, T7: 8, T6: 8, T5: 8, T4: 8, T3: 8, T2: 8, T1: 9 },
};
const fraction = (key) => {
  const tot = LEVELS.reduce((s, l) => s + SHARE[key][l], 0);
  return Object.fromEntries(LEVELS.map((l) => [l, SHARE[key][l] / tot]));
};
const FRACTION = { flex: fraction('flex'), lat: fraction('lat'), rot: fraction('rot') };

// the neck's vertebrae that turn, from the bottom: each turns at the joint below it (C7: C7-T1, C2:
// C2-C3, C1: the atlanto-axial joint), and the head, which rides on the atlas
export const NECK = [
  { name: 'C7', id: 'Vertebra C7' }, { name: 'C6', id: 'Vertebra C6' }, { name: 'C5', id: 'Vertebra C5' },
  { name: 'C4', id: 'Vertebra C4' }, { name: 'C3', id: 'Vertebra C3' }, { name: 'C2', id: 'Axis (C2)' }, { name: 'C1', id: 'Atlas (C1)' },
];
// each joint's typical range in degrees (White and Panjabi, 1990: flexion and extension together,
// lateral flexion and rotation to one side); the atlanto-axial joint takes half of rotation
const NECK_SHARE = {
  flex: { C7: 9, C6: 17, C5: 20, C4: 20, C3: 15, C2: 10, C1: 0 },
  lat: { C7: 4, C6: 7, C5: 8, C4: 11, C3: 11, C2: 10, C1: 0 },
  rot: { C7: 2, C6: 6, C5: 7, C4: 7, C3: 7, C2: 3, C1: 0 },
};
const NECK_C1_ROT = 0.5;
const NECK_FRACTION = Object.fromEntries(Object.entries(NECK_SHARE).map(([key, s]) => {
  const tot = NECK.reduce((a, l) => a + s[l.name], 0), keep = key === 'rot' ? 1 - NECK_C1_ROT : 1;
  const f = Object.fromEntries(NECK.map((l) => [l.name, (keep * s[l.name]) / tot]));
  if (key === 'rot') f.C1 = NECK_C1_ROT;
  return [key, f];
}));
// the bodies the neck's muscles go with: T1 (with what the trunk's bodies hang on it), each neck
// vertebra and the head (the cranium, with the mandible and the hyoid)
export const NECK_BODIES = ['T1', ...NECK.map((l) => l.name), 'head'];

const RIB_NAMES = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth', 'Eleventh', 'Twelfth'];
const STERNUM = ['Manubrium of sternum', 'Body of sternum', 'Xiphoid process'];

// a bone mesh's vertices in the world, at rest
function restPoints(mesh, rest) {
  const pa = mesh.geometry.attributes.position, out = [], p = new THREE.Vector3();
  for (let i = 0; i < pa.count; i++) { p.fromBufferAttribute(pa, i).applyMatrix4(rest); out.push(p.clone()); }
  return out;
}
const centroid = (pts) => pts.reduce((c, p) => c.add(p), new THREE.Vector3()).divideScalar(Math.max(1, pts.length));
// a turn of `angle` about `axis` through `point`, as a matrix
const turnAbout = (point, q) => new THREE.Matrix4().makeTranslation(point.x, point.y, point.z)
  .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
  .multiply(new THREE.Matrix4().makeTranslation(-point.x, -point.y, -point.z));

export class SpineRig {
  constructor(bones, restWorld) {
    this.bones = bones;
    this.restWorld = restWorld;
    const pos = (id) => new THREE.Vector3().setFromMatrixPosition(restWorld.get(id));
    this.levels = LEVELS.map((l, k) => {
      const p = pos(vid(l));
      const up = k + 1 < LEVELS.length ? pos(vid(LEVELS[k + 1])) : pos('Vertebra C7');
      const t = up.sub(p).normalize();
      const x = new THREE.Vector3(1, 0, 0);
      return { name: l, bone: bones.get(vid(l)), pivot: p, tangent: t, flexAxis: x, latAxis: new THREE.Vector3().crossVectors(x, t).normalize() };
    });
    // the neck: as the spine, each about its own pivot; the atlas about the dens (the middle of the
    // part of the axis above the atlanto-axial joints), along the axis's line
    this.neck = NECK.map((l, k) => {
      const p = pos(l.id);
      const up = k + 1 < NECK.length ? pos(NECK[k + 1].id) : pos('Cranium');
      const t = up.sub(p).normalize();
      const x = new THREE.Vector3(1, 0, 0);
      return { name: l.name, bone: bones.get(l.id), pivot: p, tangent: t, flexAxis: x, latAxis: new THREE.Vector3().crossVectors(x, t).normalize() };
    });
    {
      const c1 = this.neck[NECK.length - 1], c2 = this.neck[NECK.length - 2];
      const dens = restPoints(bones.get('Axis (C2)'), restWorld.get('Axis (C2)')).filter((q) => q.y > c1.pivot.y && Math.abs(q.x) < 0.01);
      if (dens.length) c1.pivot = centroid(dens);
      c1.tangent = c2.tangent.clone();
      c1.latAxis = new THREE.Vector3().crossVectors(c1.flexAxis, c1.tangent).normalize();
    }
    for (const lv of this.neck) lv.offset = lv.pivot.clone().sub(pos(NECK[this.neck.indexOf(lv)].id));
    // the head, at the atlanto-occipital joint (the cranium's pivot), across the top of the neck
    {
      const t = this.neck[NECK.length - 1].tangent.clone(), x = new THREE.Vector3(1, 0, 0);
      this.head = { bone: bones.get('Cranium'), pivot: pos('Cranium'), tangent: t, flexAxis: x, latAxis: new THREE.Vector3().crossVectors(x, t).normalize() };
    }
    // the line of the spine up through the neck, for the muscles of the neck (see spineFrame)
    this.frameLevels = [...this.levels, ...this.neck];
    // (pvTilt: the pelvis' tilt, in degrees, backward (posterior) positive, about the line through
    // the centres of the two femoral heads: a companion of hip flexion near the end of its range
    // and of extension (the player sets it with the hips', HipRig's hipTilt); 0 otherwise)
    this.restPose = Object.freeze({ spFlex: 0, spLat: 0, spRot: 0, nkFlex: 0, nkLat: 0, nkRot: 0, hdFlex: 0, hdLat: 0, hdRot: 0, pvTilt: 0 });
    this.sacrum = bones.get('Sacrum');
    this.hipLine = new THREE.Vector3().setFromMatrixPosition(restWorld.get('Femur.r')).add(new THREE.Vector3().setFromMatrixPosition(restWorld.get('Femur.l'))).multiplyScalar(0.5);
    this.pose = { ...this.restPose };
    this.version = 0;
    this.posed = false;   // whether the bones stand in the pose (true) or at rest (false) now

    // the sternum and the ribs
    this.manubrium = bones.get('Manubrium of sternum');
    const sternumPts = [];
    for (const id of STERNUM) sternumPts.push(...restPoints(bones.get(id), restWorld.get(id)));
    this.ribs = [];
    for (const side of ['r', 'l']) {
      RIB_NAMES.forEach((name, k) => {
        const id = `${name} rib.${side}`, bone = bones.get(id);
        if (!bone) return;
        const rib = { id, bone, level: LEVELS.indexOf(`T${k + 1}`), n: k + 1, head: pos(id), cart: null };
        const cid = `Costal cartilage of ${name.toLowerCase()} rib.${side}`, cart = bones.get(cid);
        if (cart && k < 10) {
          const pts = restPoints(cart, restWorld.get(cid));
          let ends;
          if (k < 7) {
            // the sternal end: the part of the cartilage that meets the sternum
            const d = pts.map((p) => Math.min(...sternumPts.map((q) => p.distanceToSquared(q))));
            const lo = Math.min(...d);
            ends = pts.filter((p, i) => Math.sqrt(d[i]) < Math.sqrt(lo) + 0.004);
          } else {
            // ribs 8 to 10 join the cartilage above: the far end of the cartilage from the rib
            const c0 = pos(cid), far = Math.max(...pts.map((p) => p.distanceTo(c0)));
            ends = pts.filter((p) => p.distanceTo(c0) > far - 0.006);
          }
          const tip = centroid(ends), c0 = pos(cid);
          const geo = cart.geometry;
          const P = geo.attributes.position;
          const f = new Float32Array(P.count), axis = tip.clone().sub(c0), L2 = axis.lengthSq();
          pts.forEach((p, i) => { f[i] = smooth(0, 1, p.clone().sub(c0).dot(axis) / L2); });
          rib.cart = {
            id: cid, bone: cart, tip, f, restWorld: restWorld.get(cid),
            restPos: Float32Array.from(P.array), restNrm: geo.attributes.normal ? Float32Array.from(geo.attributes.normal.array) : null,
            bent: false,
          };
          rib.tip = tip;
        }
        this.ribs.push(rib);
      });
    }
    this.sternumRibs = this.ribs.filter((r) => r.tip && r.n <= 7);
    this.sternumTips = centroid(this.sternumRibs.map((r) => r.tip.clone()));
    // the rest local transforms of the nodes the rig sets
    this.restLocal = new Map();
    for (const b of [this.sacrum, this.manubrium, ...this.ribs.map((r) => r.bone), ...this.levels.map((l) => l.bone), ...this.neck.map((l) => l.bone), this.head.bone]) {
      this.restLocal.set(b, { p: b.position.clone(), q: b.quaternion.clone() });
    }
    this.deltas = { pelvis: new THREE.Matrix4() };
    this.computeDeltas();
  }

  isRest() { return this.pose.spFlex === 0 && this.pose.spLat === 0 && this.pose.spRot === 0 && !this.pose.pvTilt && this.neckRest(); }

  // (the neck and the head: the head's joints are at the top of the neck)
  neckRest() {
    const p = this.pose;
    return p.nkFlex === 0 && p.nkLat === 0 && p.nkRot === 0 && p.hdFlex === 0 && p.hdLat === 0 && p.hdRot === 0;
  }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    if (Object.keys(this.restPose).every((k) => p[k] === this.pose[k])) return false;
    this.pose = p;
    this.version++;
    this.computeDeltas();
    return true;
  }

  // each vertebra's turn at its own joint, for the pose (local: the parent frames are the world's at rest)
  localTurn(lv) {
    const p = this.pose, l = lv.name;
    return new THREE.Quaternion().setFromAxisAngle(lv.tangent, -p.spRot * FRACTION.rot[l] * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(lv.latAxis, p.spLat * FRACTION.lat[l] * DEG))
      .multiply(new THREE.Quaternion().setFromAxisAngle(lv.flexAxis, p.spFlex * FRACTION.flex[l] * DEG));
  }

  neckTurn(lv) {
    const p = this.pose, l = lv.name, F = NECK_FRACTION;
    // (the atlas also takes the head's rotation, at the atlanto-axial joint)
    const rot = p.nkRot * F.rot[l] + (l === 'C1' ? p.hdRot : 0);
    return new THREE.Quaternion().setFromAxisAngle(lv.tangent, -rot * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(lv.latAxis, p.nkLat * F.lat[l] * DEG))
      .multiply(new THREE.Quaternion().setFromAxisAngle(lv.flexAxis, p.nkFlex * F.flex[l] * DEG));
  }

  // the head's turn at the atlanto-occipital joint
  headTurn() {
    const p = this.pose, h = this.head;
    return new THREE.Quaternion().setFromAxisAngle(h.latAxis, p.hdLat * DEG)
      .multiply(new THREE.Quaternion().setFromAxisAngle(h.flexAxis, p.hdFlex * DEG));
  }

  // Every body's move from rest in the world (a matrix), for the pose: each vertebra (with what
  // hangs on it), the sternum (with the shoulder girdles and the arms), each rib (with its
  // cartilage's rib end), and the pelvis (still).
  computeDeltas() {
    const D = this.deltas;
    // the pelvis, tilted about the line through the centres of the femoral heads (backward tilt
    // turns it as hip flexion turns the thigh), and everything on it
    D.pelvis = this.pose.pvTilt ? turnAbout(this.hipLine, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -this.pose.pvTilt * DEG)) : new THREE.Matrix4();
    let acc = D.pelvis.clone();
    this.levelQ = [];
    for (const lv of this.levels) {
      const q = this.localTurn(lv);
      this.levelQ.push(q);
      acc = acc.clone().multiply(turnAbout(lv.pivot, q));
      D[lv.name] = acc;
    }
    // the neck, on T1, and the head on the atlas
    this.neckQ = [];
    for (const lv of this.neck) {
      const q = this.neckTurn(lv);
      this.neckQ.push(q);
      acc = acc.clone().multiply(turnAbout(lv.pivot, q));
      D[lv.name] = acc;
    }
    this.headQ = this.headTurn();
    D.head = acc.clone().multiply(turnAbout(this.head.pivot, this.headQ));
    // the sternum: the mean turn of T1 to T7, shifted so the middle of the cartilages' sternal ends
    // goes where those vertebrae carry it
    const qs = new THREE.Quaternion(0, 0, 0, 0), c = new THREE.Vector3(), tmp = new THREE.Quaternion();
    for (const r of this.sternumRibs) {
      const m = D[LEVELS[r.level]];
      tmp.setFromRotationMatrix(m);
      if (qs.x * tmp.x + qs.y * tmp.y + qs.z * tmp.z + qs.w * tmp.w < 0) tmp.set(-tmp.x, -tmp.y, -tmp.z, -tmp.w);
      qs.set(qs.x + tmp.x, qs.y + tmp.y, qs.z + tmp.z, qs.w + tmp.w);
      c.add(r.tip.clone().applyMatrix4(m));
    }
    qs.normalize();
    c.divideScalar(this.sternumRibs.length);
    const S = new THREE.Matrix4().makeRotationFromQuaternion(qs);
    const t = c.clone().sub(this.sternumTips.clone().applyMatrix4(S));
    S.setPosition(t);
    D.sternum = S;
    // the ribs: the least turn at the head that takes the cartilage's far end to the sternum's
    for (const r of this.ribs) {
      const V = D[LEVELS[r.level]];
      let M = V;
      if (r.tip) {
        const h = r.head.clone().applyMatrix4(V);
        const a = r.tip.clone().applyMatrix4(V).sub(h).normalize();
        const b = r.tip.clone().applyMatrix4(S).sub(h).normalize();
        M = turnAbout(h, new THREE.Quaternion().setFromUnitVectors(a, b)).multiply(V);
      }
      D[`rib:${r.id}`] = M;
    }
  }

  // the move of a body (bodyOf's names, or NECK_BODIES' with 'n:' before them), from rest
  delta(body) { return this.deltas[body.startsWith('n:') ? body.slice(2) : body] || this.deltas.pelvis; }

  // The bones at rest (so the joints' own rigs and the muscles' deformers work as if the trunk
  // were still), or in the pose. The caller updates the world matrices.
  toRest() {
    if (!this.posed) return;
    for (const [b, r] of this.restLocal) { b.position.copy(r.p); b.quaternion.copy(r.q); }
    this.posed = false;
  }

  toPose() {
    if (this.isRest()) { this.toRest(); this.bendCartilage(); return; }
    {
      // the sacrum (the root): local = (parent's world)^-1 * (its tilt) * (own rest world)
      const sc = this.sacrum, s = new THREE.Vector3();
      sc.parent.updateWorldMatrix(true, false);
      sc.parent.matrixWorld.clone().invert().multiply(this.deltas.pelvis).multiply(this.restWorld.get('Sacrum')).decompose(sc.position, sc.quaternion, s);
    }
    this.levels.forEach((lv, k) => { lv.bone.quaternion.copy(this.levelQ[k]); });
    // the neck's (each turns about its pivot, which for the atlas is the dens, not the bone's origin)
    this.neck.forEach((lv, k) => {
      const q = this.neckQ[k], r = this.restLocal.get(lv.bone), o = lv.offset;
      lv.bone.quaternion.copy(q);
      lv.bone.position.copy(r.p).add(o).sub(o.clone().applyQuaternion(q));
    });
    // the head (about the cranium's own origin, its pivot)
    this.head.bone.quaternion.copy(this.restLocal.get(this.head.bone).q).multiply(this.headQ);
    // the ribs and the sternum: local = (parent's world)^-1 * (own world)
    const set = (bone, parentDelta, parentId, ownDelta, id) => {
      const local = parentDelta.clone().multiply(this.restWorld.get(parentId)).invert().multiply(ownDelta).multiply(this.restWorld.get(id));
      const s = new THREE.Vector3();
      local.decompose(bone.position, bone.quaternion, s);
    };
    set(this.manubrium, this.deltas.T2, vid('T2'), this.deltas.sternum, 'Manubrium of sternum');
    for (const r of this.ribs) set(r.bone, this.deltas[LEVELS[r.level]], vid(LEVELS[r.level]), this.deltas[`rib:${r.id}`], r.id);
    this.posed = true;
    this.bendCartilage();
  }

  // the costal cartilages bend from the rib to the sternum
  bendCartilage() {
    const rest = this.isRest();
    for (const r of this.ribs) {
      const c = r.cart;
      if (!c) continue;
      const geo = c.bone.geometry, arr = geo.attributes.position.array;
      if (rest) {
        if (!c.bent) continue;
        arr.set(c.restPos);
        if (c.restNrm) geo.attributes.normal.array.set(c.restNrm), geo.attributes.normal.needsUpdate = true;
        c.bent = false;
      } else {
        const Wi = c.restWorld.clone().invert();
        const K = Wi.multiply(this.deltas[`rib:${r.id}`].clone().invert()).multiply(this.deltas.sternum).multiply(c.restWorld).elements;
        const P = c.restPos, f = c.f;
        for (let i = 0; i < f.length; i++) {
          const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2], w = f[i];
          arr[3 * i] = x + w * (K[0] * x + K[4] * y + K[8] * z + K[12] - x);
          arr[3 * i + 1] = y + w * (K[1] * x + K[5] * y + K[9] * z + K[13] - y);
          arr[3 * i + 2] = z + w * (K[2] * x + K[6] * y + K[10] * z + K[14] - z);
        }
        geo.computeVertexNormals();
        c.bent = true;
      }
      geo.attributes.position.needsUpdate = true;
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
    }
  }
}

// ------------------------------------------------------------------ the muscles of the trunk
// The trunk's bodies: the pelvis (the sacrum, the coccyx, the hip bones, and the legs, which hang
// on them), each vertebra from L5 to T1 (T1 with the neck and the head), each rib, and the sternum
// (with the clavicles, the scapulae and the arms).
export function bodyOf(obj) {
  for (let o = obj; o; o = o.parent) {
    const id = o.userData && o.userData.id;
    if (!id) continue;
    if (id === 'Sacrum') return 'pelvis';
    if (id === 'Manubrium of sternum') return 'sternum';
    if (/^(First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|Eleventh|Twelfth) rib\.[rl]$/.test(id)) return `rib:${id}`;
    const m = id.match(/^Vertebra ([TL]\d+)$/);
    if (m && LEVELS.includes(m[1])) return m[1];
  }
  return 'pelvis';
}

// The body of the neck (NECK_BODIES) a bone that rides on T1 goes with, or null for any other bone.
export function neckBodyOf(obj) {
  for (let o = obj; o; o = o.parent) {
    const id = o.userData && o.userData.id;
    if (!id) continue;
    if (id === 'Cranium') return 'head';
    const l = NECK.find((n) => n.id === id);
    if (l) return l.name;
    if (id === 'Vertebra T1') return 'T1';
    if (id === 'Sacrum') return null;
  }
  return null;
}

// Every bone's points at rest, on a grid (1 cm cells), each with its body (and, on a costal
// cartilage, how far it lies from the rib to the sternum). With neck true, only the bones that ride
// on T1 (T1, the neck and the head), each with its body of the neck (NECK_BODIES).
export class BoneGrid {
  constructor(root, restWorld, spine, neck = false) {
    this.cell = 0.01;
    this.grid = new Map();
    const cartF = new Map();
    for (const r of spine.ribs) if (r.cart) cartF.set(r.cart.bone, { f: r.cart.f, rib: `rib:${r.id}` });
    this.bodies = neck ? NECK_BODIES : ['pelvis', ...LEVELS, 'sternum', ...spine.ribs.map((r) => `rib:${r.id}`)];
    const bi = new Map(this.bodies.map((b, i) => [b, i]));
    const p = new THREE.Vector3();
    root.traverse((o) => {
      if (!o.isMesh || !o.userData || !o.userData.id || o.userData.kind === 'muscle') return;
      const rest = restWorld.get(o.userData.id);
      if (!rest) return;
      const body = bi.get(neck ? neckBodyOf(o) : bodyOf(o));
      if (body === undefined) return;
      const cf = cartF.get(o);
      const pa = o.geometry.attributes.position;
      for (let i = 0; i < pa.count; i += 1) {
        p.fromBufferAttribute(pa, i).applyMatrix4(rest);
        const k = this.key(p.x, p.y, p.z);
        let list = this.grid.get(k);
        if (!list) this.grid.set(k, (list = []));
        // body, cartilage share (-1 if none)
        list.push(p.x, p.y, p.z, body, cf ? cf.f[i] : -1);
      }
    });
    this.sternum = bi.get('sternum');
    this.cartRib = new Map();
    for (const r of spine.ribs) if (r.cart) this.cartRib.set(r.cart.bone, bi.get(`rib:${r.id}`));
  }

  key(x, y, z) { return this.ckey(Math.floor(x / this.cell), Math.floor(y / this.cell), Math.floor(z / this.cell)); }

  ckey(a, b, c) { return ((a + 512) * 1024 + (b + 512)) * 1024 + (c + 512); }

  // the nearest bone point within `reach`: { d, body, f } (f >= 0 on a cartilage, the rib then
  // being the cartilage's own rib, found from its body)
  nearest(x, y, z, reach) {
    const c = this.cell, top = Math.ceil(reach / c);
    const cx = Math.floor(x / c), cy = Math.floor(y / c), cz = Math.floor(z / c);
    let best = reach * reach, out = -1, list = null, outList = null;
    // shell by shell: once the nearest so far is within R cells, nothing further out can be nearer
    for (let R = 1; R <= top; R++) {
      for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (let e = -R; e <= R; e++) {
        if (R > 1 && Math.max(Math.abs(a), Math.abs(b), Math.abs(e)) < R) continue;
        list = this.grid.get(this.ckey(cx + a, cy + b, cz + e));
        if (!list) continue;
        for (let j = 0; j < list.length; j += 5) {
          const d = (x - list[j]) ** 2 + (y - list[j + 1]) ** 2 + (z - list[j + 2]) ** 2;
          if (d < best) { best = d; out = j; outList = list; }
        }
      }
      if (out >= 0 && best <= (R * c) ** 2) break;
    }
    return out < 0 ? null : { d: Math.sqrt(best), body: outList[out + 3], f: outList[out + 4] };
  }
}

const CONTACT = 0.008;   // a muscle within this of a bone has it as an attachment
const REACH = 0.03;
const MAX_BODIES = 10;
const NECK_K = 4;
const BANDS = 8;

// The trunk's bodies as a field over space: at every point, how much it goes with each body, the
// same for every muscle, so muscles that lie on each other (the layers of the abdominal wall, the
// back) move together. On a grid (FIELD_CELL) over the trunk, each body's distance from each node
// (through the grid, out to FIELD_REACH) gives the node's weights, by inverse distance (to the
// power FIELD_POWER, softened by FIELD_SOFT) over the bodies within FIELD_SPREAD of the nearest: so
// a point on a bone goes with that bone, and a point between bones with all of them by how near
// each is, the more evenly the further it is from bone, so the field is smooth. A vertebra holds
// only what lies near the spine (VERT_FADE): the front of the abdomen goes with the pelvis and the
// ribs, as a sheet stretched between them, not with the lumbar vertebrae behind it, whose turns
// would fold it.
// A muscle's vertex takes the field's weights where it lies, eased into the exact body of the bone
// under it within CONTACT_EASE.
const FIELD_CELL = 0.015;
const FIELD_REACH = 0.14;
const FIELD_SPREAD = [0.08, 1.5];   // the bodies within this (plus this times the nearest's distance) of the nearest
const FIELD_POWER = 2;
const FIELD_SOFT = [0.004, 1.0];    // added to the distances (plus this times the nearest's), so far from bone the field is broad
const FIELD_K = 14;
const VERT_FADE = [0.07, 0.14];
const CONTACT_EASE = [0.002, 0.006];

//
// The neck has a field of its own over its bodies (neck: true): the part of a vertex's weight that
// the trunk's field gives T1 (which carries the neck and the head) is shared out by it among T1,
// the neck's vertebrae and the head. Its box is the neck, from T1 up to the base of the skull, and
// its vertebrae hold all that lies near them (the neck is a column).
export class TrunkField {
  constructor(grid, { neck = false } = {}) {
    const h = FIELD_CELL;
    // the box: the trunk, the neck and the head, with room for the muscles on them
    const box = new THREE.Box3();
    const trunk = new Set(grid.bodies.map((b, i) => (b === 'pelvis' ? -1 : i)).filter((i) => i >= 0));
    const pts = [];
    for (const list of grid.grid.values()) for (let j = 0; j < list.length; j += 5) pts.push(list[j], list[j + 1], list[j + 2], list[j + 3]);
    if (neck) {
      // the neck's vertebrae, up to the top of the atlas
      const vert = new Set(NECK.map((l) => grid.bodies.indexOf(l.name)));
      for (let j = 0; j < pts.length; j += 4) if (vert.has(pts[j + 3])) box.expandByPoint(new THREE.Vector3(pts[j], pts[j + 1], pts[j + 2]));
      box.min.y -= 0.03;
      box.max.y += 0.05;   // the base of the skull
      box.expandByScalar(0.08);
    } else {
      for (let j = 0; j < pts.length; j += 4) if (trunk.has(pts[j + 3]) && Math.abs(pts[j]) < 0.2) box.expandByPoint(new THREE.Vector3(pts[j], pts[j + 1], pts[j + 2]));
      box.min.y -= 0.2;   // the pelvis
      box.expandByScalar(0.06);
    }
    this.box = box;
    this.h = h;
    const nx = (this.nx = Math.ceil((box.max.x - box.min.x) / h) + 1);
    const ny = (this.ny = Math.ceil((box.max.y - box.min.y) / h) + 1);
    const nz = (this.nz = Math.ceil((box.max.z - box.min.z) / h) + 1);
    const N = nx * ny * nz, nb = grid.bodies.length;
    const node = (i, j, k) => (i * ny + j) * nz + k;
    // seeds: each body's exact distance at the corners of the cells its points lie in
    const seeds = Array.from({ length: nb }, () => new Map());
    for (let p = 0; p < pts.length; p += 4) {
      const x = pts[p], y = pts[p + 1], z = pts[p + 2], b = pts[p + 3];
      const fi = (x - box.min.x) / h, fj = (y - box.min.y) / h, fk = (z - box.min.z) / h;
      const i0 = Math.floor(fi), j0 = Math.floor(fj), k0 = Math.floor(fk);
      if (i0 < 0 || j0 < 0 || k0 < 0 || i0 + 1 >= nx || j0 + 1 >= ny || k0 + 1 >= nz) continue;
      for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) for (let e = 0; e < 2; e++) {
        const id = node(i0 + a, j0 + c, k0 + e);
        const d = Math.hypot(box.min.x + (i0 + a) * h - x, box.min.y + (j0 + c) * h - y, box.min.z + (k0 + e) * h - z);
        const m = seeds[b];
        if (!(m.get(id) <= d)) m.set(id, d);
      }
    }
    // each body's distance through the grid (Dijkstra over the 26 neighbours), out to FIELD_REACH
    const offs = [];
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) for (let e = -1; e <= 1; e++) if (a || c || e) offs.push([a, c, e, h * Math.hypot(a, c, e)]);
    const dist = new Float64Array(N);
    const near = Array.from({ length: N }, () => null);   // node -> [[body, d], ...]
    for (let b = 0; b < nb; b++) {
      if (!seeds[b].size) continue;
      dist.fill(Infinity);
      const heap = new MinHeap();
      for (const [id, d] of seeds[b]) { dist[id] = d; heap.push(d, id); }
      const seen = [];
      while (heap.size) {
        const [d, id] = heap.pop();
        if (d > dist[id]) continue;
        seen.push(id);
        const k = id % nz, j = ((id - k) / nz) % ny, i = (id - k - j * nz) / (nz * ny);
        for (const [a, c, e, w] of offs) {
          const I = i + a, J = j + c, Kk = k + e;
          if (I < 0 || J < 0 || Kk < 0 || I >= nx || J >= ny || Kk >= nz) continue;
          const nd = d + w;
          if (nd > FIELD_REACH) continue;
          const q = node(I, J, Kk);
          if (nd < dist[q]) { dist[q] = nd; heap.push(nd, q); }
        }
      }
      for (const id of seen) {
        if (dist[id] === Infinity) continue;
        (near[id] || (near[id] = [])).push(b, dist[id]);
        dist[id] = Infinity;
      }
    }
    // the nodes' weights
    this.idx = new Int16Array(N * FIELD_K).fill(-1);
    this.wt = new Float32Array(N * FIELD_K);
    const cand = [];
    for (let id = 0; id < N; id++) {
      const l = near[id];
      if (!l) continue;
      let dmin = Infinity;
      for (let t = 0; t < l.length; t += 2) dmin = Math.min(dmin, l[t + 1]);
      cand.length = 0;
      const spread = FIELD_SPREAD[0] + FIELD_SPREAD[1] * dmin, soft = FIELD_SOFT[0] + FIELD_SOFT[1] * dmin;
      for (let t = 0; t < l.length; t += 2) {
        if (l[t + 1] >= dmin + spread) continue;
        // a vertebra holds only what lies near the spine: the front of the abdomen goes with the
        // pelvis and the ribs, as a sheet between them, not with the lumbar vertebrae behind it
        const fade = !neck && l[t] >= 1 && l[t] <= LEVELS.length ? 1 - smooth(VERT_FADE[0], VERT_FADE[1], l[t + 1]) : 1;
        if (fade <= 0) continue;
        cand.push([fade * (1 - smooth(dmin + 0.5 * spread, dmin + spread, l[t + 1])) * (1 - smooth(0.6 * FIELD_REACH, FIELD_REACH, l[t + 1])) / (l[t + 1] + soft) ** FIELD_POWER, l[t]]);
      }
      if (!cand.length || cand.every((c) => c[0] <= 0)) for (let t = 0; t < l.length; t += 2) if (l[t + 1] === dmin) cand.push([1, l[t]]);
      cand.sort((x, y) => y[0] - x[0]);
      const m = Math.min(FIELD_K, cand.length);
      let tot = 0;
      for (let t = 0; t < m; t++) tot += cand[t][0];
      for (let t = 0; t < m; t++) { this.idx[id * FIELD_K + t] = cand[t][1]; this.wt[id * FIELD_K + t] = cand[t][0] / tot; }
    }
  }

  // the field's weights at a point (trilinear between the nodes), added into acc (body -> weight)
  at(x, y, z, acc, scale = 1) {
    const { box, h, ny, nz } = this;
    const fi = (x - box.min.x) / h, fj = (y - box.min.y) / h, fk = (z - box.min.z) / h;
    const i0 = Math.floor(fi), j0 = Math.floor(fj), k0 = Math.floor(fk);
    if (i0 < 0 || j0 < 0 || k0 < 0 || i0 + 1 >= this.nx || j0 + 1 >= ny || k0 + 1 >= nz) return false;
    const u = fi - i0, v = fj - j0, w = fk - k0;
    let got = 0;
    for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) for (let e = 0; e < 2; e++) {
      const f = (a ? u : 1 - u) * (c ? v : 1 - v) * (e ? w : 1 - w);
      if (f <= 0) continue;
      const id = ((i0 + a) * ny + (j0 + c)) * nz + (k0 + e);
      for (let t = 0; t < FIELD_K; t++) {
        const b = this.idx[id * FIELD_K + t];
        if (b < 0) break;
        const add = scale * f * this.wt[id * FIELD_K + t];
        acc.set(b, (acc.get(b) || 0) + add);
        got += add;
      }
    }
    return got > 0;
  }
}

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const K = this.k, V = this.v;
    let i = K.length;
    K.push(key); V.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= key) break;
      K[i] = K[p]; V[i] = V[p]; i = p;
    }
    K[i] = key; V[i] = val;
  }
  pop() {
    const K = this.k, V = this.v, top = [K[0], V[0]];
    const key = K.pop(), val = V.pop();
    if (K.length) {
      let i = 0;
      const n = K.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = key;
        if (l < n && K[l] < mk) { m = l; mk = K[l]; }
        if (r < n && K[r] < mk) { m = r; mk = K[r]; }
        if (m === i) break;
        K[i] = K[m]; V[i] = V[m]; i = m;
      }
      K[i] = key; V[i] = val;
    }
    return top;
  }
}

// How a muscle's vertices go with the trunk's bodies: up to MAX_BODIES weights each, from the
// trunk's field (TrunkField), and, close to a bone, that bone's body (on a costal cartilage, its
// rib and the sternum as the cartilage itself bends). Null when the muscle lies on no bone but the
// one body it hangs on (the muscles of the limbs, the pelvis): it then just rides on its bone.
//
// The neck (neck: its BoneGrid and TrunkField over NECK_BODIES): where the neck moves, the weight a
// vertex has on T1 is shared out among T1, the neck's vertebrae and the head by the neck's own
// field (and, close to one of their bones, that bone), up to NECK_K of them (split weights). A
// muscle that lies only on bones that ride on T1, but on more than one of the neck's bodies (the
// suboccipital muscles), goes with T1 as a whole while the neck is at rest (neckOnly) and with the
// neck's bodies when it moves. The weights on the trunk's bodies alone are kept as they were, for
// while the neck is at rest.
export function trunkWeights(P, index, grid, field, spine, hangBody, neck = null) {
  const n = P.length / 3;
  const hb = grid.bodies.indexOf(hangBody);
  const hits = new Array(n);
  const touched = new Set();
  for (let i = 0; i < n; i++) {
    const hit = grid.nearest(P[3 * i], P[3 * i + 1], P[3 * i + 2], REACH);
    hits[i] = hit;
    if (hit && hit.d < CONTACT) { touched.add(hit.body); if (hit.f >= 0) touched.add(grid.sternum); }
  }
  let neckOnly = false;
  if (!touched.size || (touched.size === 1 && touched.has(hb))) {
    if (!neck || hangBody !== 'T1') return null;
    const nt = new Set();
    for (let i = 0; i < n; i++) {
      const h = neck.grid.nearest(P[3 * i], P[3 * i + 1], P[3 * i + 2], CONTACT);
      if (h) nt.add(h.body);
    }
    if (nt.size < 2) return null;
    neckOnly = true;
  }

  const idx = new Int16Array(n * MAX_BODIES).fill(-1), wt = new Float32Array(n * MAX_BODIES);
  const acc = new Map();
  const bodies = new Set();
  for (let i = 0; i < n; i++) {
    if (neckOnly) { idx[i * MAX_BODIES] = hb; wt[i * MAX_BODIES] = 1; bodies.add(hb); continue; }
    acc.clear();
    const hit = hits[i];
    const c = hit ? 1 - smooth(CONTACT_EASE[0], CONTACT_EASE[1], hit.d) : 0;
    if (c > 0) {
      if (hit.f >= 0) { acc.set(hit.body, c * (1 - hit.f)); acc.set(grid.sternum, (acc.get(grid.sternum) || 0) + c * hit.f); } else acc.set(hit.body, c);
    }
    if (c < 1 && !field.at(P[3 * i], P[3 * i + 1], P[3 * i + 2], acc, 1 - c) && c === 0) acc.set(hb, 1);
    const cand = [...acc.entries()].filter((e) => e[1] > 1e-4).sort((x, y) => y[1] - x[1]).slice(0, MAX_BODIES);
    let t = 0;
    for (const [, w] of cand) t += w;
    cand.forEach(([b, w], k) => { idx[i * MAX_BODIES + k] = b; wt[i * MAX_BODIES + k] = w / t; bodies.add(b); });
    if (!cand.length) { idx[i * MAX_BODIES] = hb; wt[i * MAX_BODIES] = 1; bodies.add(hb); }
  }

  // the neck's share of the weight on T1
  const all = [...grid.bodies, ...NECK_BODIES.map((b) => `n:${b}`)];
  let split = null;
  const t1 = grid.bodies.indexOf('T1');
  if (neck && idx.some((b) => b === t1)) {
    const nOff = grid.bodies.length, S = MAX_BODIES + NECK_K - 1;
    const sidx = new Int16Array(n * S).fill(-1), swt = new Float32Array(n * S), sb = new Set();
    for (let i = 0; i < n; i++) {
      let o = i * S;
      for (let k = 0; k < MAX_BODIES; k++) {
        const b = idx[i * MAX_BODIES + k];
        if (b < 0) break;
        const w = wt[i * MAX_BODIES + k];
        if (b !== t1) { sidx[o] = b; swt[o++] = w; sb.add(b); continue; }
        for (const [nb, s] of neckShare(neck, P[3 * i], P[3 * i + 1], P[3 * i + 2], acc)) { sidx[o] = nOff + nb; swt[o++] = w * s; sb.add(nOff + nb); }
      }
    }
    split = { idx: sidx, wt: swt, stride: S, bodies: [...sb].map((b) => all[b]) };
  }

  // For the belly's change of thickness: each vertex's height at rest, whose gradient over the
  // surface runs up the trunk, so the stretch along it is how much the muscle lengthens or shortens
  // up and down the trunk; the direction it
  // thickens in (outward from the spine, across it) and how thick it is there (its height above
  // the deepest of the muscle within 1.5 cm, measured from the spine); and how much it may
  // (not where it lies on bone).
  // (While the neck moves, outward from the line of the spine up through the neck, split.g; while it
  // is at rest, from the trunk's, g, as before the neck moved.)
  const u = new Float32Array(n), out = new THREE.Vector3();
  for (let i = 0; i < n; i++) u[i] = P[3 * i + 1];
  const outward = (levels) => {
    const g = new Float32Array(3 * n), dist = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = spineFrame(levels, P[3 * i], P[3 * i + 1], P[3 * i + 2], out);
      dist[i] = r.d;
      g[3 * i] = out.x; g[3 * i + 1] = out.y; g[3 * i + 2] = out.z;
    }
    return { g, dist };
  };
  const frames = [outward(spine.levels)];
  if (split || neckOnly) frames.push(outward(spine.frameLevels));
  const cell = 0.015, hash = new Map(), key = (a, b, c) => ((a + 512) * 1024 + (b + 512)) * 1024 + (c + 512);
  for (let i = 0; i < n; i++) {
    const k = key(Math.floor(P[3 * i] / cell), Math.floor(P[3 * i + 1] / cell), Math.floor(P[3 * i + 2] / cell));
    if (!hash.has(k)) hash.set(k, []);
    hash.get(k).push(i);
  }
  const grow = new Float32Array(n);
  for (const { g, dist } of frames) for (let i = 0; i < n; i++) {
    let lo = dist[i];
    const cx = Math.floor(P[3 * i] / cell), cy = Math.floor(P[3 * i + 1] / cell), cz = Math.floor(P[3 * i + 2] / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const l = hash.get(key(cx + a, cy + b, cz + c));
      if (!l) continue;
      for (const j of l) {
        const d2 = (P[3 * i] - P[3 * j]) ** 2 + (P[3 * i + 1] - P[3 * j + 1]) ** 2 + (P[3 * i + 2] - P[3 * j + 2]) ** 2;
        if (d2 < cell * cell && dist[j] < lo) lo = dist[j];
      }
    }
    const th = Math.min(0.03, dist[i] - lo);
    g[3 * i] *= th; g[3 * i + 1] *= th; g[3 * i + 2] *= th;
    const d = hits[i] ? hits[i].d : Infinity;
    grow[i] = smooth(CONTACT, 0.02, d);
  }
  // bands across the muscle by height at rest (BANDS, of equal numbers of vertices): their middles
  // make a line up the muscle, and the change in its length about each band is how much the muscle
  // shortens or lengthens there (its surface folds rather than shrinking, so its edges don't say)
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => u[a] - u[b]);
  const band = new Uint8Array(n);
  order.forEach((i, r) => { band[i] = Math.min(BANDS - 1, Math.floor((r * BANDS) / n)); });
  if (split) split.g = frames[1].g;
  return { idx, wt, bodies: [...bodies].map((b) => grid.bodies[b]), all, g: frames[0].g, grow, band, index, split, neckOnly };
}

// How a point shares out the weight on T1 among the neck's bodies: [[body (NECK_BODIES' index),
// share], ...], the shares adding up to 1.
function neckShare(neck, x, y, z, acc) {
  const hit = neck.grid.nearest(x, y, z, REACH);
  const c = hit ? 1 - smooth(CONTACT_EASE[0], CONTACT_EASE[1], hit.d) : 0;
  acc.clear();
  if (c > 0) acc.set(hit.body, c);
  if (c < 1 && !neck.field.at(x, y, z, acc, 1 - c)) {
    const b = hit ? hit.body : 0;
    acc.set(b, (acc.get(b) || 0) + 1 - c);
  }
  const cand = [...acc.entries()].filter((e) => e[1] > 1e-4).sort((p, q) => q[1] - p[1]).slice(0, NECK_K);
  let t = 0;
  for (const [, w] of cand) t += w;
  return cand.length ? cand.map(([b, w]) => [b, w / t]) : [[0, 1]];
}

// the middles of a muscle's bands
function bandMiddles(X, band) {
  const c = new Float64Array(3 * BANDS), m = new Float64Array(BANDS);
  for (let i = 0; i < band.length; i++) { const b = band[i]; c[3 * b] += X[3 * i]; c[3 * b + 1] += X[3 * i + 1]; c[3 * b + 2] += X[3 * i + 2]; m[b]++; }
  for (let b = 0; b < BANDS; b++) for (let a = 0; a < 3; a++) c[3 * b + a] /= m[b] || 1;
  return c;
}

// each band's stretch: the line through the bands' middles, about that band, now against at rest
function bandStretch(R, X) {
  const seg = (C, b) => Math.hypot(C[3 * b + 3] - C[3 * b], C[3 * b + 4] - C[3 * b + 1], C[3 * b + 5] - C[3 * b + 2]);
  const out = new Float32Array(BANDS);
  for (let b = 0; b < BANDS; b++) {
    const lo = Math.max(0, b - 1), hi = Math.min(BANDS - 2, b);
    let r = 0, x = 0;
    for (let s = lo; s <= hi; s++) { r += seg(R, s); x += seg(X, s); }
    out[b] = r > 1e-6 ? x / r : 1;
  }
  return out;
}

// A point's level along the spine (u: 0 at the L5-S1 disc, 1 at L4-L5, and so on, linear between
// the discs' planes), its distance from the line of the discs' centres, and (into out) the
// direction outward from that line, across the spine.
function spineFrame(L, x, y, z, out) {
  const n = L.length, p = new THREE.Vector3(x, y, z);
  const sd = (k) => p.clone().sub(L[k].pivot).dot(L[k].tangent);
  let k = 0;
  while (k + 1 < n && sd(k + 1) >= 0) k++;
  const a = sd(k), b = k + 1 < n ? sd(k + 1) : a - 0.03;
  const f = a < 0 ? 0 : Math.min(1, a / Math.max(1e-6, a - b));
  const u = a < 0 ? a / 0.03 : k + f;
  const A = L[k].pivot, B = k + 1 < n ? L[k + 1].pivot : A.clone().addScaledVector(L[k].tangent, 0.03);
  const c = A.clone().lerp(B, Math.max(0, f));
  const t = B.clone().sub(A).normalize();
  out.copy(p).sub(c);
  out.addScaledVector(t, -out.dot(t));
  const d = out.length();
  if (d > 1e-9) out.divideScalar(d); else out.set(0, 0, 1);
  return { u, d };
}

// A muscle mesh that goes with the trunk's bodies as the spine moves. It wraps the muscle's own
// shaper (its deformer for the limbs' joints, or its painter, or nothing): the player calls
// update() with the bones at rest in the trunk, so the shaper works as before; then skin(), with
// the bones in the pose, carries each vertex with its bodies (linear blend skinning). Each vertex's
// place relative to the bone the muscle hangs on is worked out the same way the shaper leaves it.
export class TrunkSkin {
  constructor({ mesh, inner, weights, spine, hang, hangRestInv, hangBody, hangNeckBody = null }) {
    this.hangNeckBody = hangNeckBody ? `n:${hangNeckBody}` : hangBody;
    this.mesh = mesh;
    this.inner = inner;
    this.w = weights;
    this.spine = spine;
    this.hang = hang;
    this.hangRestInv = hangRestInv;
    this.hangBody = hangBody;
    this.tendon = mesh.userData.tendon;
    this.pos = mesh.geometry.attributes.position;
    this.base = Float32Array.from(this.pos.array);
    this.skinned = false;
    // passed through to the panel and the console
    if (inner) for (const k of ['lengthRatio', 'partRatio']) Object.defineProperty(this, k, { get: () => inner[k] });
  }

  update(activity, parts = null, swell = 1) {
    this.activity = activity;
    this.swell = swell;
    if (this.skinned) { this.pos.array.set(this.base); this.skinned = false; this.stale = true; }
    if (this.inner) this.inner.update(activity, parts, swell);
    this.base.set(this.pos.array);
  }

  skin() {
    const geo = this.mesh.geometry;
    // (the shape to carry is the one the inner shaper, and any contact pass after it, left: a
    // contact pass runs after update)
    if (!this.skinned) this.base.set(this.pos.array);
    // with the neck at rest, a muscle that lies only on the neck and the head rides on its bone
    if (this.spine.isRest() || (this.w.neckOnly && this.spine.neckRest())) {
      if (this.stale) { this.stale = false; this.pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere(); }
      return;
    }
    // K_b = H^-1 S_b S_hang^-1 H: the move of body b relative to the hanging bone's, in the
    // mesh's own frame (H: the hanging bone's move from rest, in the pose)
    // (the neck's bodies while the neck moves, the trunk's alone, with T1 carrying the neck, while not)
    const sp = this.w.split && !this.spine.neckRest() ? this.w.split : null;
    const H = this.hang.matrixWorld.clone().multiply(this.hangRestInv), Hi = H.clone().invert();
    const Shi = this.spine.delta(sp ? this.hangNeckBody : this.hangBody).clone().invert();
    const used = sp ? sp.bodies : this.w.bodies;
    const K = this.w.all.map((b) => (used.includes(b) ? Hi.clone().multiply(this.spine.delta(b)).multiply(Shi).multiply(H).elements : null));
    const { grow, band } = this.w, B = this.base, arr = this.pos.array, n = B.length / 3;
    const { idx, wt, g } = sp || this.w, S = sp ? sp.stride : MAX_BODIES;
    const lin = this.lin || (this.lin = new Float32Array(9 * n));
    for (let i = 0; i < n; i++) {
      const x = B[3 * i], y = B[3 * i + 1], z = B[3 * i + 2];
      let ox = 0, oy = 0, oz = 0;
      const L = 9 * i;
      for (let m = 0; m < 9; m++) lin[L + m] = 0;
      for (let k = 0; k < S; k++) {
        const b = idx[i * S + k];
        if (b < 0) break;
        const w = wt[i * S + k], e = K[b];
        ox += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
        oy += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
        oz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
        lin[L] += w * e[0]; lin[L + 1] += w * e[1]; lin[L + 2] += w * e[2];
        lin[L + 3] += w * e[4]; lin[L + 4] += w * e[5]; lin[L + 5] += w * e[6];
        lin[L + 6] += w * e[8]; lin[L + 7] += w * e[9]; lin[L + 8] += w * e[10];
      }
      arr[3 * i] = ox; arr[3 * i + 1] = oy; arr[3 * i + 2] = oz;
    }
    // The belly's thickness: as the muscle shortens up and down the trunk (the stretch along the
    // gradient of its level, eased over the surface) a working belly thickens to keep its volume
    // (capped at a third) and a resting one goes slack at its own thickness; stretched, it thins
    // a little. It thickens outward from the spine, turned as its bodies turn.
    // (the stretch from the shape its own joints' deformer gave it, not from its rest shape: with a
    // hip flexed and the trunk moving (the pelvis' tilt in hip flexion), the psoas' and the
    // iliacus' change in length at the hip is already in that shape, and counting it again made
    // them jump as the trunk began to move; with the limbs at rest the two are the same)
    const kb = bandStretch(bandMiddles(B, band), bandMiddles(arr, band));
    const k = this.k || (this.k = new Float32Array(n));
    for (let i = 0; i < n; i++) k[i] = kb[band[i]];
    const ks = relax(k, this.w.index, 6);
    const a = this.activity || 0;
    let kSum = 0, kW = 0;
    for (let i = 0; i < n; i++) {
      const gr = grow[i];
      if (gr <= 0) continue;
      const ki = Math.max(0.3, ks[i]);
      if (gr > 0.5) { kSum += ki; kW++; }
      const passive = ki < 1 ? 1 : Math.pow(ki, -0.25);
      // (swell: 0 in the movements whose muscles are shaped by their length alone, the player's)
      const working = (ki < 1 ? Math.min(4 / 3, 1 / Math.sqrt(ki)) : passive) * (1 + 0.05 * a * (this.swell === undefined ? 1 : this.swell));
      const thick = passive + (working - passive) * a;
      if (thick === 1) continue;
      const m = (thick - 1) * gr * (1 - this.tendon[i] / 255), L = 9 * i;
      const gx = g[3 * i], gy = g[3 * i + 1], gz = g[3 * i + 2];
      arr[3 * i] += m * (lin[L] * gx + lin[L + 3] * gy + lin[L + 6] * gz);
      arr[3 * i + 1] += m * (lin[L + 1] * gx + lin[L + 4] * gy + lin[L + 7] * gz);
      arr[3 * i + 2] += m * (lin[L + 2] * gx + lin[L + 5] * gy + lin[L + 8] * gz);
    }
    this.trunkRatio = kW ? kSum / kW : 1;
    this.skinned = true;
    this.stale = true;
    this.pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
  }
}
