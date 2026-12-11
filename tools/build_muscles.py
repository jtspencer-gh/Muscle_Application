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
    dict(id='biceps_brachii', keep=0.06, label='Biceps brachii', region='Upper limb', group='Arm · anterior compartment',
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
    dict(id='triceps_brachii', keep=0.05, label='Triceps brachii', region='Upper limb', group='Arm · posterior compartment',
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

# ---------------------------------------------------------------- flat muscles (sheets)
from scipy.sparse.linalg import spsolve


def laplace(V, E, fixed_idx, fixed_val):
    """Harmonic field on the mesh (edges E, weights 1/length) with the given vertices held fixed."""
    w = 1.0 / np.maximum(np.linalg.norm(V[E[:, 0]] - V[E[:, 1]], axis=1), 5e-4)
    n = len(V)
    W = coo_matrix((w, (E[:, 0], E[:, 1])), shape=(n, n)).tocsr()
    W = W.maximum(W.T)
    L = (coo_matrix((np.asarray(W.sum(1)).ravel(), (np.arange(n), np.arange(n))), shape=(n, n)) - W).tocsr()
    x = np.zeros(n)
    x[fixed_idx] = fixed_val
    free = np.setdiff1d(np.arange(n), fixed_idx)
    rhs = -L[free][:, fixed_idx] @ x[fixed_idx]
    x[free] = spsolve(L[free][:, free].tocsc(), rhs)
    return x


def bone_points(names):
    P = []
    for n in names:
        if n in O and O[n].type == 'MESH':
            P.append(mesh(n)[0])
    return np.vstack(P)


def line_param(P, k=10):
    """Position of each point along the curve-like cloud P, 0 to 1, from one end to the other
    (geodesic over a nearest-neighbour graph; the start is the point farthest from any other)."""
    k = min(k, len(P) - 1)
    dd, nn = cKDTree(P).query(P, k=k + 1)
    G = coo_matrix((dd[:, 1:].ravel(), (np.repeat(np.arange(len(P)), k), nn[:, 1:].ravel())), shape=(len(P),) * 2).tocsr()
    G = G.maximum(G.T)

    def dist(i):
        g = dijkstra(G, indices=i)
        bad = ~np.isfinite(g)
        if bad.any():                                  # pieces of the cloud that the graph does not join
            ok = np.flatnonzero(~bad)
            d2, j = cKDTree(P[ok]).query(P[bad])
            g[bad] = g[ok][j] + d2
        return g
    a = int(np.argmax(dist(int(np.argmax(P[:, 1])))))
    g = dist(a)
    return (g - g.min()) / (g.max() - g.min())


def merged_mesh(names, voxel=0.0008, keep=0.18):
    """One watertight surface from several touching meshes (Z-Anatomy splits the trapezius in
    three): voxel remesh of their union, lightly smoothed and simplified. No seams remain."""
    from scipy.sparse.csgraph import connected_components
    Vs, Fs, off = [], [], 0
    for n in names:
        V, F = mesh(n); Vs.append(V); Fs.append(F + off); off += len(V)
    me = bpy.data.meshes.new('merged'); me.from_pydata(np.vstack(Vs).tolist(), [], np.vstack(Fs).tolist()); me.update()
    ob = bpy.data.objects.new('merged', me); bpy.context.scene.collection.objects.link(ob)
    md = ob.modifiers.new('rm', 'REMESH'); md.mode = 'VOXEL'; md.voxel_size = voxel
    sm = ob.modifiers.new('sm', 'SMOOTH'); sm.factor = 0.5; sm.iterations = 3
    dc = ob.modifiers.new('dc', 'DECIMATE'); dc.ratio = keep
    e = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()); m = e.to_mesh(); m.calc_loop_triangles()
    V = np.array([tuple(v.co) for v in m.vertices]); F = np.array([tuple(t.vertices) for t in m.loop_triangles])
    e.to_mesh_clear()
    E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    _, lab = connected_components(coo_matrix((np.ones(len(E)), (E[:, 0], E[:, 1])), shape=(len(V),) * 2), directed=False)
    big = np.argmax(np.bincount(lab))
    keepv = lab == big
    remap = -np.ones(len(V), int); remap[keepv] = np.arange(keepv.sum())
    F = remap[F[keepv[F].all(1)]]
    print('   merged %d meshes into one surface of %d vertices' % (len(names), keepv.sum()))
    return V[keepv], F


def simplified(V, F, keep, seam=0.0015):
    """Fewer triangles for the same surface (edge collapse down to `keep` of the faces). The
    vertices where separate pieces meet are held in place, so the seam links still find them."""
    from scipy.sparse.csgraph import connected_components
    E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    _, lab = connected_components(coo_matrix((np.ones(len(E)), (E[:, 0], E[:, 1])), shape=(len(V),) * 2), directed=False)
    hold = np.zeros(len(V), bool)
    if lab.max() > 0:
        pr = np.array(sorted(cKDTree(V).query_pairs(seam)))
        pr = pr[lab[pr[:, 0]] != lab[pr[:, 1]]]
        hold[pr.ravel()] = True
    me = bpy.data.meshes.new('simp'); me.from_pydata(V.tolist(), [], F.tolist()); me.update()
    ob = bpy.data.objects.new('simp', me); bpy.context.scene.collection.objects.link(ob)
    vg = ob.vertex_groups.new(name='free'); vg.add(np.flatnonzero(~hold).tolist(), 1.0, 'REPLACE')
    dc = ob.modifiers.new('dc', 'DECIMATE'); dc.ratio = keep; dc.vertex_group = 'free'; dc.vertex_group_factor = 1000
    e = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()); m = e.to_mesh(); m.calc_loop_triangles()
    V2 = np.array([tuple(v.co) for v in m.vertices]); F2 = np.array([tuple(t.vertices) for t in m.loop_triangles])
    e.to_mesh_clear()
    print('   simplified %d vertices to %d (%d seam vertices held)' % (len(V), len(V2), hold.sum()))
    return V2, F2


