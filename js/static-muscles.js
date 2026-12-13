import * as THREE from 'three';

// The muscles' shapes. Each region of the body is its own data file
// (models/static/<region>.json and .bin, built by tools/build_static_muscles.py) and loads in
// the background, so the page is usable straight away.
//
// Only the right side is stored; the left is its mirror image. Each side rides on one bone
// (`bone` in the data), so it moves with that bone. A muscle that crosses a moving joint is
// also reshaped as the joint moves (joint-rig.js).

const BELLY = new THREE.Color(0xa3323a);
const TENDON = new THREE.Color(0xe4dccb);

function readArray(buf, ref) {
  const C = { f32: Float32Array, u16: Uint16Array, u32: Uint32Array, u8: Uint8Array }[ref.type];
  return new C(buf, ref.offset, ref.count);
}

function geometryFor(def, buf, mirror) {
  const src = readArray(buf, def.positions);
  const idx = readArray(buf, def.indices);
  const tendon = readArray(buf, def.tendon);
  const pos = new Float32Array(src);
  let index = idx;
  if (mirror) {
    for (let i = 0; i < pos.length; i += 3) pos[i] = -pos[i];
    // mirroring turns the triangles inside out: reverse each one's winding
    index = new idx.constructor(idx.length);
    for (let i = 0; i < idx.length; i += 3) { index[i] = idx[i]; index[i + 1] = idx[i + 2]; index[i + 2] = idx[i + 1]; }
  }
  const col = new Float32Array(pos.length);
  for (let i = 0; i < tendon.length; i++) {
    const k = tendon[i] / 255;
    col[3 * i] = BELLY.r + (TENDON.r - BELLY.r) * k;
    col[3 * i + 1] = BELLY.g + (TENDON.g - BELLY.g) * k;
    col[3 * i + 2] = BELLY.b + (TENDON.b - BELLY.b) * k;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// restWorld: Map bone id -> the bone's world matrix in the rest pose (taken when the skeleton
// loaded), so a region that arrives while an action is playing still lands in the right place.
export async function loadStaticRegion({ url, bones, restWorld, fallback, material }) {
  const [meta, buf] = await Promise.all([
    fetch(`${url}.json`, { cache: 'no-cache' }).then((r) => r.json()),
    fetch(`${url}.bin`, { cache: 'no-cache' }).then((r) => r.arrayBuffer()),
  ]);
  const muscles = [];
  for (const def of meta.muscles) {
    const sides = {};
    const list = def.midline ? [['r', 'right', false]] : [['r', 'right', false], ['l', 'left', true]];
    for (const [key, side, mirror] of list) {
      const boneId = def.bone.replace('{s}', key);
      const bone = bones.get(boneId) || fallback;
      const rest = restWorld.get(boneId) || bone.matrixWorld;
      const label = def.midline ? def.label : `${side === 'right' ? 'Right' : 'Left'} ${def.label.toLowerCase()}`;
      const mesh = new THREE.Mesh(geometryFor(def, buf, mirror), material);
      mesh.name = label;
      mesh.userData = { kind: 'muscle', label, tendon: readArray(buf, def.tendon) };
      // the geometry is in rest-pose world coordinates: hang it on its bone by the bone's rest matrix
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(rest).invert();
      const group = new THREE.Group();
      group.name = `${label} (static)`;
      group.add(mesh);
      bone.add(group);
      sides[side] = { group, meshes: [mesh], parts: [mesh] };
    }
    muscles.push({
      id: def.id, label: def.label, gray: def.gray, kind: 'static', region: def.region, group: def.group,
      sides, actions: [],
    });
  }
  return { region: meta.region, label: meta.label, missing: meta.missing || [], muscles };
}

export const staticMaterial = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.0 });
