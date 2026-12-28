"""render.py OUTDIR WIDTH SPP SUB frame[,frame..]|start:stop:step : grey preview of take 1, linear colour + depth per frame"""
import sys, os, numpy as np, bpy, OpenEXR, time
from mathutils import Matrix, Quaternion, Vector
from chore import *
from bake import Body, D
OUT, WD, SPP, SUB = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]); os.makedirs(OUT, exist_ok=True); a = sys.argv[5]
FR = range(*map(int, a.split(':'))) if ':' in a else [int(q) for q in a.split(',')]; HT = WD*9//16
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; coll = sc.collection
def mat(n, c, r=.6, m=0., bump=0., em=None, rest=False):
    M = bpy.data.materials.new(n); M.use_nodes = True; t = M.node_tree; b = t.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*c,1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = m
    if em: b.inputs['Emission Color'].default_value = (*em[0],1); b.inputs['Emission Strength'].default_value = em[1]
    if bump:
        x = t.nodes.new('ShaderNodeTexCoord'); no = t.nodes.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = 1.1; no.inputs['Detail'].default_value = 8; t.links.new(x.outputs['Object'], no.inputs['Vector']); r_ = t.nodes.new('ShaderNodeMapRange'); r_.inputs[1].default_value = .3; r_.inputs[2].default_value = .7; r_.inputs[3].default_value = .55; r_.inputs[4].default_value = 1.25
        if rest: at_ = t.nodes.new('ShaderNodeAttribute'); at_.attribute_name = 'rest'; t.links.new(at_.outputs['Vector'], no.inputs['Vector'])
        mx = t.nodes.new('ShaderNodeVectorMath'); mx.operation = 'SCALE'; mx.inputs[0].default_value = c; t.links.new(no.outputs[0], r_.inputs[0]); t.links.new(r_.outputs[0], mx.inputs['Scale']); t.links.new(mx.outputs[0], b.inputs['Base Color']); bp = t.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = bump; bp.inputs['Distance'].default_value = .05; t.links.new(no.outputs[0], bp.inputs['Height']); t.links.new(bp.outputs[0], b.inputs['Normal'])
    return M
def robomat(tp, c, m, r, em):
    """plain grey; only the eyes and the furnace openings glow, so you can tell where each robot looks"""
    M = mat(tp, c, r, m); t = M.node_tree; b = t.nodes['Principled BSDF']; uv = t.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'pic'; i = t.nodes.new('ShaderNodeTexImage'); i.image = bpy.data.images.load(D+tp+'_aux.png'); i.image.colorspace_settings.name = 'Non-Color'; s = t.nodes.new('ShaderNodeSeparateColor'); t.links.new(uv.outputs[0], i.inputs[0]); t.links.new(i.outputs[0], s.inputs[0])
    vi = t.nodes.new('ShaderNodeAttribute'); vi.attribute_name = 'vis'; k = t.nodes.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; t.links.new(s.outputs[0], k.inputs[0]); t.links.new(vi.outputs['Fac'], k.inputs[1]); k2 = t.nodes.new('ShaderNodeMath'); k2.operation = 'MULTIPLY'; k2.inputs[1].default_value = 2.2; t.links.new(k.outputs[0], k2.inputs[0]); t.links.new(k2.outputs[0], b.inputs['Emission Strength']); b.inputs['Emission Color'].default_value = (*em,1)
    bp = t.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = .5; bp.inputs['Distance'].default_value = .03; t.links.new(s.outputs[1], bp.inputs['Height']); t.links.new(bp.outputs[0], b.inputs['Normal']); return M
def obj(n, v, f, m, smooth=False):
    me = bpy.data.meshes.new(n); me.from_pydata([tuple(map(float,q)) for q in v], [], [tuple(map(int,q)) for q in f]); me.materials.append(m); me.update(); o = bpy.data.objects.new(n, me); coll.objects.link(o)
    if smooth: me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    return o
def robot(kind, m):
    B = Body(kind); o = obj(kind, B.v, B.f, m, True); me = o.data; li = np.zeros(len(B.f)*3, np.int32); me.loops.foreach_get('vertex_index', li); u = B.uv.copy(); u[:,1] = 1-u[:,1]; me.uv_layers.new(name='pic').data.foreach_set('uv', u[li].ravel().astype(np.float32)); me.attributes.new('vis','FLOAT','POINT').data.foreach_set('value', B.vis.astype(np.float32)); return B, me
