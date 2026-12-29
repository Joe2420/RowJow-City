"""look3.py OUT W SPP f.. : test pictures of the empty factory from the film cameras"""
import sys; A=sys.argv; sys.argv=['x']
from env import *
from tone import tone
import cv2,OpenEXR,time
OUT,WD,SPP=A[1],int(A[2]),int(A[3]); bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; coll=sc.collection
t0=time.time(); D=build(coll); print('built',round(time.time()-t0),sum(len(o.data.polygons) for o in coll.objects if o.type=='MESH'),flush=True)
def box(n,v,m): o=bpy.data.objects.new(n,bpy.data.meshes.new(n)); o.data.from_pydata(v,[],[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]); o.data.materials.append(m); coll.objects.link(o)
bb=lambda x,a,b,c,z:[(x+i*a,j*b,z+k*c) for i in(-1,1) for j in(-1,1) for k in(-1,1)]
if '--w' not in A: box('w1',bb(WALL1,.35,16,7.5,7.5),D['panel']); box('w2',bb(WALL2,.3,7.5,4.25,4.25),D['panel'])
from light3 import light; light(sc,coll,LAMPS)
cd=bpy.data.cameras.new('c'); cd.sensor_width=36; cd.clip_start=.03; cd.clip_end=400; co=bpy.data.objects.new('c',cd); coll.objects.link(co); sc.camera=co
sc.render.engine='CYCLES'; cy=sc.cycles; cy.samples=SPP; cy.use_denoising=True; cy.max_bounces=4; cy.diffuse_bounces=2; cy.glossy_bounces=2; cy.use_adaptive_sampling=False; cy.device='CPU'; cy.sample_clamp_indirect=4; sc.render.threads_mode='FIXED'; sc.render.threads=4; sc.render.use_persistent_data=True; cy.use_light_tree=True
sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.render.image_settings.media_type='MULTI_LAYER_IMAGE'; sc.render.image_settings.file_format='OPEN_EXR_MULTILAYER'; bpy.context.view_layer.use_pass_z=True
from warp import look
for f in map(int,[a for a in A[4:] if a[0]!='-']):
    c=cam(f); cd.lens=c['lens']; co.matrix_world=Matrix(look(c).tolist()); sc.render.filepath='/tmp/l3.exr'; t0=time.time(); bpy.ops.render.render(write_still=True); E={k:q for p in OpenEXR.File('/tmp/l3.exr',separate_channels=True).parts for k,q in p.channels.items()}; g=lambda q:[E[k].pixels for k in E if k.endswith(q)][0]; i=np.stack([g('Combined.'+q) for q in 'BGR'],-1); print('F',f,round(time.time()-t0,1),flush=True)
    np.savez(f'{OUT}/{f:04d}.npz',c=i[...,::-1].astype(np.float16),z=np.minimum(g('Depth.Z'),500)); cv2.imwrite(f'{OUT}/{f:04d}.jpg',(tone(i)*255).astype(np.uint8))
