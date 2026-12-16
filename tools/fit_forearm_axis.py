"""Refit the axis the forearm turns about (pronation and supination), in models/joint_axes.json.

    pip install numpy scipy DracoPy pygltflib
    python tools/fit_forearm_axis.py

The radius turns about a line through the centre of the radial head (where it spins in its ring
ligament against the ulna's radial notch) and the centre of the head of the ulna (round which the
lower end of the radius sweeps). Each centre is the centre of a circle fitted to the bone's
outline in a thin slice across the forearm (the outermost vertex in each 10 degrees round the
old axis, fitted by least squares):
  * the radial head: the slice from 4 to 8 mm below the top of the radius;
  * the ulnar head: a 6 mm slice centred 8 mm above the old axis' point at the ulnar head.
They are written as the arm's "pronation_point" (the radial head's centre) and "pronation_axis"
(from it to the ulnar head's centre). The arm's "forearm_point" and "forearm_axis" (from
tools/build_muscles.py at commit 9797498) stay as they are: the viewer still takes the forearm's
long line from them, to set the wrist's axes square to it. As a turning axis, that line passed
about 5 mm wide of the radial head's centre, so the head swung round in a circle as the forearm
turned and the neck of the radius cut up to 5 mm into the ulna in full pronation.
Reads the right arm's bones from models/skeleton.glb (the viewer mirrors them for the left).
"""
import json
import math
import os
import re

import numpy as np

from fit_hand_axes import load_bones, GLB, OUT


def unit(v):
    return v / np.linalg.norm(v)


def circle_centre(P, p0, a, e1, e2, t0, t1):
    """Centre (world) and radius of the circle fitted to the outline of P's slice t0..t1 along a."""
    q = P - p0
    t = q @ a
    s = q[(t >= t0) & (t <= t1)]
    x, y = s @ e1, s @ e2
    k = (np.floor((np.arctan2(y, x) + math.pi) / (2 * math.pi) * 36).astype(int)) % 36
    r2 = x * x + y * y
    pts = []
    for b in range(36):
        m = np.where(k == b)[0]
        if len(m):
            j = m[np.argmax(r2[m])]
            pts.append((x[j], y[j]))
    pts = np.array(pts)
    A = np.c_[pts, np.ones(len(pts))]
    D, E, F = np.linalg.lstsq(A, -(pts ** 2).sum(1), rcond=None)[0]
    cx, cy = -D / 2, -E / 2
    rad = math.sqrt(cx * cx + cy * cy - F)
    rms = math.sqrt(np.mean((np.hypot(pts[:, 0] - cx, pts[:, 1] - cy) - rad) ** 2))
    return p0 + a * (t0 + t1) / 2 + e1 * cx + e2 * cy, rad, rms


def main():
    bones = load_bones(GLB)
    R, U = bones['Radius.r'], bones['Ulna.r']
    data = json.load(open(OUT))
    arm = data['arm']
    p0 = np.array(arm['forearm_point'], float)
    a = unit(np.array(arm['forearm_axis'], float))
    if a[1] > 0:
        a = -a
    e1 = unit(np.array([1.0, 0, 0]) - a * a[0])
    e2 = np.cross(a, e1)
    top = (R - p0) @ a
    r_min = top.min()
    head, rr, rrms = circle_centre(R, p0, a, e1, e2, r_min + 0.004, r_min + 0.008)
    tu = (np.array(arm['ulnar_head'], float) - p0) @ a
    uhead, ur, urms = circle_centre(U, p0, a, e1, e2, tu - 0.011, tu - 0.005)
    axis = unit(uhead - head)
    rnd = lambda x: [round(float(t), 6) for t in x]
    arm['pronation_point'] = rnd(head)
    arm['pronation_axis'] = rnd(axis)
    data['fit']['pronation_radial_head_radius_mm'] = round(rr * 1000, 1)
    data['fit']['pronation_radial_head_rms_mm'] = round(rrms * 1000, 2)
    data['fit']['pronation_ulnar_head_radius_mm'] = round(ur * 1000, 1)
    data['fit']['pronation_ulnar_head_rms_mm'] = round(urms * 1000, 2)
    data['source'] = ('Fitted to the Z-Anatomy bone meshes by tools/build_muscles.py at commit 9797498 (the earlier animated '
                      'version): a surface of revolution fitted to the humeral articular surface (capitulum and trochlea) '
                      'for the elbow, and to the radial head and the ulnar head for the forearm. The axis the forearm '
                      'turns about (pronation) is fitted by tools/fit_forearm_axis.py, through the centres of the radial '
                      'head and the ulnar head.')
    text = json.dumps(data, indent=2)
    text = re.sub(r'\[\s+([-\d.e,\s]+?)\s+\]', lambda m: '[' + ', '.join(m.group(1).split()).replace(',,', ',') + ']', text)
    text = re.sub(r'\{\s+((?:"\w+": [-\d.e]+,?\s*)+?)\s*\}', lambda m: '{ ' + ' '.join(m.group(1).split()) + ' }', text)
    with open(OUT, 'w') as f:
        f.write(text + '\n')
    print('radial head centre', rnd(head), 'radius', round(rr * 1000, 1), 'mm, rms', round(rrms * 1000, 2))
    print('ulnar head centre', rnd(uhead), 'radius', round(ur * 1000, 1), 'mm, rms', round(urms * 1000, 2))
    print('moved the axis', round(float(np.linalg.norm(np.cross(head - p0, a))) * 1000, 1), 'mm at the radial head')


if __name__ == '__main__':
    main()
