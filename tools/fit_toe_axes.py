"""Fit the axes the toes turn about at their MTP joints, and add them to models/joint_axes.json.

    pip install numpy scipy DracoPy pygltflib
    python tools/fit_toe_axes.py

Reads the right foot's bones from models/skeleton.glb (the viewer mirrors them for the left) and
writes the "toes" entry of the "leg" entry of models/joint_axes.json, leaving everything else as
it is.

  Flexion and extension of each toe at its metatarsophalangeal (MTP) joint. The joint's centre is
      a sphere fitted to the head of the metatarsal (its vertices within 4 mm of the proximal
      phalanx). The heads are too round on the coarse bone mesh to say which way the axis runs:
      the fit of a surface of revolution is about as good (within 0.2 to 0.6 mm) whichever way
      the axis runs at right angles to the metatarsal, and as the part of the head taken changes
      from 3 to 6 mm of the phalanx, the best direction jumps by about 90 degrees for the big
      toe and the fifth, and for the others stays 45 to 80 degrees from level, which no hinge of
      a toe is. So, as for the fingers' MCP joints, the axis runs through the fitted centre at
      right angles to the metatarsal, here level with the ground (the skeleton stands with the
      sole flat): each toe flexes and extends in the upright plane of its metatarsal.
  Each joint also stores `toward`, the way flexion brings the toe (toward the sole), from which
  the viewer takes the sign of the turn, and `beyond`, the phalanges the toe's line runs through
  to its tip (the tendons of the toes ride on that line in the viewer).
  The rest pose is taken as neutral (0): the skeleton stands with its toes flat on the ground.
  The rest angle stored is how far the proximal phalanx stands extended from the line of the
  metatarsal there, for the record.
"""
import json
import math
import os
import re

import numpy as np
from scipy.spatial import cKDTree

from fit_hand_axes import load_bones, sphere_fit, unit

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'joint_axes.json')

METATARSAL = {1: 'First', 2: 'Second', 3: 'Third', 4: 'Fourth', 5: 'Fifth'}
TOE = {1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth'}
UP = np.array([0.0, 1.0, 0.0])


def main():
    B = {k[:-2]: v for k, v in load_bones(GLB).items() if k.endswith('.r')}

    def near(a, b, mm):
        d, _ = cKDTree(B[b]).query(B[a])
        return B[a][d < mm / 1000]

    joints, fit = {}, {}
    for f in range(1, 6):
        mt = f'{METATARSAL[f]} metatarsal bone'
        pp = f'Proximal phalanx of {TOE[f]} finger of foot'
        beyond = [pp] + ([f'Middle phalanx of {TOE[f]} finger of foot'] if f > 1 else []) + [f'Distal phalanx of {TOE[f]} finger of foot']
        head = near(mt, pp, 4)
        centre, radius, sph_rms = sphere_fit(head)
        shaft = unit(head.mean(0) - B[mt].mean(0))        # along the metatarsal, toward the toe
        level = unit(np.cross(shaft, UP))                  # at right angles to it, level with the ground
        entry = dict(sphere_radius_mm=round(radius * 1000, 1), sphere_rms_mm=round(sph_rms * 1000, 2), points=len(head))
        axis, point = level, centre
        # the axis points to the person's left (+X), as the others do
        if axis[0] < 0:
            axis = -axis
        # flexion brings the toe toward the sole
        toward = unit(np.cross(axis, shaft))
        if toward[1] > 0:
            toward = -toward
        # the rest angle: how far the proximal phalanx stands extended from the metatarsal's line,
        # seen along the axis
        ph = unit(B[pp].mean(0) - point)
        sh = unit(shaft - (shaft @ axis) * axis)
        ph = unit(ph - (ph @ axis) * axis)
        entry['rest_extension_deg'] = round(math.degrees(math.acos(min(1.0, sh @ ph))) * (1 if (ph - sh) @ toward < 0 else -1), 1)
        key = f'MTP{f}'
        joints[key] = dict(near=mt, far=pp, beyond=beyond, point=point, axis=axis, toward=toward)
        fit[key] = entry

    data = json.load(open(OUT))
    rnd = lambda x: [round(float(t), 6) for t in x]
    data['leg']['toes'] = {
        'source': 'Fitted to the metatarsal heads in models/skeleton.glb by tools/fit_toe_axes.py (see its notes).',
        'fit': fit,
        'joints': {k: dict(near=j['near'], far=j['far'], beyond=j['beyond'], point=rnd(j['point']), axis=rnd(j['axis']), toward=rnd(j['toward']))
                   for k, j in joints.items()},
    }
    text = json.dumps(data, indent=2)
    text = re.sub(r'\[\s+([-\d.e,\s]+?)\s+\]', lambda m: '[' + ', '.join(m.group(1).split()).replace(',,', ',') + ']', text)
    text = re.sub(r'\{\s+((?:"\w+": [-\d.e]+,?\s*)+?)\s*\}', lambda m: '{ ' + ' '.join(m.group(1).split()) + ' }', text)
    with open(OUT, 'w') as fh:
        fh.write(text + '\n')
    for k, v in fit.items():
        print(k, v, joints[k]['axis'].round(3))


if __name__ == '__main__':
    main()
