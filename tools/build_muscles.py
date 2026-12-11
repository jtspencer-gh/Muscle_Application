"""Build the muscle data for the viewer (biceps and triceps brachii) from the Z-Anatomy Blender file.

    pip install bpy==5.3.1 scipy
    python tools/build_muscles.py -- Z-Anatomy/Startup.blend models/muscles

Writes models/muscles.json (metadata, centrelines, joint axes) and models/muscles.bin
(vertex positions and triangle indices). Coordinates are metres, Y up, the same frame as
models/skeleton.glb, so the muscles line up with the bones without any transform.

What it computes
- Each muscle part (biceps: long and short heads; triceps: long, lateral and medial heads; both sides), smoothed with one
  level of subdivision.
- A centreline for each part: vertices are ordered by geodesic distance from the proximal
  end to the distal end over the mesh surface, binned, and the bin centroids are smoothed.
  The viewer deforms the muscle along this line.
- Tendon and belly zones from the cross-section radius along the centreline.
- Origin and insertion footprints (Z-Anatomy's "muscular insertions" patches).
- Joint axes the biceps acts on, fitted to the bone surfaces:
  * elbow flexion axis: the line that makes the humeral trochlea and capitulum closest to a
    surface of revolution (the articular surface the ulna and radius roll on);
  * forearm rotation axis: centre of the radial head to centre of the ulnar head;
  * the glenohumeral centre is the humerus pivot already in the skeleton.
  The right side is fitted and mirrored to the left: the source meshes are mirror images.
"""
import bpy, sys, json, math
import numpy as np
from scipy.spatial import cKDTree
from scipy.optimize import minimize
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

SRC, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.open_mainfile(filepath=SRC)
dg = bpy.context.evaluated_depsgraph_get()
O = bpy.data.objects


def mesh(name, subsurf=0):
    """World-space triangles of an object, converted to the viewer's Y-up frame."""
    o = O[name]
    if subsurf:
        md = o.modifiers.new('build_ss', 'SUBSURF'); md.levels = subsurf; md.render_levels = subsurf
        dg.update()
    e = o.evaluated_get(dg); m = e.to_mesh(); mw = o.matrix_world
    flip = mw.to_3x3().determinant() < 0
    V = np.array([tuple(mw @ v.co) for v in m.vertices], dtype=np.float64)
    m.calc_loop_triangles()
    F = np.array([(t.vertices[::-1] if flip else tuple(t.vertices)) for t in m.loop_triangles], dtype=np.int64)
    e.to_mesh_clear()
    if subsurf:
        o.modifiers.remove(o.modifiers['build_ss']); dg.update()
    return np.c_[V[:, 0], V[:, 2], -V[:, 1]], F


def mirror(P):
    P = np.array(P, dtype=np.float64).copy(); P[..., 0] *= -1; return P


# ---------------------------------------------------------------- joint axes
def revfit(P, p0, a0):
    """Axis (point, direction) about which the points P are closest to a surface of revolution."""
    a0 = a0 / np.linalg.norm(a0)
    ref = [0, 1, 0] if abs(a0[1]) < 0.9 else [1, 0, 0]
    e1 = np.cross(a0, ref); e1 /= np.linalg.norm(e1); e2 = np.cross(a0, e1)

    def unpack(x):
        a = a0 + x[0] * e1 + x[1] * e2; a /= np.linalg.norm(a)
        return p0 + x[2] * e1 + x[3] * e2, a

    def f(x):
        p, a = unpack(x); q = P - p; t = q @ a; r = np.linalg.norm(q - np.outer(t, a), axis=1)
        A = np.vander(t * 50, 5); c = np.linalg.lstsq(A, r, rcond=None)[0]
        return np.mean((A @ c - r) ** 2)

    best = minimize(f, np.zeros(4), method='Nelder-Mead', options=dict(xatol=1e-7, fatol=1e-15, maxiter=6000))
    p, a = unpack(best.x)
    return p, a, math.sqrt(best.fun)


def sphere_fit(P):
    A = np.c_[2 * P, np.ones(len(P))]; b = (P ** 2).sum(1)
    x = np.linalg.lstsq(A, b, rcond=None)[0]; c = x[:3]
    return c, math.sqrt(x[3] + c @ c)


def sphere_refine(V, c, radius):
    c, r = sphere_fit(V[np.linalg.norm(V - c, axis=1) < radius])
    for _ in range(6):
        Q = V[np.abs(np.linalg.norm(V - c, axis=1) - r) < 0.0015]
        if len(Q) < 30: break
        c, r = sphere_fit(Q)
    return c, r