def sheet_part(P, s):
    """Fibre coordinates for a flat muscle: t (origin 0 to insertion 1) and u (across the fibres),
    and the mid-surface 'strands' along which the muscle deforms."""
    if 'objs' in P:
        V, F = merged_mesh([o.replace('{s}', s) for o in P['objs']], keep=P.get('merge_keep', 0.18))
    else:
        V, F = mesh(P['obj'].replace('{s}', s), P.get('subsurf', 0))
    if P.get('origin_from_side', s) != s:
        # this side's patches are incomplete: the other side's, mirrored
        dO, _ = cKDTree(mirror(bone_points([b.replace('{s}', P['origin_from_side']) for b in P['origin_bones']]))).query(V)
    else:
        dO, _ = cKDTree(bone_points([b.replace('{s}', s) for b in P['origin_bones']])).query(V)
    dI, _ = cKDTree(bone_points([b.replace('{s}', s) for b in P['insertion_bones']])).query(V)
    isO = (dO < P.get('origin_gap', 0.003)) | (V[:, 0] > -P.get('midline', 0.0015))
    isI = (dI < P.get('insertion_gap', 0.005)) & ~isO
    # The mesh can come in pieces that meet along seams (the latissimus has three): join
    # vertices of different pieces that touch, so the fields run across the seams.
    from scipy.sparse.csgraph import connected_components
    E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    _, lab = connected_components(coo_matrix((np.ones(len(E)), (E[:, 0], E[:, 1])), shape=(len(V),) * 2), directed=False)
    if lab.max() > 0:
        pairs = np.array(sorted(cKDTree(V).query_pairs(0.0015)))
        pairs = pairs[lab[pairs[:, 0]] != lab[pairs[:, 1]]]
        E = np.vstack([E, pairs])
        print('   %d pieces joined by %d seam links' % (lab.max() + 1, len(pairs)))
    # keep the insertion set to its own end of the muscle (bones can touch the sheet elsewhere)
    t0 = laplace(V, E, np.r_[np.flatnonzero(isO), np.flatnonzero(isI)], np.r_[np.zeros(isO.sum()), np.ones(isI.sum())])
    isI &= t0 > 0.5
    # drop stray specks of contact away from the main insertion
    from scipy.sparse.csgraph import connected_components as cc_
    ii = np.flatnonzero(isI)
    pairs = np.array(sorted(cKDTree(V[ii]).query_pairs(0.005)))
    if len(pairs):
        _, lb = cc_(coo_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(len(ii),) * 2), directed=False)
        big = np.bincount(lb)
        keep = big[lb] >= 0.1 * big.max()
        if (~keep).any():
            print('   dropped %d stray insertion vertices' % (~keep).sum())
        isI[ii[~keep]] = False
    iO, iI = np.flatnonzero(isO), np.flatnonzero(isI)
    t = laplace(V, E, np.r_[iO, iI], np.r_[np.zeros(len(iO)), np.ones(len(iI))])
    # u along the origin line, then along the insertion line in the order the fibres arrive
    uO = line_param(V[iO])
    if V[iO][np.argmin(uO), 1] < V[iO][np.argmax(uO), 1]:
        uO = 1 - uO                                   # u = 0 at the upper end of the origin
    u1 = laplace(V, E, iO, uO)
    rI = line_param(V[iI])
    if 'insertion_starts_at' in P:
        # the fibres from the top of the origin insert at this end of the insertion line
        dS, _ = cKDTree(bone_points([P['insertion_starts_at'].replace('{s}', s)])).query(V[iI])
        if dS[np.argmin(rI)] > dS[np.argmax(rI)]:
            rI = 1 - rI
        print('   insertion line starts on', P['insertion_starts_at'])
    if 'insertion_start_dir' in P:
        # the fibres from the top of the origin insert at the end of the insertion line that lies
        # furthest this way (the deltoid's front fibres on the front limb of its V)
        dd = V[iI] @ np.array(P['insertion_start_dir'], float)
        if dd[np.argmin(rI)] < dd[np.argmax(rI)]:
            rI = 1 - rI
    # Pair the two lines so the fibres do not cross: follow the fibre direction (steepest
    # ascent of t) from points along the origin and see where on the insertion they arrive.
    nb = [[] for _ in range(len(V))]
    for a_, b_ in E:
        nb[a_].append(b_); nb[b_].append(a_)
    rpos = dict(zip(iI.tolist(), rI))
    us, land = [], []
    for x in np.linspace(0.05, 0.95, 10):
        i = int(iO[np.argmin(np.abs(uO - x))])
        for _ in range(5000):
            if i in rpos: break
            j = max(nb[i], key=lambda j: (t[j] - t[i]) / (np.linalg.norm(V[j] - V[i]) + 1e-9))
            if t[j] <= t[i]: break
            i = j
        if i in rpos:
            us.append(x); land.append(rpos[i])
    c = np.corrcoef(us, land)[0, 1] if len(us) > 2 else 0
    if 'insertion_starts_at' in P or 'insertion_start_dir' in P:
        c = 1
    elif abs(c) < 0.5:
        # too few fibres arrived to tell: fall back on the harmonic field's order at the insertion
        c = np.corrcoef(rI, u1[iI])[0, 1]
        print('   fibre pairing from the harmonic field (%d traced fibres were not enough): %.2f' % (len(us), c))
    else:
        print('   fibre pairing from %d traced fibres: correlation %.2f' % (len(us), c))
    if c < 0:
        rI = 1 - rI
    # Strands: K fibres, evenly spaced along the origin and along the insertion, each the
    # shortest path over the muscle's surface between its two ends, moved to the mid-surface.
    J, K = P.get('J', 48), P.get('K', 14)
    uk = np.linspace(0, 1, K)

    def ends(idx, par):
        out = []
        for x in uk:
            w = np.exp(-((par - x) / (0.7 / K)) ** 2)
            c = (w[:, None] * V[idx]).sum(0) / w.sum()
            out.append(int(idx[np.argmin(np.linalg.norm(V[idx] - c, axis=1))]))
        if P.get('edge_strands'):
            # the outermost fibres run along the very edges of the muscle, so the grid covers it all
            out[0], out[-1] = int(idx[np.argmin(par)]), int(idx[np.argmax(par)])
        return out
    a_idx, b_idx = ends(iO, uO), ends(iI, rI)
    G = coo_matrix((np.linalg.norm(V[E[:, 0]] - V[E[:, 1]], axis=1), (E[:, 0], E[:, 1])), shape=(len(V),) * 2).tocsr()
    G = G.maximum(G.T)
    _, pred = dijkstra(G, indices=a_idx, return_predecessors=True)
    tree = cKDTree(V)
    S = np.zeros((K, J, 3))
    for k in range(K):
        path, i = [], b_idx[k]
        while i >= 0:
            path.append(i); i = pred[k, i]
        C = V[path[::-1]]
        C = np.array([V[tree.query_ball_point(c, 0.006)].mean(0) for c in C])   # mid-surface
        for _ in range(10):
            C[1:-1] = 0.25 * C[:-2] + 0.5 * C[1:-1] + 0.25 * C[2:]
        sC = np.r_[0, np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))]
        ss = np.linspace(0, sC[-1], J)
        S[k] = np.c_[[np.interp(ss, sC, C[:, d]) for d in range(3)]].T
    # fibre coordinates of every vertex: between its two nearest strands, and how far along them
    dense = 200
    Sd = np.zeros((K, dense, 3))
    for k in range(K):
        sk = np.r_[0, np.cumsum(np.linalg.norm(np.diff(S[k], axis=0), axis=1))]
        ss = np.linspace(0, sk[-1], dense)
        Sd[k] = np.c_[[np.interp(ss, sk, S[k][:, d]) for d in range(3)]].T
    D = np.zeros((K, len(V))); Tt = np.zeros((K, len(V)))
    for k in range(K):
        d, j = cKDTree(Sd[k]).query(V)
        D[k], Tt[k] = d, j / (dense - 1)
    k0 = np.argmin(D, axis=0)
    ar = np.arange(len(V))
    up = np.minimum(k0 + 1, K - 1); dn = np.maximum(k0 - 1, 0)
    k1 = np.where(D[up, ar] < D[dn, ar], up, dn)
    k1 = np.where(k1 == k0, np.where(k0 == 0, 1, K - 2), k1)
    da, db = D[k0, ar], D[k1, ar]
    f = da / np.maximum(da + db, 1e-9)
    uh = np.clip((k0 + (k1 - k0) * f) / (K - 1), 0, 1)
    t = (1 - f) * Tt[k0, ar] + f * Tt[k1, ar]
    # Where the sheet reaches beyond its outer strands, or two parts of the fan lie close to each
    # other, the nearest strands can jump from one vertex to the next. There, fill the fibre
    # coordinates in smoothly from the vertices around (harmonic), so the muscle cannot tear.
    jump = np.zeros(len(V), bool)
    jt = P.get('fill_jump', 0.04)
    big = (np.abs(t[E[:, 0]] - t[E[:, 1]]) > jt) | (np.abs(uh[E[:, 0]] - uh[E[:, 1]]) > jt)
    jump[E[big].ravel()] = True
    bad = (da > P.get('strand_reach_m', 0.008)) | jump
    for _ in range(P.get('fill_rings', 3)):              # and a few rings around
        nb_bad = np.zeros(len(V), bool); nb_bad[E[bad[E[:, 0]], 1]] = True; nb_bad[E[bad[E[:, 1]], 0]] = True
        bad |= nb_bad
    good = np.flatnonzero(~bad)
    if bad.any() and P.get('fill_fibre_coords'):
        t = laplace(V, E, good, t[good]); uh = np.clip(laplace(V, E, good, uh[good]), 0, 1)
        print('   fibre coordinates filled in smoothly at %d vertices (%.0f %%)' % (bad.sum(), 100 * bad.mean()))
    out = dict(V=V, F=F, t=t, uh=uh, S=S, isO=isO, isI=isI)
    if P.get('smooth_fibre_steps'):
        # The fibre coordinates above come from the strands nearest each vertex, so neighbouring
        # vertices can be a centimetre apart along the fibres. The tendons are coloured from them
        # as they are (that is the look), but the surface is held on the fibres by smoothed ones:
        # neighbours then sit on neighbouring fibres and stretch together, instead of splitting
        # into shards along the fibres when the arm moves.
        out['tendon'] = strand_tendon(P, S, t, uh)
        # pieces of the mesh that lie over one another (the latissimus' three overlap by a few
        # millimetres in places) are tied together too, so the layers move as one
        Es = E
        if lab.max() > 0:
            pr = np.array(sorted(cKDTree(V).query_pairs(P.get('layer_tie_m', 0.006))))
            Es = np.vstack([E, pr[lab[pr[:, 0]] != lab[pr[:, 1]]]])
        A = coo_matrix((np.ones(len(Es)), (Es[:, 0], Es[:, 1])), shape=(len(V),) * 2).tocsr()
        A = A.maximum(A.T)
        A = coo_matrix(A.multiply(1.0 / np.maximum(np.asarray(A.sum(1)), 1))).tocsr()
        fix = np.r_[iO, iI]
        ts, us = t.copy(), uh.copy()
        for _ in range(P['smooth_fibre_steps']):
            ts = 0.5 * ts + 0.5 * (A @ ts); us = 0.5 * us + 0.5 * (A @ us)
            ts[fix], us[fix] = t[fix], uh[fix]
        print('   fibre coordinates smoothed: moved %.1f mm along the fibres at the median, %.1f at most'
              % (1000 * np.median(np.abs(ts - t)) * np.median([np.linalg.norm(np.diff(S[k], axis=0), axis=1).sum() for k in range(K)]),
                 1000 * np.abs(ts - t).max() * np.median([np.linalg.norm(np.diff(S[k], axis=0), axis=1).sum() for k in range(K)])))
        out['t'], out['uh'] = ts, np.clip(us, 0, 1)
    if 'regions' in P and P.get('region_by_origin'):
        out.update(regions_by_origin(P, s, S))
        out['tendon'] = strand_tendon(P, S, out['t'], out['uh'])
    elif 'regions' in P:
        out.update(fibre_anatomy(P, s, V, t, uh, S, isI, G))
    # strands that ride on the clavicle: the pectoralis major's clavicular fibres arise from it,
    # the subclavius inserts on it
    if 'clavicle_region' in P:
        out['clav'] = np.asarray(out['region'])[:, P['region_names'].index(P['clavicle_region'])]
    if P.get('on_clavicle'):
        out['clav'] = np.ones(K)
    if P.get('tendon_from_pieces'):
        # Merged into one surface, the fibre coordinates come out a little differently from those
        # of Z-Anatomy's own pieces, and with them where the tendons are. Keep the tendons where
        # they are on the pieces: work them out there, and take each point's from the nearest
        # point of the pieces' surface.
        Q = {k: v for k, v in P.items() if k not in ('objs', 'tendon_from_pieces', 'simplify', 'smooth_fibre_steps', 'merge_keep')}
        Q['obj'] = P['objs'][0]
        r = sheet_part(Q, s)
        tp = strand_tendon(P, r['S'], r['t'], r['uh'])
        tri, bc = closest_on_mesh(r['V'], r['F'], out['V'], vertex_normals(out['V'], out['F']))
        out['tendon'] = (tp[r['F'][tri]] * bc).sum(1)
        print('   tendons taken from the pieces')
    if P.get('simplify', 1) < 1:
        # Everything above is worked out on the full surface; only the result is simplified, and
        # each kept point takes its fibre coordinates (and tendon) from where it lies on the full
        # surface, so the fibres and tendons stay exactly where they were.
        V2, F2 = simplified(V, F, P['simplify'])
        tri, bc = closest_on_mesh(V, F, V2, vertex_normals(V2, F2))
        for k in ('t', 'uh', 'tendon', 'isO', 'isI'):
            if k in out:
                a = np.asarray(out[k], np.float64)[F[tri]]
                out[k] = (a * bc).sum(1) if out[k].dtype != bool else (a * bc).sum(1) > 0.5
        out['V'], out['F'] = V2, F2
    return out


