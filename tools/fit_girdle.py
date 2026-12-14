"""Fit how the shoulder girdle moves, and add it to models/joint_axes.json.

    pip install numpy scipy DracoPy pygltflib
    python tools/fit_girdle.py

Reads the right side's bones from models/skeleton.glb (the viewer mirrors them for the left) and
writes the "girdle" entry of models/joint_axes.json, leaving everything else as it is.

  The clavicle turns at the sternoclavicular joint, about the centre of its disc (the clavicle's
      pivot): elevation about the anteroposterior axis (Neumann), protraction
      about the vertical.
  The scapula turns at the acromioclavicular joint, about the centre of its capsule (the
      scapula's pivot), and glides on the chest wall: an ellipsoid fitted to the outer surface of
      ribs 2 to 9 of both sides (the points of their convex hull), taken as upright above the root
      of the scapula's spine. Its turn is the one that keeps the root of the spine and the
      inferior angle at their rest distance from the wall, gives the upward rotation asked for
      (the ISB's, Wu and others, 2005: the second of the scapula's Y-X-Z Euler angles relative to
      the thorax) and the tilt asked for, by weighted least squares (GirdleRig.solve does the
      same in the viewer, each frame).
  The clavicle's share of upward rotation: elevation and protraction in proportion to it, fitted
      over 0 to 60 degrees so the scapula's internal rotation changes little, with a posterior
      tilt of 0.4 degrees for each degree (Ludewig and others, 2009).
  Elevation: the acromioclavicular joint's rise for each degree at the sternoclavicular joint,
      with the clavicle brought forward enough to halve how far the scapula would swing in toward
      the spine. Protraction: how far the root of the spine moves for each degree; the limits are
      30 degrees of protraction and the root of the spine 3 cm from the midline in retraction.
"""
import json
import math
import os
import re

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation as Rot

from fit_knee_axes import load_bones

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'joint_axes.json')
ORDS = ['Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth']
TILT_PER_DEG = 0.4
Y_WEIGHT = float(os.environ.get('YW', 0.3))
UROT_MAX = 60
RETRACTION_GAP = 0.03     # retraction stops when the root of the spine is this far from the midline
PROTRACTION_MAX = 30      # degrees at the sternoclavicular joint (textbook 15 to 30)


def node_world(name):
    import pygltflib
    g = pygltflib.GLTF2().load(GLB)
    parent = {c: i for i, n in enumerate(g.nodes) for c in (n.children or [])}
    i = next(k for k, n in enumerate(g.nodes) if n.name == name)
    t = np.zeros(3)
    while i is not None:
        t += g.nodes[i].translation or 0
        i = parent.get(i)
    return t