conc = mat('conc', (.15,.147,.143), .85, 0, .5); concp = mat('concp', (.17,.166,.162), .85, 0, .5, rest=True); concd = mat('concd', (.10,.099,.097), .9, 0, .6); steel = mat('steel', (.12,.125,.13), .5, .6, .25); floorm = mat('floor', (.085,.084,.082), .55, 0, .45); crackm = mat('crack', (.012,.012,.012), 1.); water = mat('water', (.012,.014,.016), .03)
RB, rme = robot('rhino', robomat('RH', (.17,.17,.175), .5, .35, (1,.30,.05))); WB, wme = robot('wolf', robomat('WH', (.065,.066,.072), .55, .42, (1,.02,.01)))
rg = np.random.default_rng(5)
# hall
b = MB()
for i in range(-13,17):
    for j in range(-6,7): b.box(1.985,1.985,.3,0,T(i*4,j*4,-.3-abs(rg.normal(0,.012)))@Rx(rg.normal(0,.12))@Ry(rg.normal(0,.12)),bv=.015)
b.obj('floor', [floorm], coll); b = MB()
for sd in (1,-1):
    for x in np.arange(-50,68,8.): # side walls: bays, columns, gallery, doors sized for people
        pass
        b.box(4,.4,8.5,0,T(x,sd*17,8.5)); b.box(.45,.6,9,1,T(x+4,sd*16.3,9)); b.box(4,1.0,.18,1,T(x,sd*15.6,6)); b.box(4,.04,.04,1,T(x,sd*14.7,7.1)); b.box(4,.04,.04,1,T(x,sd*14.7,6.65)); b.box(.55,.08,1.05,1,T(x+1,sd*16.55,1.05))
        for q in np.linspace(-3.5,3.5,5): b.box(.035,.035,.55,1,T(x+q,sd*14.7,6.6))
for x in np.arange(-46,66,8.): # roof trusses, with open gaps where the light falls in
    for z in (14.5,17): b.box(.2,17,.2,1,T(x,0,z))
    for y in np.arange(-15,16,3.): b.box(.12,.12,1.5,1,T(x,y,15.75)@Rx(38 if int(y)%2 else -38))
    if int(x)%3 != 1: b.box(4,6.5,.1,1,T(x+2,rg.choice([-9,9]),17.4))
b.box(.4,17,9,0,T(66,0,9)); b.obj('hall', [concd, steel], coll); b = MB()
for i in range(240): s_ = rg.uniform(.05,.42); x = rg.uniform(-48,40); y = rg.choice([-1,1])*rg.uniform(5,14); b.box(s_,s_*rg.uniform(.5,1),s_*rg.uniform(.3,.7),0,T(x,y,s_*.2)@Rz(rg.uniform(0,360))@Rx(rg.uniform(-25,25)))
for i in range(500): s_ = rg.uniform(.015,.06); b.box(s_,s_*.7,s_*.5,0,T(rg.uniform(-44,38),rg.uniform(-9,9),s_*.3)@Rz(rg.uniform(0,360)))
b.obj('rubble', [concd], coll)
# the truck, parked beside the end wall: 7 m long, 3 m high
b = MB(); Q = T(-23.5,7.4,0)@Rz(14); b.box(2.5,1.22,1.0,0,Q@T(-1.0,0,1.95),bv=.04); b.box(3.5,1.0,.16,1,Q@T(0,0,.78)); b.box(.95,1.18,.62,0,Q@T(2.6,0,1.25),bv=.12); b.box(.72,1.1,.45,0,Q@T(2.42,0,2.2),bv=.2); b.box(.02,.95,.3,1,Q@T(3.16,0,2.2)@Ry(-12))
for x in (-2.3,-1.2,2.5):
    for y in (1,-1): b.cyl(.5,.32,1,Q@T(x,y*1.05,.5)@YR,n=20)