def vertex_normals(V, F):
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    n = np.zeros_like(V)
    for c in range(3):
        np.add.at(n, F[:, c], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-20)


def strand_tendon(P, S, t, uh):
    """Tendon (1) or flesh (0) at each vertex, worked out the way the viewer does from the fibre
    coordinates when the build gives it none (prox_tendon_m / dist_tendon_m along each strand)."""
    K, J = S.shape[:2]
    sm = lambda a, b, x: (lambda q: q * q * (3 - 2 * q))(np.clip((x - a) / (b - a), 0, 1))
    belly = np.zeros((K, J))
    for k in range(K):
        s0 = np.r_[0, np.cumsum(np.linalg.norm(np.diff(S[k], axis=0), axis=1))]; L = s0[-1]
        p0, p1 = P.get('prox_tendon_m', (0, 0)); prox = p0 + (p1 - p0) * k / (K - 1)
        a = min(prox, 0.3 * L); b = max(a + 0.4 * L, L - P.get('dist_tendon_m', 0))
        belly[k] = sm(a - 0.008, a + 0.008, s0) * (1 - sm(b - 0.008, b + 0.008, s0))
    kf = np.clip(uh * (K - 1), 0, K - 1); jf = np.clip(t * (J - 1), 0, J - 1)
    k0 = np.minimum(K - 2, np.floor(kf).astype(int)); j0 = np.minimum(J - 2, np.floor(jf).astype(int))
    fk, fj = kf - k0, jf - j0
    v = (belly[k0, j0] * (1 - fk) * (1 - fj) + belly[k0, j0 + 1] * (1 - fk) * fj
         + belly[k0 + 1, j0] * fk * (1 - fj) + belly[k0 + 1, j0 + 1] * fk * fj)
    return 1 - v


