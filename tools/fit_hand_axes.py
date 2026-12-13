"""Fit the axes the fingers and the thumb turn about, and add them to models/joint_axes.json.

    pip install numpy scipy DracoPy pygltflib
    python tools/fit_hand_axes.py

Reads the right hand's bones from models/skeleton.glb (the viewer mirrors them for the left)
and writes the "hand" entry of models/joint_axes.json, leaving the arm's axes as they are.

  PIP and DIP joints of the fingers, IP joint of the thumb (hinges): a surface of revolution is
      fitted to the head of the nearer bone (its vertices within 3 mm of the farther bone); its axis
      is the joint's axis, placed level with the middle of the articular surface.
  MCP joints of the fingers (condyloid; only flexion is played): the centre is a sphere fitted to
      the head of the metacarpal; the axis runs through it parallel to the same finger's fitted PIP
      axis, at right angles to the metacarpal. (The heads are too round for a surface of revolution
      to say which way the axis runs.)
  CMC joint of the thumb (saddle; abduction is played): the bone mesh is too coarse to resolve the
      saddle's two curvatures, so abduction turns in the plane at right angles to the palm that
      holds the first metacarpal, about an axis across the base of that bone, at the centre of
      curvature of its articular surface in that plane (a quadric fitted to the surface).

Each joint also stores `toward`, the direction its flexion (abduction for the CMC) brings the
farther bone: the palm's normal for the fingers and for thumb abduction; for the thumb's IP joint,
the thumb's palmar side (from the extensor pollicis longus tendon to the flexor pollicis longus
tendon, read from models/static/forearm). The viewer takes the sign of each turn from it.
"""
import json
import math
import os
import re

import DracoPy
import numpy as np
import pygltflib
from scipy.optimize import minimize
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'joint_axes.json')