H, _ = mesh('Humerus.r', 2); U, _ = mesh('Ulna.r', 2); R, _ = mesh('Radius.r', 2)
tR, tU, tH = cKDTree(R), cKDTree(U), cKDTree(H)
dR, _ = tR.query(H); dU, _ = tU.query(H)
cap0, _ = sphere_fit(H[(dR < 0.005) & (H[:, 1] > 1.05)])
cap, cap_r = sphere_refine(H, cap0, 0.015)
tro, tro_r = sphere_refine(H, sphere_fit(H[(dU < 0.004) & (H[:, 1] > 1.05)])[0], 0.016)
art = H[((dR < 0.006) | (dU < 0.005)) & (H[:, 1] > 1.05) & (H[:, 1] < 1.13)]
p, elbow_axis, elbow_rms = revfit(art, (cap + tro) / 2, cap - tro)
elbow_point = p + ((cap - p) @ elbow_axis) * elbow_axis          # on the axis, level with the capitulum
if elbow_axis[0] > 0: elbow_axis = -elbow_axis                      # right side: axis points laterally (-X)
# forearm rotation axis
dU2, _ = tU.query(R); dH2, _ = tH.query(R)
rhP = R[((dU2 < 0.004) | (dH2 < 0.006)) & (R[:, 1] > 1.0)]
rh_p, rh_a, rh_rms = revfit(rhP, rhP.mean(0), np.array([0, 1.0, 0]))
rh_centre = rh_p + ((cap - rh_p) @ rh_a) * rh_a                    # radial head axis, level with capitulum centre
dR3, _ = tR.query(U)
uhP = U[(dR3 < 0.004) & (U[:, 1] < 0.95)]
uh_p, uh_a, uh_rms = revfit(uhP, uhP.mean(0), np.array([0, 1.0, 0]))
uh_centre = uh_p
pron_axis = (uh_centre - rh_centre) / np.linalg.norm(uh_centre - rh_centre)   # points distally
print('elbow axis', elbow_axis.round(3), 'rms mm', round(elbow_rms * 1000, 2), 'capitulum r mm', round(cap_r * 1000, 1))
print('forearm axis', pron_axis.round(3), 'radial head axis rms', round(rh_rms * 1000, 2), 'ulnar head rms', round(uh_rms * 1000, 2))
pivots = json.load(open(OUT.rsplit('/', 1)[0] + '/joint_pivots.json')) if '/' in OUT else json.load(open('joint_pivots.json'))
gh = np.array(pivots['Humerus.r']['pivot_yup_m'])
axes = {'r': dict(shoulder_centre=gh, elbow_point=elbow_point, elbow_axis=elbow_axis,
                  forearm_point=rh_centre, forearm_axis=pron_axis, ulnar_head=uh_centre)}
axes['l'] = {k: (mirror(v) if k.endswith(('centre', 'point', 'head')) else v * np.array([-1, 1, 1])) for k, v in axes['r'].items()}
axes['l']['shoulder_centre'] = np.array(pivots['Humerus.l']['pivot_yup_m'])
axes_meta = dict(elbow_fit_rms_mm=round(elbow_rms * 1000, 2), radial_head_fit_rms_mm=round(rh_rms * 1000, 2),
                 ulnar_head_fit_rms_mm=round(uh_rms * 1000, 2), capitulum_radius_mm=round(cap_r * 1000, 1),
                 trochlea_radius_mm=round(tro_r * 1000, 1))


# ---------------------------------------------------------------- centrelines
def centreline(V, F, start, end, n=72):
    """Centreline of a tube-like mesh from the end nearest `start` to the end nearest `end`."""
    E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    w = np.linalg.norm(V[E[:, 0]] - V[E[:, 1]], axis=1)
    G = coo_matrix((w, (E[:, 0], E[:, 1])), shape=(len(V), len(V))).tocsr()
    G = G.maximum(G.T)
    i0 = int(np.argmin(np.linalg.norm(V - start, axis=1)))
    i1 = int(np.argmin(np.linalg.norm(V - end, axis=1)))
    d0 = dijkstra(G, indices=i0); d1 = dijkstra(G, indices=i1)
    t = d0 / (d0 + d1)
    edges = np.linspace(0, 1, n + 1)
    C = []
    for k in range(n):
        sel = (t >= edges[k]) & (t <= edges[k + 1])
        if sel.sum(): C.append(V[sel].mean(0))
    C = np.array(C)
    # pin the ends to the extreme vertices' neighbourhoods and smooth the interior
    C = np.vstack([V[d0 < 0.004].mean(0), C, V[d1 < 0.004].mean(0)])
    for _ in range(8):
        C[1:-1] = 0.25 * C[:-2] + 0.5 * C[1:-1] + 0.25 * C[2:]
    # resample to even spacing
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))]
    ss = np.linspace(0, s[-1], n)
    return np.c_[[np.interp(ss, s, C[:, j]) for j in range(3)]].T


