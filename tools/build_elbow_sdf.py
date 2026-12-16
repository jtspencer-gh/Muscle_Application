"""Build the distance fields of the bones of the elbow, for keeping muscles out of them.

    pip install numpy DracoPy pygltflib libigl
    python tools/build_elbow_sdf.py

Reads the right arm's humerus, ulna and radius from models/skeleton.glb (the viewer mirrors them for
the left) and writes models/elbow_sdf.json and models/elbow_sdf.bin. For each bone, a grid every
STEP over the bone's box, grown by MARGIN on every side, holds the signed distance from each grid point
to the bone's surface (negative inside, by the generalised winding number, so the coarse meshes
need not be closed), in steps of UNIT, clamped to what a byte holds. The viewer (js/elbow-contact.js)
reads it in the bone's own frame and interpolates it.
"""
import json
import os

import igl
import numpy as np

from fit_knee_axes import load_bones

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'elbow_sdf')

STEP = 0.002     # grid spacing, metres
MARGIN = 0.02    # how far the grid reaches past the bone
UNIT = 0.0002    # one step of the stored distance, metres (a byte holds +-25.4 mm)
BONES = ['Humerus.r', 'Ulna.r', 'Radius.r']


def main():
    bones = load_bones(GLB, set(BONES))
    header = {'step': STEP, 'unit': UNIT, 'bones': {}}
    blob = bytearray()
    for name in BONES:
        V, F = bones[name]
        lo, hi = V.min(0) - MARGIN, V.max(0) + MARGIN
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