def main():
    names = {f'{o} rib.{s}' for o in ORDS for s in 'rl'} | {'Scapula.r', 'Clavicle.r'}
    B = load_bones(GLB, names)
    R = np.vstack([B[f'{o} rib.{s}'][0] for o in ORDS for s in 'rl'])
    H = R[np.unique(ConvexHull(R).simplices)]

    def dist(x, P):
        P = np.atleast_2d(P)
        q = np.sqrt((((P - x[:3]) / x[3:]) ** 2).sum(1))
        return (q - 1) * np.linalg.norm(P - x[:3], axis=1) / q

    ell = least_squares(dist, np.r_[H.mean(0), (H.max(0) - H.min(0)) / 2], args=(H,)).x
    ell_rms = math.sqrt(np.mean(dist(ell, H) ** 2))
    f = lambda P: dist(ell, P)

    SC = node_world('Clavicle.r')
    AC = node_world('Scapula.r')
    S = B['Scapula.r'][0]
    AI = S[S[:, 1].argmin()]
    # the root of the spine: the most medial point of the ridge that stands furthest behind the
    # plane of the blade, taken to the medial border
    c = S.mean(0)
    n = np.linalg.svd(S - c)[2][2]
    if n[2] > 0:
        n = -n                       # toward the back
    behind = (S - c) @ n
    spine = S[behind > np.percentile(behind, 93)]
    root = spine[spine[:, 0].argmax()]   # medial is +X on the right
    band = S[np.abs(S[:, 1] - root[1]) < 0.006]
    TS = band[band[:, 0].argmax()]
    # above the root of the spine, the chest wall is taken as upright (the cross-section of the
    # ellipsoid there): the ellipsoid closes over the top of the ribcage, where the elevated
    # scapula rides on the first ribs and the muscles of the neck instead
    cap = TS[1]
    upper = S[S[:, 0] > np.percentile(S[:, 0], 70)]
    SA = upper[upper[:, 1].argmax()]

    def f(P):
        P = np.array(np.atleast_2d(P), dtype=float)
        P[:, 1] = np.minimum(P[:, 1], cap)
        return dist(ell, P)

    e = np.array([0, 0, 1.0])     # elevation about the anteroposterior axis through the joint
    if Rot.from_rotvec(e * 0.3).apply(AC - SC)[1] < (AC - SC)[1]:
        e = -e                      # elevation raises the acromial end
    up = np.array([0, 1.0, 0])
    if Rot.from_rotvec(up * 0.3).apply(AC - SC)[2] < (AC - SC)[2]:
        up = -up                    # protraction brings it forward

    # the scapula's frame (ISB): Z from the root of the spine to the acromioclavicular joint,
    # X at right angles to the plane of the root, the inferior angle and that joint (forward),
    # Y up. The thorax's: X forward, Y up, Z to the right (-X here).
    Zs = (AC - TS) / np.linalg.norm(AC - TS)
    Xs = np.cross(AI - TS, AC - TS)
    Xs /= np.linalg.norm(Xs)
    if Xs[2] < 0:
        Xs = -Xs
    Ys = np.cross(Zs, Xs)
    F0 = np.c_[Xs, Ys, Zs]
    T = np.c_[[0, 0, 1], [0, 1, 0], [-1, 0, 0]]

    def euler(Q):
        return Rot.from_matrix(T.T @ Q.as_matrix() @ F0).as_euler('YXZ', degrees=True)

    e0 = euler(Rot.identity())
    def euler(Q):
        # the ISB's Y-X-Z angles of the scapula relative to the thorax (degrees)
        return Rot.from_matrix(T.T @ Q.as_matrix() @ F0).as_euler('YXZ', degrees=True)

    e0 = euler(Rot.identity())

    def place(a, b, w, P):
        Qc = Rot.from_rotvec(up * math.radians(b)) * Rot.from_rotvec(e * math.radians(a))
        ac = SC + Qc.apply(AC - SC)
        Qs = Qc * Rot.from_rotvec(w)
        return ac + Qs.apply(np.atleast_2d(P) - AC), Qs

    fTS, fAI = f(TS)[0], f(AI)[0]

    def residuals(a, b, w, th, tilt):
        # the scapula's turn at the acromioclavicular joint: its upward rotation as asked (nearly
        # exactly), its tilt as asked, and the root of its spine and its inferior angle on the
        # chest wall (degrees against millimetres); the viewer solves the same (GirdleRig.solve)
        P, Qs = place(a, b, w, np.vstack([TS, AI]))
        E = euler(Qs) - e0
        d = f(P)
        return [100 * (E[1] - sgnU * th), E[2] - tilt, 1000 * (d[0] - fTS), 1000 * (d[1] - fAI)]

    def solve(a, b, th, tilt, w0=np.zeros(3)):
        return least_squares(lambda w: residuals(a, b, w, th, tilt), w0, xtol=1e-12, ftol=1e-12).x

    # signs: upward rotation moves the inferior angle laterally (-X); posterior tilt brings it forward
    sgnU = 1
    w = solve(0, 0, 10, 0)
    if (place(0, 0, w, AI)[0][0] - AI)[0] > 0:
        sgnU = -1
    Qt = Rot.from_matrix(F0 @ Rot.from_euler('z', 10, degrees=True).as_matrix() @ F0.T)
    tilt_sign = 1 if (euler(Qt) - e0)[2] * ((Qt.apply(AI - AC) - (AI - AC))[2]) > 0 else -1

    # the clavicle's share of upward rotation: in proportion to it (elevation ke and protraction
    # kp degrees per degree), fitted over the whole range at once so that the scapula's internal
    # rotation stays as it is and both its points stay on the chest wall
    grid = list(range(5, UROT_MAX + 1, 5))

    def soft(k):
        out, w = [], np.zeros(3)
        for th in grid:
            w = solve(k[0] * th, k[1] * th, th, tilt_sign * TILT_PER_DEG * th, w)
            r = residuals(k[0] * th, k[1] * th, w, th, tilt_sign * TILT_PER_DEG * th)
            _, Qs = place(k[0] * th, k[1] * th, w, AC)
            out += [Y_WEIGHT * (euler(Qs) - e0)[0], r[2], r[3]]
        return out

    k = least_squares(soft, [0.15, -0.4], diff_step=1e-3).x
    table = [[0, 0.0, 0.0]]
    w = np.zeros(3)
    for th in grid:
        a, b = k[0] * th, k[1] * th
        w = solve(a, b, th, tilt_sign * TILT_PER_DEG * th, w)
        P, Qs = place(a, b, w, S)
        r = residuals(a, b, w, th, tilt_sign * TILT_PER_DEG * th)
        table.append([th, round(a, 2), round(b, 2)])
        print(f'upward rotation {th:2d}: clavicle elevation {a:5.1f}, protraction {b:5.1f}; '
              f'contacts {r[2]:5.1f} {r[3]:5.1f} mm, scapula min gap {1000 * f(P).min():5.1f} mm, angles {np.round(euler(Qs) - e0, 1)}')

    # elevation: the acromioclavicular joint's rise, by clavicle elevation. Elevated about the
    # anteroposterior axis alone, the clavicle would swing the scapula in toward the spine (its
    # acromial end comes in as it rises, the clavicle's length being fixed), so it protracts with
    # it, by as much as halves that: at 10 cm the root of the spine comes about 3 cm toward the
    # midline instead of 6.
    elev = []
    last_b = 0.0
    for a in range(-20, 61, 5):
        x0 = place(a, 0, solve(a, 0, 0, 0), TS)[0][0][0] - TS[0]

        def off(b):
            w = solve(a, b[0], 0, 0)
            return [place(a, b[0], w, TS)[0][0][0] - TS[0] - 0.5 * x0]
        b = least_squares(off, [last_b]).x[0] if a > 0 else 0.0
        last_b = b
        ac = place(a, b, np.zeros(3), AC)[0][0]
        w = solve(a, b, 0, 0)
        _, Qs = place(a, b, w, AC)
        elev.append([a, round(float(ac[1] - AC[1]) * 100, 2), round(float(b), 2)])
        print(f'elevation {a:3d}: rise {100 * (ac[1] - AC[1]):5.1f} cm, protraction {b:5.1f}, scapula angles {np.round(euler(Qs) - e0, 1)}')
    prot = []
    for b in range(-30, PROTRACTION_MAX + 1, 5):
        w = solve(0, b, 0, 0)
        P = place(0, b, w, TS)[0][0]
        d = np.linalg.norm(P - TS) * (1 if b >= 0 else -1)
        prot.append([b, round(float(d) * 100, 2), round(float(abs(P[0])) * 100, 2)])
    # the limits: retraction until the root of the spine is RETRACTION_GAP from the midline
    rx = [(b, d, x) for b, d, x in prot if b <= 0]
    lim_r = None
    for (b1, d1, x1), (b2, d2, x2) in zip(rx, rx[1:]):
        if x1 <= RETRACTION_GAP * 100 <= x2:
            lim_r = d1 + (d2 - d1) * (RETRACTION_GAP * 100 - x1) / (x2 - x1)
    lim_p = prot[-1][1]
    print('elevation (deg, cm):', elev)
    print('protraction (deg, cm, root of spine from midline cm):', prot)
    print(f'limits: protraction {lim_p:.1f} cm, retraction {-lim_r:.1f} cm')

    r6 = lambda v: [round(float(x), 6) for x in v]
    out = json.load(open(OUT))
    out['girdle'] = {
        'source': 'tools/fit_girdle.py: the chest wall an ellipsoid fitted to the outer surface of ribs 2 to 9; '
                  'the scapula glides on it at the root of its spine and its inferior angle.',
        'sc_point': r6(SC), 'ac_point': r6(AC),
        'elevation_axis': r6(e), 'protraction_axis': r6(up),
        'thorax': {'centre': r6(ell[:3]), 'radii': r6(ell[3:]), 'fit_rms_mm': round(ell_rms * 1000, 1)},
        'root_of_spine': r6(TS), 'inferior_angle': r6(AI), 'superior_angle': r6(SA),
        'scapula_frame': [r6(F0[:, k]) for k in range(3)],
        'upright_above': round(float(cap), 6),
        'upward_rotation_sign': sgnU,
        'tilt_per_degree': round(tilt_sign * TILT_PER_DEG, 3),
        'upward_rotation_clavicle': table,
        'elevation_rise_cm': elev,
        'protraction_cm': [[b, d] for b, d, _ in prot],
        'limits_cm': {'protraction': round(lim_p, 1), 'retraction': round(-lim_r, 1)},
    }
    text = json.dumps(out, indent=2)
    text = re.sub(r'\[\s+([-\d.e,\s]+?)\s+\]', lambda m: '[' + ', '.join(m.group(1).split()).replace(',,', ',') + ']', text)
    text = re.sub(r'\{\s+((?:"\w+": [-\d.e]+,?\s*)+?)\s*\}', lambda m: '{ ' + ' '.join(m.group(1).split()) + ' }', text)
    with open(OUT, 'w') as fh:
        fh.write(text + '\n')


if __name__ == '__main__':
    main()