def radius_profile(V, C):
    """Mean distance of the vertices from the centreline, per centreline sample."""
    tree = cKDTree(C)
    d, idx = tree.query(V)
    prof = np.zeros(len(C))
    for k in range(len(C)):
        sel = idx == k
        prof[k] = np.median(d[sel]) if sel.sum() > 3 else np.nan
    ok = ~np.isnan(prof)
    return np.interp(np.arange(len(C)), np.flatnonzero(ok), prof[ok])


def zones(C, prof, thick=0.0062):
    """Arc-length positions where the belly starts and ends (cross-section radius crosses `thick`)."""
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))]
    p = np.convolve(prof, np.ones(5) / 5, mode='same')
    peak = int(np.argmax(p))
    a = peak
    while a > 0 and p[a] > thick: a -= 1
    b = peak
    while b < len(p) - 1 and p[b] > thick: b += 1
    return float(s[a]), float(s[b]), float(s[-1])


# ---------------------------------------------------------------- muscle parts
def side_name(name, s):
    return name.replace('{s}', s)

# One entry per muscle. Patch names use {s} for the side letter (r or l). A part either runs
# to the muscle's insertion, or "joins" another part partway (its distal end merges into it).
# "host": the part whose curve also drives this part's belly, so heads swell as one.
MUSCLES = [
    dict(id='biceps_brachii', label='Biceps brachii', region='Upper limb', group='Arm · anterior compartment',
         outward='anterior', insertion_bone='Radius', wrap=True, contact='forearm',
         insertion='Biceps brachii muscle.e{s}',
         parts=[
             dict(id='long', label='Long head', obj='Long head of biceps brachii.{s}',
                  origin='Long head of biceps brachii.o{s}', origin_bone='Scapula'),
             # Z-Anatomy has only one short-head origin patch (right scapula, named .ol): mirrored for the left.
             dict(id='short', label='Short head', obj='Short head of biceps brachii.{s}',
                  origin={'r': ('Short head of biceps brachii.ol', False), 'l': ('Short head of biceps brachii.ol', True)},
                  origin_bone='Scapula', joins='long', host='long'),
         ]),
    dict(id='triceps_brachii', label='Triceps brachii', region='Upper limb', group='Arm · posterior compartment',
         outward='posterior', insertion_bone='Ulna', wrap=False, contact='elbow',
         insertion='Triceps brachii muscle.e{s}',
         parts=[
             dict(id='long', label='Long head', obj='Long head of triceps brachii.{s}',
                  origin='Long head of triceps brachii.o{s}', origin_bone='Scapula', tendons_m=(0.03, 0.045)),
             dict(id='lateral', label='Lateral head', obj='Lateral head of triceps brachii.{s}',
                  origin='Lateral head of triceps brachii.o{s}', origin_bone='Humerus', host='long', tendons_m=(0.008, 0.04)),
             dict(id='medial', label='Medial head', obj='Medial head of triceps brachii.{s}',
                  origin='Medial head of triceps brachii.o{s}', origin_bone='Humerus', host='long', tendons_m=(0.0, 0.012),
                  start='top'),  # its origin is a long strip on the humerus: run the line from its top
         ]),
]


def patch_mesh(spec, s):
    if isinstance(spec, dict):
        name, flip = spec[s]
        V, F = mesh(name)
        return (mirror(V), F[:, ::-1]) if flip else (V, F)
    return mesh(side_name(spec, s))


blob = bytearray()
def put(arr, dtype):
    global blob
    a = np.ascontiguousarray(arr, dtype=dtype)
    while len(blob) % 4: blob += b'\0'
    off = len(blob); blob += a.tobytes()
    return {'offset': off, 'count': int(a.size), 'type': {np.float32: 'f32', np.uint16: 'u16', np.uint32: 'u32'}[dtype]}

