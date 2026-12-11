import bpy, sys, json, re, math
import numpy as np
from mathutils import Vector, Matrix, kdtree

SRC, OUT, REPORT = sys.argv[sys.argv.index('--')+1:][:3]
bpy.ops.wm.open_mainfile(filepath=SRC)
dg = bpy.context.evaluated_depsgraph_get()
O = bpy.data.objects

def world_mesh(names):
    """Return (verts Nx3 world, faces list of tuples) merged from objects."""
    V=[]; F=[]; off=0
    for n in names:
        o=O[n]; e=o.evaluated_get(dg); m=e.to_mesh()
        mw=o.matrix_world
        flip = mw.to_3x3().determinant() < 0
        vs=np.array([tuple(mw@v.co) for v in m.vertices],dtype=np.float64)
        for p in m.polygons:
            idx=list(p.vertices)
            if flip: idx=idx[::-1]
            F.append(tuple(i+off for i in idx))
        V.append(vs); off+=len(vs)
        e.to_mesh_clear()
    return np.vstack(V), F

# ---------------- bone list ----------------
skel=[]
def walk(c):
    for o in c.objects:
        if o.type=='MESH' and not o.hide_render and not re.search(r'\.(i|j|g|t)$',o.name): skel.append(o.name)
    for ch in c.children: walk(ch)
walk(bpy.data.collections['1: Skeletal system'])
skel=sorted(set(skel))
EXCLUDE=re.compile(r'^(Sinus of|Major alar|Lateral process of nasal|Nasal septal|Arytenoid|Corniculate|Cricoid|Thyroid cartilage)')
teeth=[n for n in skel if re.search(r'(incisor|canine|premolar|molar tooth)',n)]
bones=[n for n in skel if n not in teeth and not EXCLUDE.match(n)]
merge={n:[n] for n in bones}
for t in teeth:
    if t.startswith('Upper'): merge['Maxilla'+t[-2:]].append(t)
    else: merge['Mandible'].append(t)

geo={n:world_mesh(merge[n]) for n in bones}
def centroid(n): return geo[n][0].mean(0)
def obj_centroid(n):
    v,_=world_mesh([n]); return v.mean(0)

_kd={}
def kd(n):
    if n not in _kd:
        v=geo[n][0]; t=kdtree.KDTree(len(v))
        for i,p in enumerate(v): t.insert(p,i)
        t.balance(); _kd[n]=t
    return _kd[n]