def closest_on_mesh(V, F, Q, QN, k=32):
    """For each point of Q, the triangle of (V, F) nearest to it and the barycentric weights of
    the nearest point on that triangle. Only triangles facing the same way as the point's normal
    QN count: a thin sheet's two faces lie under a millimetre apart, but carry different fibre
    coordinates."""
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    FN = np.cross(B - A, C - A); FN /= np.maximum(np.linalg.norm(FN, axis=1, keepdims=True), 1e-20)
    _, cand = cKDTree((A + B + C) / 3).query(Q, k)
    best_d = np.full(len(Q), np.inf); best_t = np.zeros(len(Q), int); best_w = np.zeros((len(Q), 3))
    for j in range(k):
        f = cand[:, j]; a, b, c = A[f], B[f], C[f]
        w = closest_bary(Q, a, b, c)
        P = w[:, :1] * a + w[:, 1:2] * b + w[:, 2:] * c
        d = np.linalg.norm(P - Q, axis=1) + 0.01 * ((FN[f] * QN).sum(1) < 0.3)
        m = d < best_d
        best_d[m], best_t[m], best_w[m] = d[m], f[m], w[m]
    return best_t, best_w


def closest_bary(p, a, b, c):
    """Barycentric weights of the closest point on triangles abc to points p (row-wise)."""
    ab, ac, ap = b - a, c - a, p - a
    d00 = (ab * ab).sum(1); d01 = (ab * ac).sum(1); d11 = (ac * ac).sum(1)
    d20 = (ap * ab).sum(1); d21 = (ap * ac).sum(1)
    den = np.maximum(d00 * d11 - d01 * d01, 1e-20)
    v = (d11 * d20 - d01 * d21) / den; w = (d00 * d21 - d01 * d20) / den
    inside = (v >= 0) & (w >= 0) & (v + w <= 1)
    out = np.c_[1 - v - w, v, w]
    if (~inside).any():
        # outside the triangle: the nearest point is on one of its edges
        best = np.full(len(p), np.inf); res = np.zeros((len(p), 3))
        for i, j in ((0, 1), (1, 2), (2, 0)):
            P0, P1 = (a, b, c)[i], (a, b, c)[j]
            e = P1 - P0
            s_ = np.clip(((p - P0) * e).sum(1) / np.maximum((e * e).sum(1), 1e-20), 0, 1)
            d = np.linalg.norm(P0 + s_[:, None] * e - p, axis=1)
            m = d < best
            r = np.zeros((len(p), 3)); r[:, i] = 1 - s_; r[:, j] = s_
            best[m] = d[m]; res[m] = r[m]
        out[~inside] = res[~inside]
    return out


