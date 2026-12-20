"""Build the distance fields of the bones of the hip, for keeping muscles out of them.

    pip install numpy DracoPy pygltflib libigl
    python tools/build_hip_sdf.py

Like tools/build_knee_sdf.py, for the right side's hip bone and the upper part of its femur from
models/skeleton.glb (the viewer mirrors them for the left), written to models/hip_sdf.json and
models/hip_sdf.bin. The femur's field covers only the part within REACH below the centre of its
head, as the hip's contact pass only works near the hip (js/elbow-contact.js, used for the hip by
js/main.js in its flexion and extension).
"""
import json
import os

import igl
import numpy as np

from fit_knee_axes import load_bones

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
AXES = os.path.join(HERE, '..', 'models', 'joint_axes.json')
OUT = os.path.join(HERE, '..', 'models', 'hip_sdf')

STEP = 0.002     # grid spacing, metres
MARGIN = 0.02    # how far the grid reaches past the bone
UNIT = 0.0002    # one step of the stored distance, metres (a byte holds +-25.4 mm)
REACH = 0.22     # how far down the femur from the centre of its head its field reaches
BONES = ['Hip bone.r', 'Femur.r']


def main():
    hip_y = json.load(open(AXES))['leg']['hip_centre'][1]
    bones = load_bones(GLB, set(BONES))
    header = {'step': STEP, 'unit': UNIT, 'bones': {}}
    blob = bytearray()
    for name in BONES:
        V, F = bones[name]
        lo, hi = V.min(0) - MARGIN, V.max(0) + MARGIN
        if name.startswith('Femur'):
            lo[1] = max(lo[1], hip_y - REACH)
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