b.obj('truck', [conc, steel], coll)
# broken pieces from the physics
Z = np.load('phys.npz', allow_pickle=True); pose = Z['pose']; tag = Z['tag']; PC = [obj('p', Z['v'][i], Z['f'][i], steel if tag[i][0] in 'CDE' else concp) for i in range(len(tag))]
for i, o in enumerate(PC): o.data.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector', (np.array(Z['v'][i], np.float32)+Z['loc0'][i].astype(np.float32)).ravel())
for o in PC: o.rotation_mode = 'QUATERNION'
COVER = []
for x, th, y1, z1, t in ((WALL1,.35,16,15,43.2),(WALL2,.3,7.5,8.5,196.6)): # smooth skin of the unbroken wall, gone at the first contact
    v = [(x+a*(th+.012), c*y1, e*z1) for a in (-1,1) for c in (-1,1) for e in (0,1)]; o = obj('skin', v, [(0,1,3,2),(4,6,7,5)], concp); o.data.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector', np.array(v, np.float32).ravel()); COVER.append((t, o))
NEAR = {} # stones that would fill the lens are left out of that shot
for n, a_, b_ in CUTS:
    m = np.full(len(PC), 99.)
    for f in range(a_, b_):
        d = np.linalg.norm(pose[f,:,:3]-cam(f)['pos'], axis=1); m = np.minimum(m, d)
        if n in ('chase','dodge','standoff'): m[(d < 5)&(pose[f,:,2] > .8)] = 0
    NEAR[n] = m < 2.3
# puddle with rings from every tremor
px, py = np.meshgrid(np.linspace(-1,1,420), np.linspace(-1,1,340)); n1, n0 = 420, 340; edge = 1+.16*np.sin(3*np.arctan2(py,px)+1)+.09*np.sin(7*np.arctan2(py,px)); WXY = np.stack([-12.2+3.0*px, -.6+1.5*py], -1); inside = np.hypot(px,py) < .9*edge
idx = np.arange(n0*n1).reshape(n0,n1); qf = np.stack([idx[:-1,:-1],idx[:-1,1:],idx[1:,1:],idx[1:,:-1]],-1)[inside[:-1,:-1]]; pud = obj('puddle', np.c_[WXY.reshape(-1,2), np.full(n0*n1,.012)], qf, water, True); obj('wet', [(-16,-3,-.03),(-8,-3,-.03),(-8,2,-.03),(-16,2,-.03)], [(0,1,2,3)], water)
g7 = np.random.default_rng(77); HOP = [obj('hop', [(x*a*.6,y*a*.5,z*a*.4) for x in(-1,1) for y in(-1,1) for z in(-1,1)], [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)], conc) for a in g7.uniform(.02,.055,16)]; HP = np.c_[g7.uniform(-13.2,-10.6,16), g7.choice([-2.35,1.15],16)+g7.uniform(-.25,.25,16)]
TREM = [(s[0], .5+.12*s[3]*min(1,(12/abs(s[2][0]+12)))) for s in STEPS if s[0] < 90]+[(43.5,3.0)]; SRC = np.array([(-13.6,-.9),(-11.4,.2),(-12.4,-1.4)])
def ripple(f):
    h = np.zeros(px.shape)
    for t, a in TREM:
        if f <= t: continue
        for c in SRC: d = np.hypot(*(WXY-c).transpose(2,0,1)); q = d-(f-t)*.085; h += a*.0042*np.exp(-(q/.22)**2)*np.cos(q*26)*np.exp(-.035*(f-t))/(.5+d)
    return h
# floor breaking under heavy steps
CR = []
for i, (t, l, p, v) in enumerate(STEPS):
    if v < 4.2 or p[0] < WALL1: continue
    r = np.random.default_rng(900+i); b = MB(); s_ = .55+.055*v
    for k in range(9):
        an = 2*pi*k/9+r.normal(0,.2); q = V(cos(an),sin(an))*.3*s_; w_ = .045*s_
        for _ in range(5):
            an += r.normal(0,.42); e = q+V(cos(an),sin(an))*r.uniform(.2,.42)*s_; o_ = V(-sin(an),cos(an)); w2 = w_*.72; b.add([(*(q+o_*w_),0),(*(q-o_*w_),0),(*(e-o_*w2),0),(*(e+o_*w2),0)],[(0,1,2,3)],0); q = e; w_ = w2
    for k in range(8): an = 2*pi*k/8+r.normal(0,.2); q = r.uniform(.6,.95)*s_; b.box(r.uniform(.14,.3)*s_,r.uniform(.16,.34)*s_,.06,1,T(q*cos(an),q*sin(an),.03)@Rz(np.degrees(an))@Ry(-r.uniform(8,24)),bv=.1)
    o = b.obj(f'crack{i}', [crackm, floorm], coll); o.location = (p[0],p[1],.006); CR.append((t, o))