def spinous_tip_y(name):
    B, _ = mesh(name)
    return float(B[np.argmin(B[:, 2]), 1])          # the most posterior point of the vertebra


def regions_by_origin(P, s, S):
    """Which of Z-Anatomy's parts each strand belongs to (the deltoid's front, middle and back
    fibres), from where it arises: blended over a few millimetres where two parts meet."""
    d = np.stack([cKDTree(mesh(n.replace('{s}', s))[0]).query(S[:, 0])[0] for n in P['regions']], axis=1)
    w = np.exp(-(d - d.min(1, keepdims=True)) / P.get('region_blend_m', 0.004))
    w /= w.sum(1, keepdims=True)
    print('   strand regions %s: %s' % (P['region_names'], np.round(w.sum(0), 1)))
    return dict(region=w)


def fibre_anatomy(P, s, V, t, uh, S, isI, G):
    """Tendons, fibre regions and insertion bones of a merged sheet (the trapezius), from anatomy:
    - origin: a thin tendinous edge along the occiput and the spinous processes, widening into the
      diamond-shaped aponeurosis around C7-T3 (widest at C7/T1);
    - insertion: a narrow tendinous edge on the clavicle, acromion and spine of the scapula, and a
      small triangular aponeurosis where the lowest fibres converge on the root of the spine."""
    K, J = S.shape[:2]
    Lk = np.linalg.norm(np.diff(S, axis=1), axis=2).sum(1)                 # strand lengths
    kf = uh * (K - 1)
    L = np.interp(kf, np.arange(K), Lk)
    yo = np.interp(kf, np.arange(K), S[:, 0, 1])                          # where each fibre arises
    tip = {n: spinous_tip_y(n) for n in ['Vertebra C6', 'Vertebra C7', 'Vertebra T1', 'Vertebra T3', 'Vertebra T4']}
    peak = 0.5 * (tip['Vertebra C7'] + tip['Vertebra T1'])
    base = P.get('origin_edge_m', 0.006)

    def origin_w(y):
        up = np.clip((y - peak) / (tip['Vertebra C6'] - peak), 0, 1)
        dn = np.clip((peak - y) / (peak - tip['Vertebra T4']), 0, 1)
        f = np.where(y >= peak, 1 - up, 1 - dn)                            # 1 at the widest point, 0 beyond C6 / T4
        return base + (P.get('diamond_m', 0.045) - base) * f
    def insert_w(u):
        x = np.clip((u - 0.78) / (0.97 - 0.78), 0, 1); x = x * x * (3 - 2 * x)
        return P.get('insertion_edge_m', 0.009) + P.get('spine_triangle_m', 0.020) * x
    edge = 0.003
    dO = t * L
    # the insertion tendon: measured over the muscle's surface from where it meets the bone, so
    # it runs on unbroken along the clavicle, the acromion and the spine of the scapula
    dI = dijkstra(G, indices=np.flatnonzero(isI), min_only=True)
    sm = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
    tendon = np.maximum(1 - sm((dO - origin_w(yo)) / edge + 0.5), 1 - sm((dI - insert_w(uh)) / edge + 0.5))
    # per strand: tendon lengths at each end
    uk = np.linspace(0, 1, K)
    a = origin_w(S[:, 0, 1]); b = Lk - insert_w(uk)
    # fibre regions by where each fibre arises: upper (descending) fibres from the occiput to C7,
    # middle (transverse) fibres from C7 to T3, lower (ascending) fibres below T3; blended over a
    # few millimetres so the highlight fades from one into the next
    yk = S[:, 0, 1]
    bw = 0.006
    up = sm((yk - tip['Vertebra C7']) / bw + 0.5)
    lo = sm((tip['Vertebra T3'] - yk) / bw + 0.5)
    region = np.stack([up, np.clip(1 - up - lo, 0, 1), lo], axis=1)
    # insertion bone of each strand: clavicle or scapula
    dC, _ = cKDTree(bone_points(['Clavicle.' + s])).query(V[isI])
    dS, _ = cKDTree(bone_points(['Scapula.' + s])).query(V[isI])
    onC = (dC < dS).astype(float)
    clav = np.array([np.sum(onC * np.exp(-((uh[isI] - x) / (0.7 / K)) ** 2)) / np.sum(np.exp(-((uh[isI] - x) / (0.7 / K)) ** 2)) for x in uk])
    print('   tendon area %.0f %%, strand regions (upper/middle/lower) %s, clavicle strands %d' %
          (100 * tendon.mean(), np.round(region.mean(0), 2), int((clav > 0.5).sum())))
    print('   spinous tips C6 %.3f C7 %.3f T1 %.3f T3 %.3f T4 %.3f' % tuple(tip.values()))
    return dict(tendon=tendon, strand_a=a, strand_b=b, region=region, clav=clav)


