"""Breaks the walls, columns and roof beam with Blender's rigid body physics. The robots are moving colliders. Writes phys.npz: piece shapes + a pose per frame."""
import bpy, numpy as np, sys
from mathutils import Matrix, Vector
from scipy.spatial import Voronoi
from chore import *
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; coll = sc.collection; F0, F1 = 1, 262   # blender frame = film frame + 20
OFFS = 20; F1 = N+OFFS+2; sc.frame_start = F0; sc.frame_end = F1; sc.render.fps = 24
bpy.ops.rigidbody.world_add(); rw = sc.rigidbody_world; rw.substeps_per_frame = 20; rw.solver_iterations = 20; rw.use_split_impulse = True; rw.point_cache.frame_start = F0; rw.point_cache.frame_end = F1
rwc = bpy.data.collections.new('rb'); rw.collection = rwc; vl = bpy.context.view_layer
def body(name, v, f, loc, kind='ACTIVE', shape='CONVEX_HULL', mass=100, trig=None, fr=.7, rest=.08, rot=None):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(map(float,q)) for q in v], [], f); me.update(); o = bpy.data.objects.new(name, me); coll.objects.link(o); o.location = loc
    if rot is not None: o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = rot
    vl.objects.active = o; rwc.objects.link(o); rb = o.rigid_body
    rb.type = kind; rb.collision_shape = shape; rb.mass = mass; rb.friction = fr; rb.restitution = rest; rb.use_margin = True; rb.collision_margin = .01; rb.use_deactivation = False; rb.linear_damping = .03; rb.angular_damping = .08
    if trig is not None:
        rb.kinematic = True; rb.keyframe_insert('kinematic', frame=1); t = int(round(trig+OFFS)); rb.keyframe_insert('kinematic', frame=t-1); rb.kinematic = False; rb.keyframe_insert('kinematic', frame=t)
    return o
