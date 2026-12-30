"""position pass of the hall. blender python: pano -> depth from the photo point; view -> positions for a camera"""
import bpy,sys,numpy as np,math,os
from mathutils import Matrix,Vector
from hall import *
def setup(w,h):
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; coll=sc.collection; build(coll)
    sc.render.engine='CYCLES'; sc.cycles.device='CPU'; sc.cycles.samples=1; sc.cycles.use_denoising=False; sc.cycles.use_adaptive_sampling=False; sc.cycles.pixel_filter_type='BOX'; sc.cycles.filter_width=.01; sc.cycles.max_bounces=0
    sc.render.resolution_x=w; sc.render.resolution_y=h; sc.render.resolution_percentage=100; vl=sc.view_layers[0]; vl.use_pass_position=True; vl.use_pass_object_index=True; vl.use_pass_normal=True
    m=bpy.data.materials.new('m')
    for i,o in enumerate(coll.objects):
        o.data.materials.append(m); o.pass_index=1 if not o.name.startswith(OCC) else 2
    c=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',c); coll.objects.link(co); sc.camera=co; sc.render.image_settings.media_type='MULTI_LAYER_IMAGE'; sc.render.image_settings.file_format='OPEN_EXR_MULTILAYER'; sc.render.image_settings.color_depth='32'; return sc,co
def rd(p):
    import OpenEXR
    d={}
    for q in OpenEXR.File(p,separate_channels=True).parts:
        for k,v in q.channels.items(): d[k.replace('ViewLayer.','')]=v.pixels
    return d
if __name__=='__main__':
    sc,co=setup(4096,2048); co.data.type='PANO'
    try: co.data.panorama_type='EQUIRECTANGULAR'
    except Exception: co.data.cycles.panorama_type='EQUIRECTANGULAR'
    co.location=(0,0,H); co.rotation_euler=(math.pi/2,0,0); sc.render.filepath='/root/hd/pano.exr'; bpy.ops.render.render(write_still=True)
    d=rd('/root/hd/pano.exr'); np.savez('/root/hd/pano.npz',P=np.stack([d['Position.'+c] for c in 'XYZ'],-1).astype(np.float32),N=np.stack([d['Normal.'+c] for c in 'XYZ'],-1).astype(np.float16),i=d['Object Index.X'].astype(np.uint8))