# Flat muscles. Each part is a sheet of fibres from a broad origin on the trunk to an insertion
# on a moving bone; the viewer deforms it along "strands" (fibre lines on its mid-surface).
# Z-Anatomy names the trapezius parts the other way round from the fibre directions: its
# "ascending part" mesh is the upper (descending) fibres and its "descending part" the lower.
TV = ['Vertebra T%d' % i for i in range(1, 13)]
LV = ['Vertebra L%d' % i for i in range(1, 6)]
CV = ['Atlas (C1)', 'Axis (C2)'] + ['Vertebra C%d' % i for i in range(3, 8)]
SHEETS = [
    dict(id='latissimus_dorsi', label='Latissimus dorsi', region='Trunk', group='Back · superficial', outward='posterior',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Latissimus dorsi', objs=['Latissimus dorsi muscle.{s}'], merge_keep=0.1, tendon_from_pieces=True, K=14, J=48,
                     origin_bones=TV[6:] + LV + ['Sacrum', 'Hip bone.{s}'], insertion_bones=['Humerus.{s}'], moves_with='humerus',
                     # free of the chest wall over the last 13 cm (the posterior axillary fold)
                     free_m=0.13, prox_tendon_m=(0.012, 0.06), dist_tendon_m=0.035,
                     fill_fibre_coords=True, strand_reach_m=0.05, fill_jump=0.06, fill_rings=1, smooth_fibre_steps=200, simplify=0.2)]),
    # One muscle: Z-Anatomy's three parts are merged into a single surface. They are still used
    # to tell which fibres are upper, middle or lower (for highlighting the fibres that act).
    # Z-Anatomy names them the other way round: its "ascending part" holds the upper fibres.
    dict(id='trapezius', label='Trapezius', region='Trunk', group='Back · superficial', outward='posterior',
         insertion_bone='Scapula',
         parts=[dict(id='main', label='Trapezius', K=24, J=48, moves_with='girdle',
                     objs=['Ascending part of trapezius muscle.{s}', 'Transverse part of trapezius muscle.{s}',
                           'Descending part of trapezius muscle.{s}'],
                     regions=['Ascending part of trapezius muscle.{s}', 'Transverse part of trapezius muscle.{s}',
                              'Descending part of trapezius muscle.{s}'],
                     region_names=['upper', 'middle', 'lower'],
                     origin_bones=['Occipital bone'] + CV + TV, insertion_bones=['Clavicle.{s}', 'Scapula.{s}'],
                     insertion_starts_at='Clavicle.{s}', fixed_m=0.02, fill_fibre_coords=True, simplify=0.45)]),
    # The deltoid and the muscles of the rotator cuff, and the teres major: from the shoulder
    # girdle to the humerus. They ride on the scapula and their insertions move with the arm;
    # their fibres wrap over the head of the humerus. Origins and insertions are Z-Anatomy's own
    # attachment patches.
    dict(id='deltoid', label='Deltoid', region='Upper limb', group='Shoulder', outward='lateral',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Deltoid', K=24, J=48, moves_with='arm',
                     objs=['Clavicular part of deltoid muscle.{s}', 'Acromial part of deltoid muscle.{s}',
                           'Scapular spinal part of deltoid muscle.{s}'], merge_keep=0.15,
                     regions=['Clavicular part of deltoid muscle.{s}', 'Acromial part of deltoid muscle.{s}',
                              'Scapular spinal part of deltoid muscle.{s}'],
                     region_names=['front', 'middle', 'back'], region_by_origin=True, insertion_start_dir=(0, 0, 1), edge_strands=True,
                     origin_bones=['Clavicular part of deltoid muscle.o{s}', 'Acromial part of deltoid muscle.o{s}',
                                   'Scapular spinal part of deltoid muscle.o{s}'],
                     insertion_bones=['Deltoid muscle.e{s}'], origin_gap=0.004, insertion_gap=0.006, midline=-1,
                     fixed_m=0.012, prox_tendon_m=(0.01, 0.01), dist_tendon_m=0.02, head_wrap_m=0.045,
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.35)]),
    dict(id='supraspinatus', label='Supraspinatus', region='Upper limb', group='Shoulder · rotator cuff', outward='posterior',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Supraspinatus', obj='Supraspinatus muscle.{s}', K=8, J=40, moves_with='arm',
                     origin_bones=['Supraspinatus muscle.o{s}'], insertion_bones=['Supraspinatus muscle.e{s}'],
                     origin_gap=0.004, insertion_gap=0.006, midline=-1, free_m=0.06, dist_tendon_m=0.025, head_wrap_m=0.04,
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.5)]),
    dict(id='infraspinatus', label='Infraspinatus', region='Upper limb', group='Shoulder · rotator cuff', outward='posterior',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Infraspinatus', obj='Infraspinatus muscle.{s}', K=12, J=40, moves_with='arm',
                     origin_bones=['Infraspinatus muscle.o{s}'], insertion_bones=['Infraspinatus muscle.e{s}'],
                     origin_gap=0.004, insertion_gap=0.006, midline=-1, free_m=0.07, dist_tendon_m=0.025, head_wrap_m=0.04,
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.5)]),
    dict(id='teres_minor', label='Teres minor', region='Upper limb', group='Shoulder · rotator cuff', outward='posterior',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Teres minor', obj='Teres minor muscle.{s}', K=6, J=40, moves_with='arm',
                     origin_bones=['Teres minor muscle.o{s}'], insertion_bones=['Teres minor muscle.e{s}'],
                     origin_gap=0.004, insertion_gap=0.006, midline=-1, free_m=0.06, dist_tendon_m=0.015, head_wrap_m=0.04,
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.5)]),
    dict(id='subscapularis', label='Subscapularis', region='Upper limb', group='Shoulder · rotator cuff', outward='anterior',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Subscapularis', obj='Subscapularis muscle.{s}', K=12, J=40, moves_with='arm',
                     origin_bones=['Subscapularis muscle.o{s}'], insertion_bones=['Subscapularis muscle.e{s}'],
                     origin_gap=0.004, insertion_gap=0.006, midline=-1, free_m=0.06, dist_tendon_m=0.02, head_wrap_m=0.04,
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.5)]),
    dict(id='teres_major', label='Teres major', region='Upper limb', group='Shoulder', outward='posterior',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Teres major', obj='Teres major muscle.{s}', K=8, J=40, moves_with='arm',
                     origin_bones=['Teres major muscle.o{s}'], insertion_bones=['Humerus.{s}'],
                     origin_gap=0.004, insertion_gap=0.004, midline=-1, free_m=0.12, dist_tendon_m=0.03, arm_path='chord',
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.5)]),
    # Deep to the trapezius, from the spine to the medial border of the scapula. They move only
    # with the shoulder girdle.
    dict(id='levator_scapulae', label='Levator scapulae', region='Trunk', group='Back · deep', outward='posterior',
         insertion_bone='Scapula',
         parts=[dict(id='main', label='Levator scapulae', obj='Levator scapulae.{s}', K=8, J=40, moves_with='girdle',
                     origin_bones=CV[:4], insertion_bones=['Scapula.{s}'], midline=-1,
                     prox_tendon_m=(0.015, 0.015), fixed_m=0.01, fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, simplify=0.5)]),
    dict(id='rhomboid_minor', label='Rhomboid minor', region='Trunk', group='Back · deep', outward='posterior',
         insertion_bone='Scapula',
         parts=[dict(id='main', label='Rhomboid minor', obj='Rhomboid minor muscle.{s}', K=6, J=32, moves_with='girdle',
                     origin_bones=['Vertebra C7', 'Vertebra T1'], insertion_bones=['Scapula.{s}'],
                     prox_tendon_m=(0.01, 0.01), fixed_m=0.01, fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, simplify=0.5)]),
    dict(id='rhomboid_major', label='Rhomboid major', region='Trunk', group='Back · deep', outward='posterior',
         insertion_bone='Scapula',
         parts=[dict(id='main', label='Rhomboid major', obj='Rhomboid major muscle.{s}', K=12, J=40, moves_with='girdle',
                     origin_bones=TV[1:5], insertion_bones=['Scapula.{s}'],
                     prox_tendon_m=(0.01, 0.01), fixed_m=0.01, fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, simplify=0.5)]),
    # The chest: the pectoralis major from the clavicle, sternum and costal cartilages to the
    # humerus (it runs taut, like the teres major, but from the trunk; its clavicular fibres
    # follow the clavicle), and the
    # pectoralis minor, subclavius and serratus anterior from the ribs to the shoulder girdle
    # (built like the rhomboids).
    dict(id='pectoralis_major', label='Pectoralis major', region='Trunk', group='Chest', outward='anterior',
         insertion_bone='Humerus',
         parts=[dict(id='main', label='Pectoralis major', K=20, J=48, moves_with='arm',
                     objs=['Clavicular head of pectoralis major muscle.{s}', 'Sternocostal head of pectoralis major muscle.{s}',
                           '(Abdominal part of pectoralis major muscle).{s}'], merge_keep=0.15,
                     regions=['Clavicular head of pectoralis major muscle.{s}', 'Sternocostal head of pectoralis major muscle.{s}',
                              '(Abdominal part of pectoralis major muscle).{s}'],
                     region_names=['clavicular', 'sternal', 'abdominal'], region_by_origin=True, clavicle_region='clavicular',
                     # the fibres from the top of the origin (the clavicle) insert lowest on the humerus
                     insertion_start_dir=(0, -1, 0), edge_strands=True,
                     origin_bones=['Pectoralis major muscle.o{s}', 'Sternocostal head of pectoralis major muscle.e{s}',
                                   'Sternocostal head of pectoralis major muscle.e1{s}', 'Sternocostal head of pectoralis major muscle.e2{s}',
                                   '(Abdominal part of pectoralis major muscle).o{s}'],
                     insertion_bones=['Pectoralis major muscle.e{s}'], origin_gap=0.004, insertion_gap=0.006, midline=-1,
                     free_m=0.1, prox_tendon_m=(0.006, 0.006), dist_tendon_m=0.025, arm_path='chord', arm_frame='trunk',
                     fill_fibre_coords=True, strand_reach_m=0.04, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.25)]),
    dict(id='pectoralis_minor', label='Pectoralis minor', region='Trunk', group='Chest', outward='anterior',
         insertion_bone='Scapula',
         parts=[dict(id='main', label='Pectoralis minor', obj='Pectoralis minor muscle.{s}', K=8, J=40, moves_with='girdle',
                     origin_bones=['Pectoralis minor muscle.e{s}', 'Pectoralis minor muscle.e1{s}', 'Pectoralis minor muscle.e2{s}'],
                     insertion_bones=['Pectoralis minor muscle.o{s}'], origin_gap=0.004, insertion_gap=0.005, midline=-1,
                     prox_tendon_m=(0.008, 0.008), fixed_m=0.01, dist_tendon_m=0.015,
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, simplify=0.5)]),
    dict(id='subclavius', label='Subclavius', region='Trunk', group='Chest', outward='anterior',
         insertion_bone='Clavicle',
         parts=[dict(id='main', label='Subclavius', obj='Subclavius muscle.{s}', K=6, J=32, moves_with='girdle',
                     origin_bones=['First rib.{s}', 'Costal cartilage of first rib.{s}'],
                     insertion_bones=['Subclavius muscle.o{s}'], origin_gap=0.004, insertion_gap=0.004, midline=-1,
                     on_clavicle=True, prox_tendon_m=(0.012, 0.012), fixed_m=0.005,
                     fill_fibre_coords=True, strand_reach_m=0.03, fill_jump=0.2, fill_rings=1, simplify=0.5)]),
    # Its slips arise from the first eight or nine ribs; Z-Anatomy's patches for them are
    # incomplete on the right, so the left side's are mirrored.
    dict(id='serratus_anterior', label='Serratus anterior', region='Trunk', group='Chest', outward='lateral',
         insertion_bone='Scapula',
         parts=[dict(id='main', label='Serratus anterior', obj='Serratus anterior muscle.{s}', K=16, J=48, moves_with='girdle',
                     origin_bones=['Serratus anterior muscle.e{s}'] + ['Serratus anterior muscle.e%d{s}' % i for i in range(1, 9)], origin_from_side='l',
                     insertion_bones=['Serratus anterior muscle.o{s}'], origin_gap=0.004, insertion_gap=0.005,
                     midline=-1, prox_tendon_m=(0.006, 0.006), fixed_m=0.01, scapula_contact=True,
                     fill_fibre_coords=True, strand_reach_m=0.04, fill_jump=0.2, fill_rings=1, smooth_fibre_steps=200, simplify=0.3)]),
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
        # One muscle, not separate heads: the heads' meshes are merged into one seamless surface
        # (they fuse where they touch). Each vertex of it follows the heads it lies on, weighted
        # by how close it is to each head's own surface, so the heads blend where they meet.
        Vm, Fm = merged_mesh([side_name(P['obj'], s) for P in M['parts']], voxel=M.get('voxel_m', 0.0006), keep=M.get('keep', 0.15))
        D = np.stack([cKDTree(parts[P['id']]['V']).query(Vm)[0] for P in M['parts']], axis=1)
        Wm = np.exp(-(D - D.min(1, keepdims=True)) / M.get('blend_m', 0.0015))
        Wm[Wm < 0.01] = 0
        Wm /= Wm.sum(1, keepdims=True)
        print('   %s %s: one surface of %d vertices, %d blend between heads' % (M['id'], s, len(Vm), int((Wm.max(1) < 0.95).sum())))
        skin = {'positions': put(Vm, np.float32), 'indices': put(Fm, np.uint16 if len(Vm) < 65536 else np.uint32),
                'head_weights': put(Wm, np.float32), 'heads': [P['id'] for P in M['parts']]}
        marks = []
        for P in M['parts']:
            V, F = origins[P['id']]
            marks.append({'id': P['id'] + '_origin', 'kind': 'origin', 'bone': f"{P['origin_bone']}.{s}", 'centre': np.round(V.mean(0), 5).tolist(),
                          'positions': put(V, np.float32), 'indices': put(F, np.uint16)})
        V, F = insP
        marks.append({'id': 'insertion', 'kind': 'insertion', 'bone': f"{M['insertion_bone']}.{s}", 'centre': np.round(V.mean(0), 5).tolist(),
                      'positions': put(V, np.float32), 'indices': put(F, np.uint16)})
        sides[s] = {'parts': out_parts, 'skin': skin, 'attachments': marks,
                    'axes': {k: np.round(v, 6).tolist() for k, v in axes[s].items()}}
    out_muscles.append({k: M[k] for k in ('id', 'label', 'region', 'group', 'outward', 'insertion_bone', 'wrap', 'contact')} | {'kind': 'line', 'sides': sides})