out_muscles = []
for M in MUSCLES:
    sides = {}
    for s in 'rl':
        insP = patch_mesh(M['insertion'], s)
        ins = insP[0].mean(0)
        parts = {}
        origins = {}
        for P in M['parts']:
            origins[P['id']] = patch_mesh(P['origin'], s)
            V, F = mesh(side_name(P['obj'], s), 1)
            distal = V[np.argmin(V[:, 1])] if 'joins' in P else ins
            start = V[np.argmax(V[:, 1])] if P.get('start') == 'top' else origins[P['id']][0].mean(0)
            C = centreline(V, F, start, distal)
            prof = radius_profile(V, C)
            sA, sB, L = zones(C, prof)
            if 'tendons_m' in P:
                # flat muscles (triceps) have no thin tendon to find by radius: lengths from anatomy
                sA, sB = P['tendons_m'][0], L - P['tendons_m'][1]
            sC = np.r_[0, np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))]
            if 'tendons_m' in P:
                tw = 1 - np.minimum(np.clip((sC - sA) / 0.012 + 0.5, 0, 1), np.clip((sB - sC) / 0.012 + 0.5, 0, 1))
            else:
                x = np.clip((prof - 0.0052) / (0.0085 - 0.0052), 0, 1); tw = 1 - x * x * (3 - 2 * x)
            parts[P['id']] = dict(V=V, F=F, C=C, prof=prof, sA=sA, sB=sB, L=L, tw=tw)
            print(M['id'], s, P['id'], len(V), 'verts', 'length %.1f cm' % (L * 100),
                  'belly %.1f-%.1f cm' % (sA * 100, sB * 100), 'max radius %.1f mm' % (prof.max() * 1000))
        out_parts = []
        for P in M['parts']:
            p = parts[P['id']]
            extra = {}
            if 'joins' in P:
                Cj = parts[P['joins']]['C']; sj = np.r_[0, np.cumsum(np.linalg.norm(np.diff(Cj, axis=0), axis=1))]
                extra = {'joins': P['joins'], 'join_at_m': round(float(sj[int(np.argmin(np.linalg.norm(Cj - p['C'][-1], axis=1)))]), 5)}
            if 'host' in P: extra['host'] = P['host']
            out_parts.append({
                'id': P['id'], 'label': P['label'], 'origin_bone': P['origin_bone'],
                'positions': put(p['V'], np.float32),
                'indices': put(p['F'], np.uint16 if len(p['V']) < 65536 else np.uint32),
                'centreline': np.round(p['C'], 5).tolist(),
                'radius_profile_m': np.round(p['prof'], 5).tolist(),
                'tendon_weight': np.round(p['tw'], 3).tolist(),
                'belly_start_m': round(p['sA'], 5), 'belly_end_m': round(p['sB'], 5), 'length_m': round(p['L'], 5),
                **extra,
            })
        marks = []
        for P in M['parts']:
            V, F = origins[P['id']]
            marks.append({'id': P['id'] + '_origin', 'kind': 'origin', 'bone': f"{P['origin_bone']}.{s}", 'centre': np.round(V.mean(0), 5).tolist(),
                          'positions': put(V, np.float32), 'indices': put(F, np.uint16)})
        V, F = insP
        marks.append({'id': 'insertion', 'kind': 'insertion', 'bone': f"{M['insertion_bone']}.{s}", 'centre': np.round(V.mean(0), 5).tolist(),
                      'positions': put(V, np.float32), 'indices': put(F, np.uint16)})
        sides[s] = {'parts': out_parts, 'attachments': marks,
                    'axes': {k: np.round(v, 6).tolist() for k, v in axes[s].items()}}
    out_muscles.append({k: M[k] for k in ('id', 'label', 'region', 'group', 'outward', 'insertion_bone', 'wrap', 'contact')} | {'sides': sides})

meta = {
    'units': 'metres, +Y up, body faces +Z, left is +X (same frame as skeleton.glb)',
    'source': 'Z-Anatomy Startup.blend (CC BY-SA 4.0), derived from BodyParts3D (CC BY-SA 2.1 JP)',
    'axis_fit': axes_meta,
    'muscles': out_muscles,
}
json.dump(meta, open(OUT + '.json', 'w'), indent=1)
open(OUT + '.bin', 'wb').write(bytes(blob))
print('wrote', OUT + '.json', OUT + '.bin', len(blob), 'bytes')
