"""grey look at the physics. prev5.py P5.npz OUT f.."""
import sys,os; A=sys.argv[:]; sys.path[:0]=[os.path.expanduser('~/f2/t3')]
import bpy,math,numpy as np; from mathutils import Quaternion; from scipy.spatial import ConvexHull
import robo,ram,frac3
Z=np.load(A[1],allow_pickle=True); PO=Z['pose']; P=Z['P']; X0,X1,Z0,Z1=-3.1,2.75,.3,4.05; D=ram.TH; C,_=frac3.cells(P,X0,X1,D,Z1-Z0); os.makedirs(A[2],exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; co_=sc.collection
def mat(c): m=bpy.data.materials.new('m'); m.use_nodes=True; m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(*c,1); return m
fr,br,dk=mat((.62,.60,.55)),mat((.33,.31,.28)),mat((.05,.05,.055))
def ob(v,f,m,n): me=bpy.data.meshes.new(n); me.from_pydata(v,[],f); [me.materials.append(x) for x in m]; o=bpy.data.objects.new(n,me); co_.objects.link(o); return o
OB=[]
for i,c in enumerate(C):
    v=c['v']-c['o']; h=ConvexHull(v); F=[]; M=[]
    for t,e in zip(h.simplices,h.equations): F.append([int(k) for k in t]); M.append(0 if e[1]<-.99 and abs(v[t[0]][1]+c['o'][1])<1e-4 else 1)
    o=ob(v.tolist(),F,(fr,br),'c%d'%i); o.data.polygons.foreach_set('material_index',M); o.rotation_mode='QUATERNION'; OB.append(o)
B,ro,m=robo.make(co_,0.); ro.data.materials[0]=dk
Y=ram.WY
ob([(-40,-40,0),(40,-40,0),(40,60,0),(-40,60,0)],[(0,1,2,3)],(br,),'f'); ob([(-12,Y,0),(X0,Y,0),(X0,Y,6),(-12,Y,6),(X1,Y,0),(12,Y,0),(12,Y,6),(X1,Y,6),(X0,Y,Z1),(X1,Y,Z1),(X0,Y,0),(X1,Y,0),(X0,Y,Z0),(X1,Y,Z0)],[(0,1,2,3),(4,5,6,7),(8,9,7,2),(10,11,13,12)],(fr,),'w')
c=bpy.data.cameras.new('c'); cm=bpy.data.objects.new('c',c); co_.objects.link(cm); sc.camera=cm; cm.location=(.9,1.,1.55); cm.rotation_euler=(math.radians(91.6),0,math.radians(3)); c.angle=math.radians(26)
l=bpy.data.lights.new('s','SUN'); l.energy=2.5; l.angle=.3; lo=bpy.data.objects.new('s',l); lo.rotation_euler=(.75,.5,0); co_.objects.link(lo); w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.6,.65,.7,1); w.node_tree.nodes['Background'].inputs[1].default_value=.7
sc.render.engine='CYCLES'; sc.cycles.samples=8; sc.cycles.use_denoising=True; sc.cycles.max_bounces=2; sc.render.resolution_x=int(os.environ.get('W','640')); sc.render.resolution_y=sc.render.resolution_x*9//16; sc.render.use_persistent_data=True
for f in map(int,A[3:]):
    for i,o in enumerate(OB): o.location=PO[f,i,:3]; o.rotation_quaternion=PO[f,i,3:]
    robo.setv(ro.data,robo.at(B,ram.pose(f))); sc.render.filepath=f'{A[2]}/{f:04d}.png'; bpy.ops.render.render(write_still=True)