# chips thrown up by those steps, by the claws and by the walls: simple ballistic paths
chip = obj('chip', [(x*.5*(1+.3*y),y*.4,z*.3) for x in(-1,1) for y in(-1,1) for z in(-1,1)], [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)], conc); chip.location = (0,0,-90); CH = []
def burst(t, p, n, sp, up, size, dr=(0,0,0)):
    for _ in range(n): an = rg.uniform(0,2*pi); v = np.array([cos(an)*sp*rg.uniform(.2,1), sin(an)*sp*rg.uniform(.2,1), up*rg.uniform(.3,1)])+np.array(dr)*rg.uniform(.4,1.2); o = bpy.data.objects.new('ch', chip.data); coll.objects.link(o); CH.append((t, np.array(p,float)+rg.normal(0,.15,3)*[1,1,.3], v, size*rg.uniform(.4,1.4), rg.uniform(-12,12,3), o))
for t, l, p, v in STEPS:
    if v > 4.2 and p[0] > WALL1: burst(t+.3, p, 9, 1.2+.2*v, 1.2+.28*v, .05+.003*v, (.12*v,0,0))
for k in range(0,12,2): burst(LAND+k, (wx(LAND+k)-1.0, wy(LAND+k)+.9, .05), 6, 1.6, 2.2, .05, (0,3.5,0))
burst(43.6, (WALL1+.4,0,2.6), 90, 4, 4, .09, (7,0,1)); burst(197, (WALL2+.4,0,2.6), 130, 5, 5, .10, (10,0,1))
def lamp(kind, p, t, e, size, col):
    L = bpy.data.lights.new('l', kind); L.energy = e; L.color = col
    if kind == 'SPOT': L.spot_size = size; L.shadow_soft_size = .5; L.spot_blend = .5
    else: L.size = size
    o = bpy.data.objects.new('l', L); coll.objects.link(o); o.matrix_world = Matrix.Translation(p)@(Vector(t)-Vector(p)).to_track_quat('-Z','Y').to_matrix().to_4x4()