FINGERS = {2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth'}
METACARPAL = {1: 'First', 2: 'Second', 3: 'Third', 4: 'Fourth', 5: 'Fifth'}


def load_bones(path):
    """Bone id -> vertices in world coordinates (the skeleton's nodes carry translations only)."""
    g = pygltflib.GLTF2().load(path)
    blob = g.binary_blob()
    parent = {c: i for i, n in enumerate(g.nodes) for c in (n.children or [])}

    def world(i):
        t = np.zeros(3)
        while i is not None:
            n = g.nodes[i]
            assert not n.rotation or all(abs(x) < 1e-9 for x in n.rotation[:3]), n.name
            if n.translation:
                t += n.translation
            i = parent.get(i)
        return t

    out = {}
    for i, n in enumerate(g.nodes):
        if n.mesh is None:
            continue
        V = []
        for p in g.meshes[n.mesh].primitives:
            bv = g.bufferViews[p.extensions['KHR_draco_mesh_compression']['bufferView']]
            dm = DracoPy.decode(blob[bv.byteOffset: bv.byteOffset + bv.byteLength])
            V.append(np.array(dm.points, dtype=np.float64).reshape(-1, 3))
        out[n.name] = np.vstack(V) + world(i)
    return out


def load_muscles(base):
    """Muscle id -> vertices (right side) of a region of models/static."""
    meta = json.load(open(base + '.json'))
    buf = open(base + '.bin', 'rb').read()
    return {m['id']: np.frombuffer(buf, np.float32, m['positions']['count'], m['positions']['offset']).reshape(-1, 3).astype(np.float64)
            for m in meta['muscles']}


def revfit(P, p0, a0, deg=2):
    """Axis (point, direction) about which the points P are closest to a surface of revolution."""
    a0 = a0 / np.linalg.norm(a0)
    ref = [0, 1, 0] if abs(a0[1]) < 0.9 else [1, 0, 0]
    e1 = np.cross(a0, ref); e1 /= np.linalg.norm(e1); e2 = np.cross(a0, e1)

    def unpack(x):
        a = a0 + x[0] * e1 + x[1] * e2; a /= np.linalg.norm(a)
        return p0 + x[2] * e1 + x[3] * e2, a

    def f(x):
        p, a = unpack(x); q = P - p; t = q @ a; r = np.linalg.norm(q - np.outer(t, a), axis=1)
        A = np.vander(t * 50, deg + 1); c = np.linalg.lstsq(A, r, rcond=None)[0]
        return np.mean((A @ c - r) ** 2)

    best = minimize(f, np.zeros(4), method='Nelder-Mead', options=dict(xatol=1e-8, fatol=1e-16, maxiter=8000))
    p, a = unpack(best.x)
    return p, a, math.sqrt(best.fun)


def sphere_fit(P):
    A = np.c_[2 * P, np.ones(len(P))]; b = (P ** 2).sum(1)
    x, res, *_ = np.linalg.lstsq(A, b, rcond=None); c = x[:3]
    r = math.sqrt(x[3] + c @ c)
    return c, r, math.sqrt(np.mean((np.linalg.norm(P - c, axis=1) - r) ** 2))


def unit(v):
    return v / np.linalg.norm(v)


def main():
    B = {k[:-2]: v for k, v in load_bones(GLB).items() if k.endswith('.r')}

    def near(a, b, mm=3.0):
        d, _ = cKDTree(B[b]).query(B[a])
        return B[a][d < mm / 1000]

    # the palm's normal (it faces forward, +Z, in the anatomical position): the plane through the
    # head of the capitate and the heads of the second and fifth metacarpals
    cap = B['Capitate bone'].mean(0)
    head = lambda f: near(f'{METACARPAL[f]} metacarpal bone', f'Proximal phalanx of {FINGERS[f]} finger of hand', 4).mean(0)
    palm = unit(np.cross(head(2) - cap, head(5) - cap))
    if palm[2] < 0:
        palm = -palm
    across = unit(B['Fifth metacarpal bone'].mean(0) - B['Second metacarpal bone'].mean(0))

    joints, fit = {}, {}

    def hinge(key, near_bone, far_bone, toward):
        # start from the axis at right angles to the bone and to the way it flexes
        art = near(near_bone, far_bone)
        along = unit(B[far_bone].mean(0) - B[near_bone].mean(0))
        guess = unit(np.cross(toward, along))
        p, a, rms = revfit(art, art.mean(0), guess)
        p = p + ((art.mean(0) - p) @ a) * a
        if a @ guess < 0:
            a = -a
        joints[key] = dict(near=near_bone, far=far_bone, point=p, axis=a, toward=toward)
        fit[key] = dict(rms_mm=round(rms * 1000, 2), points=len(art))
        return a

    for f, name in FINGERS.items():
        mc, pp = f'{METACARPAL[f]} metacarpal bone', f'Proximal phalanx of {name} finger of hand'
        mp, dp = f'Middle phalanx of {name} finger of hand', f'Distal phalanx of {name} finger of hand'
        pip = hinge(f'PIP{f}', pp, mp, palm)
        hinge(f'DIP{f}', mp, dp, palm)
        art = near(mc, pp, 4)
        c, r, rms = sphere_fit(art)
        shaft = unit(art.mean(0) - B[mc].mean(0))
        a = unit(pip - (pip @ shaft) * shaft)
        joints[f'MCP{f}'] = dict(near=mc, far=pp, point=c, axis=a, toward=palm)
        fit[f'MCP{f}'] = dict(rms_mm=round(rms * 1000, 2), points=len(art), radius_mm=round(r * 1000, 1))

    # thumb IP joint: flexion turns the tip toward the thumb's palmar side, where the flexor pollicis
    # longus tendon runs (its extensor runs on the back)
    pp1, dp1 = 'Proximal phalanx of first finger of hand', 'Distal phalanx of first finger of hand'
    thumb = unit(B[dp1].mean(0) - B[pp1].mean(0))
    M = load_muscles(os.path.join(HERE, '..', 'models', 'static', 'forearm'))
    tree = cKDTree(B[pp1])
    on = lambda m: M[m][tree.query(M[m])[0] < 0.006].mean(0)
    palmar = on('flexor_pollicis_longus') - on('extensor_pollicis_longus')
    hinge('IP1', pp1, dp1, unit(palmar - (palmar @ thumb) * thumb))

    # thumb CMC joint, abduction
    mc1 = 'First metacarpal bone'
    base = near(mc1, 'Trapezium bone')
    shaft = unit(near(mc1, pp1).mean(0) - base.mean(0))
    dv = unit(palm - (palm @ shaft) * shaft)            # the plane of palmar abduction: shaft and dv
    axis = unit(np.cross(shaft, dv))
    o = base.mean(0)
    q = base - o
    h, u, v = q @ shaft, q @ dv, q @ axis
    A = np.c_[u * u, u * v, v * v, u, v, np.ones(len(u))]
    s, *_ = np.linalg.lstsq(A, h, rcond=None)
    rms = math.sqrt(np.mean((A @ s - h) ** 2))
    k = 2 * s[0]                                         # curvature of the base in the plane of abduction
    rad = 1 / abs(k)
    # the surface faces the trapezium (proximally); a base that is convex toward it has its centre
    # of curvature distal to the surface, in the metacarpal
    centre = o + (s[5] + math.copysign(rad, k)) * shaft
    joints['CMC1'] = dict(near='Trapezium bone', far=mc1, point=centre, axis=axis, toward=palm)
    fit['CMC1'] = dict(rms_mm=round(rms * 1000, 2), points=len(base), radius_mm=round(float(rad) * 1000, 1))

    data = json.load(open(OUT))
    rnd = lambda x: [round(float(t), 6) for t in x]
    data['hand'] = {
        'source': 'Fitted to the bones in models/skeleton.glb by tools/fit_hand_axes.py (see its notes).',
        'fit': fit,
        'joints': {k: dict(near=j['near'], far=j['far'], point=rnd(j['point']), axis=rnd(j['axis']), toward=rnd(j['toward']))
                   for k, j in joints.items()},
    }
    text = json.dumps(data, indent=2)
    text = re.sub(r'\[\s+([-\d.e,\s]+?)\s+\]', lambda m: '[' + ', '.join(m.group(1).split()).replace(',,', ',') + ']', text)
    text = re.sub(r'\{\s+((?:"\w+": [-\d.e]+,?\s*)+?)\s*\}', lambda m: '{ ' + ' '.join(m.group(1).split()) + ' }', text)
    with open(OUT, 'w') as f:
        f.write(text + '\n')
    for k, v in fit.items():
        print(k, v)


if __name__ == '__main__':
    main()