# shoulder girdle: joints and the bones' shapes for contact
piv = lambda n: np.array(pivots[n]['pivot_yup_m'])
SCAP, _ = mesh('Scapula.r')
c = SCAP.mean(0); _, _, vt = np.linalg.svd(SCAP - c, full_matrices=False)
scap_n = vt[2] * (1 if vt[2][2] < 0 else -1)            # normal of the scapular plane, pointing back
def hull_planes(P, n=162):
    """A convex polytope round the points: supporting planes in n even directions (n . x + d <= 0 inside)."""
    k = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * k / n); th = np.pi * (1 + 5 ** 0.5) * k
    D = np.c_[np.cos(th) * np.sin(phi), np.cos(phi), np.sin(th) * np.sin(phi)]
    return np.round(np.c_[D, -(P @ D.T).max(0)], 6).tolist()
girdle = {'r': dict(sc_point=piv('Clavicle.r'), ac_point=piv('Scapula.r'), scapula_normal=scap_n,
                    inferior_angle=SCAP[np.argmin(SCAP[:, 1])])}
girdle['l'] = dict(sc_point=piv('Clavicle.l'), ac_point=piv('Scapula.l'), scapula_normal=scap_n * np.array([-1, 1, 1]),
                   inferior_angle=mirror(girdle['r']['inferior_angle']))