def contact(child,parent):
    """Joint centre estimate: midpoint of the closest-facing surface patches."""
    t=kd(parent); cv=geo[child][0]
    if len(cv)>6000: cv=cv[::len(cv)//6000+1]
    res=[t.find(p) for p in cv]
    d=np.array([r[2] for r in res]); pp=np.array([tuple(r[0]) for r in res])
    thr=d.min()+0.003
    sel=d<=thr
    if sel.sum()<8: sel=d<=np.sort(d)[min(len(d)-1,20)]
    return ((cv[sel]+pp[sel])/2).mean(0), float(d.min())
def sphere_fit(P):
    A=np.c_[2*P,np.ones(len(P))]; b=(P**2).sum(1)
    x=np.linalg.lstsq(A,b,rcond=None)[0]; c=x[:3]; r=math.sqrt(x[3]+c@c); return c,r
def head_centre(bone, near, radius=0.03):
    v=geo[bone][0]; P=v[np.linalg.norm(v-near,axis=1)<radius]
    c,r=sphere_fit(P)
    for _ in range(6):
        dist=np.linalg.norm(v-c,axis=1); P=v[np.abs(dist-r)<0.0025]
        if len(P)<30: break
        c,r=sphere_fit(P)
    return c,r

# ---------------- hierarchy ----------------
parent={}; method={}
def S(side,name): return f'{name}.{side}'
spine=['Sacrum','Vertebra L5','Vertebra L4','Vertebra L3','Vertebra L2','Vertebra L1']+[f'Vertebra T{i}' for i in range(12,0,-1)]+[f'Vertebra C{i}' for i in range(7,2,-1)]+['Axis (C2)','Atlas (C1)']
for a,b in zip(spine[:-1],spine[1:]): parent[b]=a
parent['Coccyx']='Sacrum'
cranial=['Frontal bone','Occipital bone','Sphenoid bone','Ethmoid bone','Vomer']+[S(s,n) for s in 'rl' for n in ['Parietal bone','Temporal bone','Inferior nasal concha bone','Lacrimal bone','Nasal bone','Maxilla','Palatine bone','Zygomatic bone']]
parent['Cranium']='Atlas (C1)'
for n in cranial: parent[n]='Cranium'
parent['Mandible']='Cranium'; parent['Hyoid bone']='Cranium'
for s in 'rl':
    for n in ['Malleus','Incus','Stapes']: parent[S(s,n)]=S(s,'Temporal bone')
ordn=['First','Second','Third','Fourth','Fifth','Sixth','Seventh','Eighth','Ninth','Tenth','Eleventh','Twelfth']
for i,o in enumerate(ordn):
    for s in 'rl':
        parent[S(s,f'{o} rib')]=f'Vertebra T{i+1}'
        cc=S(s,f'Costal cartilage of {o.lower()} rib')
        if cc in geo: parent[cc]=S(s,f'{o} rib')
parent['Manubrium of sternum']='Vertebra T2'
parent['Body of sternum']='Manubrium of sternum'; parent['Xiphoid process']='Body of sternum'
fing=['first','second','third','fourth','fifth']
for s in 'rl':
    parent[S(s,'Hip bone')]='Sacrum'
    parent[S(s,'Clavicle')]='Manubrium of sternum'; parent[S(s,'Scapula')]=S(s,'Clavicle'); parent[S(s,'Humerus')]=S(s,'Scapula')
    parent[S(s,'Ulna')]=S(s,'Humerus'); parent[S(s,'Radius')]=S(s,'Humerus')
    for n in ['Scaphoid bone','Lunate bone','Triquetrum bone']: parent[S(s,n)]=S(s,'Radius')
    parent[S(s,'Pisiform bone')]=S(s,'Triquetrum bone')
    parent[S(s,'Trapezium bone')]=S(s,'Scaphoid bone'); parent[S(s,'Trapezoid bone')]=S(s,'Scaphoid bone')
    parent[S(s,'Capitate bone')]=S(s,'Lunate bone'); parent[S(s,'Hamate bone')]=S(s,'Triquetrum bone')
    parent[S(s,'Triquetrum bone')]=S(s,'Lunate bone')
    mc={'first':'Trapezium bone','second':'Trapezoid bone','third':'Capitate bone','fourth':'Hamate bone','fifth':'Hamate bone'}
    mt={'first':'Medial cuneiform bone','second':'Intermediate cuneiform bone','third':'Lateral cuneiform bone','fourth':'Cuboid bone','fifth':'Cuboid bone'}
    for f in fing:
        F=f.capitalize()
        parent[S(s,f'{F} metacarpal bone')]=S(s,mc[f])
        chain=[S(s,f'{F} metacarpal bone')]+[S(s,f'{p} phalanx of {f} finger of hand') for p in ['Proximal','Middle','Distal']]
        chain=[c for c in chain if c in geo]
        for a,b in zip(chain[:-1],chain[1:]): parent[b]=a
        parent[S(s,f'{F} metatarsal bone')]=S(s,mt[f])
        chain=[S(s,f'{F} metatarsal bone')]+[S(s,f'{p} phalanx of {f} finger of foot') for p in ['Proximal','Middle','Distal']]
        chain=[c for c in chain if c in geo]
        for a,b in zip(chain[:-1],chain[1:]): parent[b]=a
    parent[S(s,'Femur')]=S(s,'Hip bone'); parent[S(s,'Patella')]=S(s,'Femur'); parent[S(s,'Tibia')]=S(s,'Femur')
    parent[S(s,'Fibula')]=S(s,'Tibia'); parent[S(s,'Talus')]=S(s,'Tibia'); parent[S(s,'Calcaneus')]=S(s,'Talus')
    parent[S(s,'Navicular bone')]=S(s,'Talus'); parent[S(s,'Cuboid bone')]=S(s,'Calcaneus')
    for n in ['Medial cuneiform bone','Intermediate cuneiform bone','Lateral cuneiform bone']: parent[S(s,n)]=S(s,'Navicular bone')
    parent[S(s,'Sesamoid bones of foot')]=S(s,'First metatarsal bone')
missing=[b for b in bones if b not in parent and b!='Sacrum']
assert not missing, missing
bad=[k for k,v in parent.items() if v not in geo and v!='Cranium']
assert not bad, bad

# ---------------- pivots ----------------
pivot={}
pivot['Sacrum']=obj_centroid('Intervertebral disc L5-S1'); method['Sacrum']='centre of L5-S1 disc (root)'
discs={'Vertebra L5':'L5-S1','Vertebra L4':'L4-L5','Vertebra L3':'L3-L4','Vertebra L2':'L2-L3','Vertebra L1':'L1-L2','Vertebra T12':'T12-L1'}
for i in range(1,12): discs[f'Vertebra T{i}']=f'T{i}-T{i+1}'
discs['Vertebra C7']='C7-T1'
for i in range(3,7): discs[f'Vertebra C{i}']=f'C{i}-C{i+1}'
discs['Axis (C2)']='C2-C3'
for v,d in discs.items(): pivot[v]=obj_centroid(f'Intervertebral disc {d}'); method[v]=f'centre of intervertebral disc {d}'
pivot['Coccyx']=obj_centroid('Sacrococcygeal symphysis'); method['Coccyx']='centre of sacrococcygeal symphysis'
pivot['Atlas (C1)'],_=contact('Atlas (C1)','Axis (C2)'); method['Atlas (C1)']='atlas/axis contact (atlanto-axial joints)'
pivot['Cranium'],_=contact('Occipital bone','Atlas (C1)'); method['Cranium']='occipital/atlas contact (atlanto-occipital joints)'
pivot['Mandible']=(obj_centroid('Articular disc of temporomandibular joint.r')+obj_centroid('Articular disc of temporomandibular joint.l'))/2; method['Mandible']='midpoint of left and right TMJ discs'
for s in 'rl':
    pivot[S(s,'Clavicle')]=obj_centroid(S(s,'Articular disc of sternoclavicular joint')); method[S(s,'Clavicle')]='centre of sternoclavicular joint disc'
    pivot[S(s,'Scapula')]=obj_centroid(S(s,'Articular capsule of acromioclavicular joint')); method[S(s,'Scapula')]='centre of acromioclavicular joint capsule'
    cap=obj_centroid(S(s,'Glenoid labrum'))
    c,r=head_centre(S(s,'Humerus'),cap,0.035); pivot[S(s,'Humerus')]=c; method[S(s,'Humerus')]=f'sphere fit to humeral head (r={r*1000:.1f} mm)'
    cap=obj_centroid(S(s,'Acetabular labrum'))
    c,r=head_centre(S(s,'Femur'),cap,0.04); pivot[S(s,'Femur')]=c; method[S(s,'Femur')]=f'sphere fit to femoral head (r={r*1000:.1f} mm)'
dists={}
for ch,p in parent.items():
    if ch in pivot: continue
    if ch in cranial or ch=='Hyoid bone' or ch.startswith(('Malleus','Incus','Stapes')):
        pivot[ch]=centroid(ch); method[ch]='bone centroid (no movable joint with parent)'; continue
    if ch=='Manubrium of sternum':
        pivot[ch]=centroid(ch); method[ch]='bone centroid (sternum is held by the ribs, not by a joint with T2)'; continue
    pivot[ch],d=contact(ch,p); dists[ch]=d; method[ch]=f'contact surface with {p} (gap {d*1000:.1f} mm)'

# ---------------- labels ----------------
def label(n):
    m=re.match(r'(.*)\.(r|l)$',n)
    if m:
        b=m.group(1); return ('Right ' if m.group(2)=='r' else 'Left ')+b[0].lower()+b[1:]
    return n
def region(n):
    b=re.sub(r'\.(r|l)$','',n)
    if n in cranial or b in ('Mandible','Hyoid bone','Malleus','Incus','Stapes') or n=='Cranium': return 'Skull'
    if n.startswith(('Vertebra','Atlas','Axis')) or n in ('Sacrum','Coccyx'): return 'Spine'
    if 'rib' in b or n in ('Manubrium of sternum','Body of sternum','Xiphoid process'): return 'Thorax'
    if b in ('Clavicle','Scapula'): return 'Shoulder girdle'
    if b in ('Humerus','Radius','Ulna') or 'hand' in b or 'metacarpal' in b or b in ('Scaphoid bone','Lunate bone','Triquetrum bone','Pisiform bone','Trapezium bone','Trapezoid bone','Capitate bone','Hamate bone'): return 'Upper limb'
    if b=='Hip bone': return 'Pelvis'
    return 'Lower limb'
FOCUS={'Spine','Thorax','Shoulder girdle','Upper limb'}

# ---------------- build export scene ----------------
for o in list(bpy.data.objects): o.name='SRC_'+o.name
for m in list(bpy.data.meshes): m.name='SRC_'+m.name
scn=bpy.data.scenes.new('Export')
coll=bpy.data.collections.new('Skeleton'); scn.collection.children.link(coll)
objs={}
root=bpy.data.objects.new('Skeleton',None); coll.objects.link(root)
root['label']='Skeleton'
tris_total=0
for n in list(bones)+['Cranium']:
    pv=Vector(pivot[n])
    if n=='Cranium':
        ob=bpy.data.objects.new('Cranium',None)
    else:
        V,F=geo[n]
        me=bpy.data.meshes.new(n); me.from_pydata([tuple(v-np.array(pv)) for v in V],[],F); me.validate(); me.update()
        ob=bpy.data.objects.new(n,me)
    coll.objects.link(ob); objs[n]=ob
    assert ob.name==n,(ob.name,n)
    ob['id']=n; ob['label']=label(n); ob['region']=region(n)
    ob['kind']='cartilage' if 'cartilage' in n.lower() else ('group' if n=='Cranium' else 'bone')
    ob['side']='right' if n.endswith('.r') else ('left' if n.endswith('.l') else 'midline')
    ob['pivot_method']=method[n]
    ob['parent_id']=parent.get(n,'')
    ob['source_objects']=', '.join(merge.get(n,[]))
    ob['world_pivot_yup_m']=[round(float(v),5) for v in (pivot[n][0],pivot[n][2],-pivot[n][1])]
bpy.context.window.scene=scn
# decimate
for n,ob in objs.items():
    if ob.type!='MESH': continue
    me=ob.data; me.calc_loop_triangles() if hasattr(me,'calc_loop_triangles') else None
    tris=sum(len(p.vertices)-2 for p in me.polygons)
    budget=5000 if ob['region'] in FOCUS else 1500
    if n in ('Body of sternum','Manubrium of sternum') : budget=4000
    if tris>budget:
        md=ob.modifiers.new('dec','DECIMATE'); md.ratio=budget/tris; md.use_collapse_triangulate=True
        bpy.context.view_layer.objects.active=ob
        with bpy.context.temp_override(object=ob, active_object=ob):
            bpy.ops.object.modifier_apply(modifier='dec')
    for p in ob.data.polygons: p.use_smooth=True
    ob['triangles_source']=tris
    ob['triangles']=sum(len(p.vertices)-2 for p in ob.data.polygons); tris_total+=ob['triangles']
# parenting with pure-translation local transforms (exported Y-up by glTF)
for n,ob in objs.items():
    p=parent.get(n)
    if p is None:
        ob.parent=root; ob.location=Vector(pivot[n])
    else:
        ob.parent=objs[p]; ob.location=Vector(pivot[n])-Vector(pivot[p])
    ob.matrix_parent_inverse=Matrix.Identity(4)
bpy.context.view_layer.update()
# sanity: world positions unchanged
err=max((objs[n].matrix_world.translation-Vector(pivot[n])).length for n in objs)
for ob in list(scn.objects):
    pass
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_active_scene=True, export_extras=True, export_yup=True,
    export_apply=False, export_materials='NONE', export_normals=True, export_texcoords=False, export_animations=False)
rep={'bones':len([o for o in objs.values() if o.type=='MESH']),'triangles':tris_total,'max_pivot_err':err,
     'contact_gaps_mm':{k:round(v*1000,2) for k,v in sorted(dists.items(),key=lambda kv:-kv[1])[:25]},
     'nodes':{n:{'label':label(n),'parent':parent.get(n),'pivot_yup_m':[round(float(v),4) for v in (pivot[n][0],pivot[n][2],-pivot[n][1])],'method':method[n],'tris':objs[n].get('triangles')} for n in objs}}
json.dump(rep,open(REPORT,'w'),indent=1)
print('DONE',rep['bones'],tris_total,err)
