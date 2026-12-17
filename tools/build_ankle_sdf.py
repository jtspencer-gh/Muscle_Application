"""Build the distance fields of the bones of the ankle, for keeping muscles out of them.

    pip install numpy DracoPy pygltflib libigl
    python tools/build_ankle_sdf.py

Like tools/build_knee_sdf.py, for the right leg's lower tibia and fibula and the bones of the
foot the ankle's muscles pass over (the talus, the calcaneus, the navicular, the cuboid and the
cuneiforms) from models/skeleton.glb (the viewer mirrors them for the left), written to
models/ankle_sdf.json and models/ankle_sdf.bin. The tibia's and the fibula's fields cover only
their lower ends, up to REACH above the ankle's axis, as the contact pass only works near the
ankle (js/elbow-contact.js, used for the ankle by js/main.js).
"""
import json
import os

import igl
import numpy as np

from fit_knee_axes import load_bones

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
AXES = os.path.join(HERE, '..', 'models', 'joint_axes.json')
OUT = os.path.join(HERE, '..', 'models', 'ankle_sdf')

STEP = 0.002     # grid spacing, metres
MARGIN = 0.02    # how far the grid reaches past the bone
UNIT = 0.0002    # one step of the stored distance, metres (a byte holds +-25.4 mm)
REACH = 0.12     # how far up the leg from the ankle the tibia's and the fibula's fields reach
BONES = ['Tibia.r', 'Fibula.r', 'Talus.r', 'Calcaneus.r', 'Navicular bone.r', 'Cuboid bone.r',
         'Medial cuneiform bone.r', 'Intermediate cuneiform bone.r', 'Lateral cuneiform bone.r']


def main():
    ankle_y = json.load(open(AXES))['leg']['ankle']['point'][1]
    bones = load_bones(GLB, set(BONES))
    header = {'step': STEP, 'unit': UNIT, 'bones': {}}
    blob = bytearray()
    for name in BONES:
        V, F = bones[name]
        lo, hi = V.min(0) - MARGIN, V.max(0) + MARGIN
        hi[1] = min(hi[1], ankle_y + REACH)
        dims = np.ceil((hi - lo) / STEP).astype(int) + 1
        xs = [lo[k] + STEP * np.arange(dims[k]) for k in range(3)]
        # x fastest, then y, then z
        Z, Y, X = np.meshgrid(xs[2], xs[1], xs[0], indexing='ij')
        P = np.stack([X.ravel(), Y.ravel(), Z.ravel()], 1)
        d2, _, _ = igl.point_mesh_squared_distance(P, V, F.astype(np.int64))
        d = np.sqrt(d2)
        w = igl.winding_number(V, F.astype(np.int64), P)
        d[w > 0.5] *= -1
        q = np.clip(np.round(d / UNIT), -127, 127).astype(np.int8)
        header['bones'][name[:-2]] = {'origin': [round(float(x), 6) for x in lo], 'dims': [int(x) for x in dims], 'offset': len(blob)}
        blob += q.tobytes()
        print(name, 'dims', dims.tolist(), 'cells', len(q), 'inside', int((d < 0).sum()))
    with open(OUT + '.bin', 'wb') as f:
        f.write(blob)
    with open(OUT + '.json', 'w') as f:
        json.dump(header, f, indent=1)
        f.write('\n')


if __name__ == '__main__':
    main()