thorax_names = [o.name for o in O if o.type == 'MESH' and (o.name.startswith(tuple(TV)) or ' rib.' in o.name
                or o.name.startswith(('Costal cartilage', 'Manubrium', 'Body of sternum', 'Xiphoid'))) and o.name[-2:] in ('.r', '.l', '')
                and not o.name.endswith('.j')]
THX = bone_points(thorax_names)
thorax_hull = hull_planes(THX, 256)
print('thorax hull from', len(thorax_names), 'bones,', len(thorax_hull), 'planes')

for M in SHEETS:
    sides = {}
    parts_r = []
    for P in M['parts']:
        r = sheet_part(P, 'r')
        print(M['id'], P['id'], len(r['V']), 'verts, origin', int(r['isO'].sum()), 'insertion', int(r['isI'].sum()))
        parts_r.append(r)
    for s in 'rl':
        out_parts = []
        for P, r in zip(M['parts'], parts_r):
            V, F, S = (r['V'], r['F'], r['S']) if s == 'r' else (mirror(r['V']), r['F'][:, ::-1], mirror(r['S']))
            out_parts.append({
                'id': P['id'], 'label': P['label'], 'moves_with': P['moves_with'],
                'positions': put(V, np.float32), 'indices': put(F, np.uint16 if len(V) < 65536 else np.uint32),
                'fibre_t': put(r['t'], np.float32), 'fibre_u': put(r['uh'], np.float32),
                'strands': put(S, np.float32), 'K': P['K'], 'J': P['J'],
                **{k: P[k] for k in ('free_m', 'fixed_m', 'prox_tendon_m', 'dist_tendon_m', 'region_names', 'head_wrap_m', 'arm_path', 'arm_frame', 'scapula_contact') if k in P},
                **({'tendon': put(r['tendon'], np.float32)} if 'tendon' in r else {}),
                **({'strand_a': np.round(r['strand_a'], 5).tolist(),
                    'strand_b': np.round(r['strand_b'], 5).tolist(),
                    'strand_clavicle': np.round(r['clav'], 3).tolist()} if 'strand_a' in r else {}),
                **({'strand_region': np.round(r['region'], 3).tolist()} if 'region' in r else {}),
                **({'strand_clavicle': np.round(r['clav'], 3).tolist()} if 'clav' in r and 'strand_a' not in r else {}),
            })
        sides[s] = {'parts': out_parts, 'attachments': [],
                    'axes': {k: np.round(v, 6).tolist() for k, v in axes[s].items()}}
    out_muscles.append({k: M[k] for k in ('id', 'label', 'region', 'group', 'outward', 'insertion_bone')} | {'kind': 'sheet', 'sides': sides})

meta = {
    'units': 'metres, +Y up, body faces +Z, left is +X (same frame as skeleton.glb)',
    'source': 'Z-Anatomy Startup.blend (CC BY-SA 4.0), derived from BodyParts3D (CC BY-SA 2.1 JP)',
    'axis_fit': axes_meta,
    'muscles': out_muscles,
    'girdle': {k: {a: np.round(b, 6).tolist() for a, b in v.items()} for k, v in girdle.items()},
    'thorax_hull': thorax_hull,
}
json.dump(meta, open(OUT + '.json', 'w'), indent=1)
open(OUT + '.bin', 'wb').write(bytes(blob))
print('wrote', OUT + '.json', OUT + '.bin', len(blob), 'bytes')
