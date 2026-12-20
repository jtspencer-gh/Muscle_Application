"""Build the distance fields of the bones of the wrist, for keeping muscles out of them.

    pip install numpy DracoPy pygltflib libigl
    python tools/build_wrist_sdf.py

Like tools/build_ankle_sdf.py, for the right arm's lower radius and ulna, the eight carpal bones
and the bases of the metacarpals, the bones the tendons that cross the wrist pass over, from
models/skeleton.glb (the viewer mirrors them for the left), written to models/wrist_sdf.json and
models/wrist_sdf.bin. The radius' and the ulna's fields cover only their lower ends, up to REACH
above the head of the capitate, and the metacarpals' only their bases, down to REACH below it, as
the contact pass only works near the wrist (js/elbow-contact.js, used for the wrist by js/main.js).
"""
import json
import os

import igl
import numpy as np

from fit_knee_axes import load_bones

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'wrist_sdf')

STEP = 0.0015    # grid spacing, metres (the carpal bones are small)
MARGIN = 0.015   # how far the grid reaches past the bone
UNIT = 0.0002    # one step of the stored distance, metres (a byte holds +-25.4 mm)
REACH = 0.06     # how far up the forearm, and down the hand, from the wrist the fields reach
BONES = ['Radius.r', 'Ulna.r', 'Scaphoid bone.r', 'Lunate bone.r', 'Triquetrum bone.r', 'Pisiform bone.r',
         'Trapezium bone.r', 'Trapezoid bone.r', 'Capitate bone.r', 'Hamate bone.r',
         'First metacarpal bone.r', 'Second metacarpal bone.r', 'Third metacarpal bone.r',
         'Fourth metacarpal bone.r', 'Fifth metacarpal bone.r']


def main():
    bones = load_bones(GLB, set(BONES))
    wrist_y = bones['Capitate bone.r'][0].mean(0)[1]
    header = {'step': STEP, 'unit': UNIT, 'bones': {}}
    blob = bytearray()
    for name in BONES:
        V, F = bones[name]
        lo, hi = V.min(0) - MARGIN, V.max(0) + MARGIN
        hi[1] = min(hi[1], wrist_y + REACH)
        lo[1] = max(lo[1], wrist_y - REACH)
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
