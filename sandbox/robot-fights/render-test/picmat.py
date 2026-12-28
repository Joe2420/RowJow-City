"""Robot surface: picture colours on the visible side, worn iron everywhere else."""
import os
import bpy
import mats

def material(kind, tp):
    m=mats.metal('iron',(.012,.013,.014),(.045,.046,.048),(.40,.60),.25,.7,1.8,1.,edge=(.30,.28,.26)); t=m.node_tree; N,L=t.nodes,t.links; iron=N['Principled BSDF']; o=[n for n in N if n.type=='OUTPUT_MATERIAL'][0]
    uv=N.new('ShaderNodeUVMap'); uv.uv_map='pic'
    def img(p,cs): i=N.new('ShaderNodeTexImage'); i.image=bpy.data.images.load(os.path.abspath(p)); i.image.colorspace_settings.name=cs; i.extension='EXTEND'; L.new(uv.outputs[0],i.inputs[0]); return i
    a=img(tp+'_alb.png','sRGB'); x=img(tp+'_aux.png','Non-Color'); sp=N.new('ShaderNodeSeparateColor'); L.new(x.outputs[0],sp.inputs[0]); fire,hgt,tooth=sp.outputs
    p=N.new('ShaderNodeBsdfPrincipled'); L.new(a.outputs[0],p.inputs['Base Color'])
    def mth(op,a_,b_,c=False):
        q=N.new('ShaderNodeMath'); q.operation=op; q.use_clamp=c
        for i,z in enumerate((a_,b_)):
            if isinstance(z,(int,float)): q.inputs[i].default_value=z
            else: L.new(z,q.inputs[i])
        return q.outputs[0]
    L.new(mth('MULTIPLY',mth('SUBTRACT',1.,tooth),.88),p.inputs['Metallic']); L.new(mth('SUBTRACT',.70,mth('MULTIPLY',hgt,.40),True),p.inputs['Roughness'])
    bp=N.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.7; bp.inputs['Distance'].default_value=.03; L.new(hgt,bp.inputs['Height']); L.new(bp.outputs[0],p.inputs['Normal'])
    r=N.new('ShaderNodeValToRGB'); e=r.color_ramp.elements; e[0].color=(.0,0,0,1); e[1].color=(1,.10,.03,1); q=e.new(.45); q.color=(.8,.01,.005,1); L.new(fire,r.inputs[0]); L.new(img(tp+'_col.png','sRGB').outputs[0] if kind=='rhino' else r.outputs[0],p.inputs['Emission Color']); L.new(mth('MULTIPLY',fire,3.2 if kind=='wolf' else 9.),p.inputs['Emission Strength'])
    vi=N.new('ShaderNodeAttribute'); vi.attribute_name='vis'; mx=N.new('ShaderNodeMixShader'); L.new(mth('MULTIPLY',vi.outputs['Fac'],.93),mx.inputs[0]); L.new(iron.outputs[0],mx.inputs[1]); L.new(p.outputs[0],mx.inputs[2]); L.new(mx.outputs[0],o.inputs['Surface']); return m