cold = (.78,.89,1)
for x in (-36,-20,-4,12,28): lamp('AREA', (x,4,16.6), (x+1,0,0), 1300, 5, cold)
lamp('AREA', (-41,0,9), (-30,0,2), 7000, 8, cold); lamp('SPOT', (-6,13.5,9), (-22,0,1), 26000, 1.0, cold); lamp('SPOT', (-14,-14,8.5), (2,0,1.5), 24000, 1.0, cold); lamp('SPOT', (18,13.5,8), (5,2,1.5), 17000, 1.0, (1,.86,.7)); lamp('SPOT', (COLX-17,-14,9), (COLX-2,0,2), 24000, 1.1, cold); lamp('AREA', (COLX-9,5,9), (COLX-1,0,2), 3500, 5, cold); lamp('SPOT', (COLX+17,11,9), (COLX+2,0,2), 30000, .8, (1,.86,.7)); lamp('AREA', (COLX+13,-12,7), (COLX+3,0,2), 2500, 4, cold)
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.5,.6,.72,1); w.node_tree.nodes['Background'].inputs[1].default_value = .035
cd = bpy.data.cameras.new('c'); cd.sensor_width = 36; cd.clip_start = .03; co = bpy.data.objects.new('c', cd); coll.objects.link(co); sc.camera = co
sc.render.engine = 'CYCLES'; cy = sc.cycles; cy.samples = SPP; cy.use_denoising = True; cy.max_bounces = 3; cy.diffuse_bounces = 2; cy.use_adaptive_sampling = False; cy.device = 'CPU'; sc.render.threads_mode = 'FIXED'; sc.render.threads = int(os.environ.get('TH','1')); sc.render.use_persistent_data = True
sc.render.resolution_x = WD; sc.render.resolution_y = HT; bpy.context.view_layer.use_pass_z = True; sc.render.image_settings.media_type = 'MULTI_LAYER_IMAGE' if hasattr(sc.render.image_settings,'media_type') else 'IMAGE'; sc.render.image_settings.file_format = 'OPEN_EXR_MULTILAYER'
def setmesh(me, v): me.vertices.foreach_set('co', v.astype(np.float32).ravel()); me.update()
def look(c): z = c['pos']-c['tgt']; z /= np.linalg.norm(z); x = np.cross((0,0,1), z); x /= np.linalg.norm(x); y = np.cross(z, x); M = np.eye(4); M[:3,0] = x; M[:3,1] = y; M[:3,2] = z; M = M@Rz(c['roll']); M[:3,3] = c['pos']; return M
def put(f):
    setmesh(rme, RB.at(f)); setmesh(wme, WB.at(f)); c = cam(f); cd.lens = c['lens']; co.matrix_world = Matrix(look(c).tolist()); hide = NEAR[c['name']]
    for t, o in COVER: o.hide_render = bool(f >= t)
    i = max(0, min(int(f), len(pose)-2)); q = min(1, max(0, f-i)); A, B_ = pose[i], pose[i+1]
    for k, o in enumerate(PC):
        o.hide_render = bool(hide[k])
        if tag[k][-1:] == 's' and o.get('set'): continue
        o['set'] = 1; o.location = A[k,:3]*(1-q)+B_[k,:3]*q; a_, b_ = A[k,3:], B_[k,3:]; b_ = -b_ if a_@b_ < 0 else b_; o.rotation_quaternion = Quaternion(a_*(1-q)+b_*q).normalized()
    for t, o in CR: o.hide_render = bool(f < t); o.scale = (min(1,.5+(f-t)*.25),)*2+(1,)
    for t, p, v, s, wv, o in CH:
        dt = (f-t)/24; o.hide_render = bool(dt < 0)
        if dt < 0: continue
        T1 = (v[2]+np.sqrt(max(0, v[2]**2+2*9.8*max(0,p[2]))))/9.8; d2 = min(dt, T1); x = p+v*d2+np.array([0,0,-4.9*d2*d2])
        if dt > T1: x[:2] += v[:2]*.25*(1-np.exp(-(dt-T1)*3))
        x[2] = max(x[2], s*.25); o.location = x; o.rotation_euler = wv*min(dt, T1*1.3); o.scale = (s,)*3
    if f < 60:
        for k, o in enumerate(HOP): # small stones hop at every step outside
            z_ = max([a*.05*(.6+.1*(k%5))*max(0, 4*((f-t)/(5+k%3))*(1-(f-t)/(5+k%3))) for t, a in TREM if t <= f]+[0]); o.location = (*HP[k], .02+z_); o.rotation_euler = (z_*9, k, z_*6)
    if f < 100: h = ripple(f); v = np.c_[WXY.reshape(-1,2), (.012+h).ravel()]; setmesh(pud.data, v)
for f in FR:
    fn = f'{OUT}/{f:04d}.npz'
    if os.path.exists(fn): continue
    t0 = time.time(); acc = 0
    for s in range(SUB):
        put(f+((s+.5)/SUB-.5)*.5); sc.render.filepath = f'/tmp/r{os.getpid()}.exr'; cy.seed = f*7+s; bpy.ops.render.render(write_still=True); E = {k: c for p in OpenEXR.File(sc.render.filepath, separate_channels=True).parts for k, c in p.channels.items()}; g = lambda q: [E[k].pixels for k in E if k.endswith(q)][0]; acc = acc+np.stack([g('Combined.'+q) for q in 'RGB'], -1)
        if s == SUB//2: dep = g('Depth.Z')
    np.savez(fn, c=(acc/SUB).astype(np.float16), z=np.minimum(dep, 500).astype(np.float16)); print(f, round(time.time()-t0,1), flush=True)
