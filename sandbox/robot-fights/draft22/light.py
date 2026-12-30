"""the hall as light: every surface sends out exactly the light the photo recorded there"""
import bpy,numpy as np
from hall import *
def photo(strength=1.):
    m=bpy.data.materials.new('photo'); m.use_nodes=True; t=m.node_tree; t.nodes.clear(); g=t.nodes.new('ShaderNodeNewGeometry'); s=t.nodes.new('ShaderNodeVectorMath'); s.operation='SUBTRACT'; s.inputs[1].default_value=(0,0,H); t.links.new(g.outputs['Position'],s.inputs[0]); n=t.nodes.new('ShaderNodeVectorMath'); n.operation='NORMALIZE'; t.links.new(s.outputs[0],n.inputs[0])
    # photo: u=.5 is north (+y); Blender: u=.5 is -y ... turned by hand
    mp=t.nodes.new('ShaderNodeVectorRotate'); mp.rotation_type='Z_AXIS'; mp.inputs['Angle'].default_value=ROT; t.links.new(n.outputs[0],mp.inputs['Vector']); e=t.nodes.new('ShaderNodeTexEnvironment'); e.image=bpy.data.images.load('/root/hd/light2k.exr',check_existing=True); e.interpolation='Linear'; t.links.new(mp.outputs[0],e.inputs[0])
    em=t.nodes.new('ShaderNodeEmission'); em.inputs[1].default_value=strength; t.links.new(e.outputs[0],em.inputs[0]); o=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(em.outputs[0],o.inputs[0]); m.cycles.emission_sampling='FRONT_BACK'; return m
ROT=-np.pi/2
def hall_light(coll):
    n0=set(coll.objects); build(coll); m=photo(); H_=[o for o in coll.objects if o not in n0]
    for o in H_:
        o.data.materials.append(m); o.visible_camera=False
    # the window strip gets its own quad, so its light is sampled well
    w=bpy.data.objects['wallN']; bpy.data.objects.remove(w); H_=[o for o in coll.objects if o not in n0]
    for a,b,k in((0,4.0,'n1'),(5.15,9,'n3')): o=quad(k,[(-9.2,17.3,a),(34,17.3,a),(34,17.3,b),(-9.2,17.3,b)],coll); o.data.materials.append(m); o.visible_camera=False
    for i,x in enumerate(np.linspace(-9.2,34,8)[:-1]): o=quad('win%d'%i,[(x,17.3,4.0),(x+43.2/7,17.3,4.0),(x+43.2/7,17.3,5.15),(x,17.3,5.15)],coll); o.data.materials.append(m); o.visible_camera=False
    f=bpy.data.objects['floor']; f.hide_render=True; return m