BF = [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
def boxv(a, b, c, o=(0,0,0)): return [(o[0]+x*a, o[1]+y*b, o[2]+z*c) for x in (-1,1) for y in (-1,1) for z in (-1,1)]
g_ = body('floor', boxv(80,60,1), BF, (0,0,-1), 'PASSIVE', 'BOX', fr=.8)
for i in range(20): g_.rigid_body.collision_collections[i] = i in (0,1)
# moving colliders, one per heavy part
CUTOFF = 104  # the first wall's stones are pushed by the whole body only while the rhino breaks through, later just by its legs
PROX = dict(rhino=[('chest',(1.35,1.42,1.45),(1.0,0,.15)),('hip',(1.35,1.3,1.3),(-1.6,0,.1)),('head',(1.25,.66,.55),(1.2,0,-.05)),('neck',(.8,.95,.95),(.3,0,0))]+[(l+i,(.62,.4,.4),(.6,0,0)) for l in LEGS for i in '12']+[(l+'4',(.55,.5,.3),(0,0,.3)) for l in LEGS],
            wolf=[('chest',(1.1,.72,.9),(.8,0,0)),('hip',(1.2,.6,.65),(-1.2,0,.1)),('head',(.9,.45,.4),(.9,0,0))]+[(l+'4',(.4,.35,.25),(0,0,.2)) for l in LEGS])
px = {}
for nm in PROX:
    for i, (part, s, o) in enumerate(PROX[nm]):
        q = body(f'{nm}{i}', boxv(*s, o), BF, (0,0,0), 'ACTIVE', 'CONVEX_HULL', 5000, fr=0.); q.rigid_body.kinematic = True; q.rotation_mode = 'QUATERNION'; px[nm, i] = (q, part); heavy = nm == 'rhino' and part in ('chest','hip','head','neck')
        for k in range(20): q.rigid_body.collision_collections[k] = k in ((1,) if heavy else (0,1))
        if heavy:
            q2 = body(f'{nm}{i}x', boxv(*s, o), BF, (0,0,0), 'ACTIVE', 'CONVEX_HULL', 5000, fr=0.); q2.rigid_body.kinematic = True; q2.rotation_mode = 'QUATERNION'; px[nm+'x', i] = (q2, part)
            for k in range(20): q2.rigid_body.collision_collections[k] = k == 0
for f in range(F0, F1+1):
    for nm, rob, fn in (('rhino',R,rhino),('wolf',W,wolf)):
        o = rob.solve(fn(f-OFFS))
        for (n2, i), (q, part) in px.items():
            if n2.rstrip('x') != nm: continue
            m = Matrix(o[part].tolist()); l, r, _ = m.decompose()
            if f > F0 and r.dot(q.rotation_quaternion) < 0: r = -r
            if n2 == 'rhinox' and f-OFFS > CUTOFF: l = l+Vector((0,0,60.+f))
            q.location = l; q.rotation_quaternion = r; q.keyframe_insert('location', frame=f); q.keyframe_insert('rotation_quaternion', frame=f)
pieces = []; rg = np.random.default_rng(11)
def clip_poly(p, lo, hi):
    for ax, val, sg in ((0,lo[0],1),(0,hi[0],-1),(1,lo[1],1),(1,hi[1],-1)):
        o = []
        for i in range(len(p)):
            a, b = p[i], p[(i+1) % len(p)]; da, db = sg*(a[ax]-val), sg*(b[ax]-val)
            if da >= 0: o.append(a)
            if da*db < 0: o.append(a+(b-a)*da/(da-db))
        p = np.array(o)
        if len(p) < 3: return None
    return p
def layer(o, on):
    for i in range(20): o.rigid_body.collision_collections[i] = i in on
def wall(tag, x, th, y0, y1, z1, cen, rad, t0, wave, ncl, nfar, top_delay):
    """concrete slab in uneven pieces, small ones where the hit lands; the rest of the wall stays up"""
    cen = np.array(cen); a = rg.uniform(0, 2*np.pi, ncl); r = rad*1.25*rg.uniform(0,1,ncl)**.65; p1 = cen+np.c_[r*np.cos(a), r*np.sin(a)*1.05]; p2 = np.c_[rg.uniform(y0,y1,nfar), rg.uniform(0,z1,nfar)]; p2 = p2[np.linalg.norm(p2-cen, axis=1) > rad*1.15]
    P = np.r_[p1, p2]; P = P[(P[:,0] > y0)&(P[:,0] < y1)&(P[:,1] > 0)&(P[:,1] < z1)]; m = np.r_[P, P*[1,-1], np.c_[P[:,0],2*z1-P[:,1]], np.c_[2*y0-P[:,0],P[:,1]], np.c_[2*y1-P[:,0],P[:,1]]]; vo = Voronoi(m)
    for i in range(len(P)):
        reg = vo.regions[vo.point_region[i]]
        if -1 in reg or len(reg) < 3: continue
        poly = clip_poly(vo.vertices[reg], (y0,0), (y1,z1))
        if poly is None: continue
        c = poly.mean(0); d = np.linalg.norm((c-cen)*[1,.95]); area = .5*abs(np.dot(poly[:,0],np.roll(poly[:,1],1))-np.dot(poly[:,1],np.roll(poly[:,0],1)))
        live = d < rad*(1+.13*np.sin(3*np.arctan2(*(c-cen))+x)); poly = c+(poly-c)*(.992 if live else 1.); layers = ((-.5,.02),(.02,.5)) if (live and area > .12 and rg.random() < .8) else ((-.5,.5),)
        for lo, hi in layers:
            n = len(poly); jit = rg.uniform(-.10,.10,(2,n)) if live else np.zeros((2,n)); k = 1-.10*rg.random(n)[:,None] if live else np.ones((n,1)); q2 = c+(poly-c)*k
            v = [(lo*th+(abs(jit[0,j]) if lo > -.4 else 0), *(poly[j]-c)) for j in range(n)]+[(hi*th+(-abs(jit[1,j]) if hi < .4 else 0), *(q2[j]-c)) for j in range(n)]; f = [tuple(range(n))[::-1], tuple(range(n,2*n))]+[(j,(j+1)%n,n+(j+1)%n,n+j) for j in range(n)]
            tr = t0+d/wave+(max(0, c[1]-cen[1]-rad*.45)*top_delay) if live else None; o = body(f'{tag}{len(pieces)}', v, f, (x,c[0],c[1]), 'ACTIVE' if live else 'PASSIVE', mass=2300*area*th*(hi-lo), trig=tr); pieces.append((tag if live else tag+'s', o, tr if live else 1e9))
wall('A', WALL1, .7, -16, 16, 15, (.1,2.55), 3.5, 43.2, 2.2, 390, 110, 1.6)
wall('B', WALL2, .6, -7.5, 7.5, 8.5, (-.2,2.7), 3.9, 196.6, 2.6, 330, 40, 1.3)
def hbeam(L, w=.42, t=.07):
    v = []; f = []
    for a, b, o in ((w,t,(0,w-t)),(w,t,(0,-w+t)),(t*.7,w-2*t,(0,0))):
        k = len(v); v += [(o[0]+x*a, o[1]+y*b, z) for z in np.linspace(-L/2,L/2,25) for x, y in ((-1,-1),(1,-1),(1,1),(-1,1))]; f += [(k+4*i+j, k+4*i+(j+1)%4, k+4*i+4+(j+1)%4, k+4*i+4+j) for i in range(24) for j in range(4)]+[(k+3,k+2,k+1,k),(k+96,k+97,k+98,k+99)]
    return v, f
for y, t in ((-.72,208.0),(.85,208.5)): # each column snaps at a weld: the foot is thrown forward, the long upper part drops and topples
    for L, z, m, d in ((3.1,1.60,1100,0),(5.86,6.09,1900,1.2)): v, f = hbeam(L); pieces.append(('C', body('col', v, f, (COLX,y,z), 'ACTIVE', mass=m, trig=t+d, fr=.5), t+d))
v, f = hbeam(11.0, .5, .09); q = Matrix.Rotation(np.pi/2, 4, 'X').to_quaternion(); pieces.append(('D', body('beam', v, f, (COLX+.1,0,9.62), 'ACTIVE', mass=5200, trig=211, fr=.5, rot=q), 211))
for s in range(7): y = -5+s*1.7; pieces.append(('E', body('roof', boxv(1.3+.5*rg.random(),.78,.09), BF, (COLX+.4*rg.random(),y,10.25), 'ACTIVE', mass=1500, trig=212+rg.uniform(0,5)), 212))
body('truck', boxv(3.6,1.25,1.55), BF, (-23.5,7.4,1.6), 'PASSIVE', 'BOX', rot=Matrix.Rotation(np.radians(14),4,'Z').to_quaternion())
for tg, o, _ in pieces: layer(o, (0,) if tg[0] == 'A' else (1,))
c_ = body('lens', boxv(1.6,1.6,1.6), BF, camraw(215)[1], 'PASSIVE', 'BOX', fr=0.); layer(c_, (0,1))
print('pieces', len(pieces), 'live', sum(p[2] < 1e8 for p in pieces), flush=True)
pose = np.zeros((F1+1, len(pieces), 7), np.float32)
for f in range(F0, F1+1):
    sc.frame_set(f); dg = bpy.context.evaluated_depsgraph_get()
    for i, (_, o, _) in enumerate(pieces): m = o.evaluated_get(dg).matrix_world; l, r, _s = m.decompose(); pose[f,i] = (*l, *r)
vs = [np.array([tuple(q.co) for q in o.data.vertices], np.float32) for _, o, _ in pieces]; fs = [[tuple(p.vertices) for p in o.data.polygons] for _, o, _ in pieces]
np.savez_compressed('phys.npz', loc0=np.array([pose[OFFS+1-1,i,:3] for i in range(len(pieces))]), pose=pose[OFFS:OFFS+N+2], tag=np.array([p[0] for p in pieces]), trig=np.array([p[2] for p in pieces]), v=np.array(vs, object), f=np.array(fs, object), allow_pickle=True)
P = pose[OFFS:OFFS+N+2]; T_ = np.array([p[0] for p in pieces])
for tg in 'ABCDE':
    k = T_ == tg; sp = np.linalg.norm(np.diff(P[:,k,:3],axis=0),axis=2)*24; print(tg, k.sum(), 'top speed m/s', round(float(sp.max()),1), 'p95 of tops', np.percentile(sp.max(0),[50,90,98]).round(1), 'median end z', round(float(np.median(P[-1,k,2])),2), 'x range end', P[-1,k,0].min().round(1), P[-1,k,0].max().round(1), 'first move', int(np.argmax(sp.max(1) > .5)))
