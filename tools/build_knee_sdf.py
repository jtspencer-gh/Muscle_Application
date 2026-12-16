"""Build the distance fields of the bones of the knee, for keeping muscles out of them.

    pip install numpy DracoPy pygltflib libigl
    python tools/build_knee_sdf.py

Like tools/build_elbow_sdf.py, for the right leg's femur, tibia, fibula and patella from
models/skeleton.glb (the viewer mirrors them for the left), written to models/knee_sdf.json and
models/knee_sdf.bin. Each field covers only the part of its bone within REACH of the knee (up and
down the leg, from the knee's flexion axis), as the contact pass only works near the knee
(js/elbow-contact.js, used for the knee by js/main.js).
"""
import json
import os

import igl
import numpy as np

from fit_knee_axes import load_bones

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
AXES = os.path.join(HERE, '..', 'models', 'joint_axes.json')
OUT = os.path.join(HERE, '..', 'models', 'knee_sdf')

STEP = 0.002     # grid spacing, metres
MARGIN = 0.02    # how far the grid reaches past the bone
UNIT = 0.0002    # one step of the stored distance, metres (a byte holds +-25.4 mm)
REACH = 0.2      # how far up and down from the knee the fields reach
BONES = ['Femur.r', 'Tibia.r', 'Fibula.r', 'Patella.r']


def main():
    knee_y = json.load(open(AXES))['leg']['knee_point'][1]
    bones = load_bones(GLB, set(BONES))
    header = {'step': STEP, 'unit': UNIT, 'bones': {}}
    blob = bytearray()
    for name in BONES:
        V, F = bones[name]
        lo, hi = V.min(0) - MARGIN, V.max(0) + MARGIN
        lo[1] = max(lo[1], knee_y - REACH)
        hi[1] = min(hi[1], knee_y + REACH)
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
        header['bones'][name.split('.')[0]] = {'origin': [round(float(x), 6) for x in lo], 'dims': [int(x) for x in dims], 'offset': len(blob)}
        blob += q.tobytes()
        print(name, 'dims', dims.tolist(), 'cells', len(q), 'inside', int((d < 0).sum()))
    with open(OUT + '.bin', 'wb') as f:
        f.write(blob)
    with open(OUT + '.json', 'w') as f:
        json.dump(header, f, indent=1)
        f.write('\n')


if __name__ == '__main__':
    main()
