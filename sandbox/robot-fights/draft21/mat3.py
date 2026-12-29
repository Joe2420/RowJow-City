"""mat3.py : materials from scanned CC0 textures, mapped in metres (box projection), with dirt, dust, wet patches and rust on top"""
import bpy,os
TXD='/root/env/tex/'
IM={}
def img(n,k,cs):
    p=f'{TXD}{n}_{k}.jpg'
    if not os.path.exists(p): return None
    if (n,k) not in IM: i=bpy.data.images.load(p); i.colorspace_settings.name=cs; IM[n,k]=i
    return IM[n,k]
class G:
    def __init__(s,name):
        s.M=bpy.data.materials.new(name); s.M.use_nodes=True; s.t=s.M.node_tree; s.b=s.t.nodes['Principled BSDF']
    def n(s,ty,**k):
        x=s.t.nodes.new('ShaderNode'+ty)
        for a,b in k.items(): setattr(x,a,b)
        return x
    def l(s,a,b): s.t.links.new(a,b)
    def m(s,op,a,b=0.,c=None,clamp=False):
        x=s.n('Math',operation=op,use_clamp=clamp)
        for i,q in enumerate((a,b,c)):
            if q is None: continue
            if isinstance(q,(int,float)): x.inputs[i].default_value=q
            else: s.l(q,x.inputs[i])
        return x.outputs[0]
    def ramp(s,v,a,b,c=0.,d=1.):
        x=s.n('MapRange'); x.clamp=True; x.interpolation_type='SMOOTHSTEP'; s.l(v,x.inputs[0])
        for i,q in zip((1,2,3,4),(a,b,c,d)): x.inputs[i].default_value=q
        return x.outputs[0]
    def mix(s,f,a,b,ty='MIX'):
        x=s.n('Mix',data_type='RGBA',blend_type=ty); x.clamp_factor=True
        for i,q in ((0,f),(6,a),(7,b)):
            if isinstance(q,(int,float)): x.inputs[i].default_value=q
            elif isinstance(q,tuple): x.inputs[i].default_value=(*q,1)
            else: s.l(q,x.inputs[i])
        return x.outputs[2]
    def coord(s,attr=None):
        if attr: a=s.n('Attribute'); a.attribute_name=attr; return a.outputs['Vector']
        return s.n('NewGeometry').outputs['Position']
    def scl(s,v,k,off=(0,0,0)):
        x=s.n('Mapping'); s.l(v,x.inputs[0]); x.inputs[3].default_value=(k,)*3 if not isinstance(k,tuple) else k; x.inputs[1].default_value=off; return x.outputs[0]
    def noise(s,v,sc,det=5,rough=.6): x=s.n('TexNoise'); s.l(v,x.inputs['Vector']); x.inputs['Scale'].default_value=sc; x.inputs['Detail'].default_value=det; x.inputs['Roughness'].default_value=rough; return x.outputs[0]
    def tex(s,n,k,v,cs='Non-Color'):
        i=img(n,k,cs)
        if i is None: return None
        x=s.n('TexImage',image=i,projection='BOX'); x.projection_blend=.2; s.l(v,x.inputs[0]); return x.outputs[0]
def pbr(name,tx,size=2.5,attr=None,tint=(1,1,1),gain=1.,sat=1.,second=None,s2=None,cov=(.48,.60),nz=.35,metal=0.,bump=1.,dust=.5,dustc=(.17,.16,.145),grime=.7,wet=None,rough=(0.,1.),stain=.5,oil=0.,extra=None):
    """second = other scan laid over it in patches; dust settles on faces that look up; grime gathers near the floor; wet = noise window for wet patches"""
    g=G(name); p=g.coord(attr); v=g.scl(p,1/size); P=g.coord()
    c=g.tex(tx,'diff',v,'sRGB'); r=g.tex(tx,'rough',v); h=g.tex(tx,'disp',v); r=r if r else None
    if r is None: r=g.n('Value').outputs[0]; r.default_value=.6
    if h is None: h=c
    if second:
        v2=g.scl(p,1/(s2 or size),(.37,.21,.11)); m=g.ramp(g.noise(p,nz,7,.62),*cov); c=g.mix(m,c,g.tex(second,'diff',v2,'sRGB')); r2=g.tex(second,'rough',v2); h2=g.tex(second,'disp',v2)
        if r2: r=g.mix(m,r,r2)
        if h2: h=g.mix(m,h,h2)
    else: m=None
    if stain:   # broad uneven tone, long run-off marks
        n1=g.noise(p,.23,6,.6); n2=g.noise(g.scl(p,(1.6,1.6,.09)),1.,5,.65); k=g.m('MULTIPLY',g.ramp(n1,.3,.72,1-stain*.75,1.12),g.ramp(n2,.38,.66,1-stain*.55,1.05)); x=g.n('VectorMath',operation='SCALE'); g.l(c,x.inputs[0]); g.l(k,x.inputs['Scale']); c=x.outputs[0]
    if sat!=1.: x=g.n('HueSaturation'); x.inputs['Saturation'].default_value=sat; g.l(c,x.inputs['Color']); c=x.outputs[0]
    c=g.mix(1.,c,tuple(gain*q for q in tint),'MULTIPLY')
    sep=g.n('SeparateXYZ'); g.l(P,sep.inputs[0]); z=sep.outputs[2]
    if grime: k=g.m('MULTIPLY',g.ramp(g.m('ADD',z,g.m('MULTIPLY',g.noise(P,.9,5),1.6)),.5,2.4,1.,0.),grime); c=g.mix(k,c,(.055,.05,.044))
    if oil: k=g.m('MULTIPLY',g.ramp(g.noise(P,.55,6,.55),.60,.70),oil); c=g.mix(k,c,(.012,.011,.010)); r=g.mix(k,r,(.22,)*3)
    if dust: nr=g.n('NewGeometry').outputs['Normal']; q=g.n('SeparateXYZ'); g.l(nr,q.inputs[0]); k=g.m('MULTIPLY',g.m('MULTIPLY',g.ramp(q.outputs[2],.35,.95),g.ramp(g.noise(P,1.3,6),.32,.62,.35,1.)),dust); c=g.mix(k,c,dustc); r=g.mix(k,r,(.95,)*3); mt=g.m('MULTIPLY',g.m('SUBTRACT',1.,k),metal)
    else: mt=metal
    B=g.n('Bump'); B.inputs['Strength'].default_value=min(1.,bump); B.inputs['Distance'].default_value=.03*bump; g.l(h,B.inputs['Height'])
    if wet:   # puddles: a level film of water in the low places
        w=g.ramp(g.m('SUBTRACT',g.noise(P,wet[2],4,.5),g.m('MULTIPLY',h,.07)),wet[0],wet[1]); q=g.n('SeparateXYZ'); g.l(P,q.inputs[0]); ex=g.m('DIVIDE',g.m('ADD',q.outputs[0],12.2),2.9); ey=g.m('DIVIDE',g.m('ADD',q.outputs[1],.6),1.5); el=g.m('ADD',g.m('ADD',g.m('MULTIPLY',ex,ex),g.m('MULTIPLY',ey,ey)),g.m('MULTIPLY',g.m('SUBTRACT',g.noise(P,.9,4),.5),1.5)); w=g.m('MAXIMUM',w,g.ramp(el,.86,.90,1.,0.)); c=g.mix(g.ramp(w,0.,.5,0.,.62),c,(.012,.012,.013)); r=g.mix(w,r,(.04,)*3); B.inputs['Strength'].default_value=1.; g.l(g.m('SUBTRACT',1.,g.m('MULTIPLY',w,.985)),B.inputs['Strength'])
    if extra:
        c,r=extra(g,P,c,r)
        if hasattr(g,'ag'): g.l(g.ag.outputs[0],B.inputs['Normal'])
    g.l(c,g.b.inputs['Base Color']); g.l(g.m('MULTIPLY_ADD',r,rough[1],rough[0],clamp=True),g.b.inputs['Roughness']); g.l(B.outputs[0],g.b.inputs['Normal'])
    if isinstance(mt,float): g.b.inputs['Metallic'].default_value=mt
    else: g.l(mt,g.b.inputs['Metallic'])
    return g.M
def glow(name,c,e):
    g=G(name); g.b.inputs['Base Color'].default_value=(0,0,0,1); g.b.inputs['Emission Color'].default_value=(*c,1); g.b.inputs['Emission Strength'].default_value=e; return g.M

def panel(name,attr,x0=-16.,w=32.,h=15.,gain=.62,tint=(1.,1.,1.)):
    """the pale panel wall of the opening shot: its picture lies on the wall in metres, scanned concrete gives the grain"""
    g=G(name); p=g.coord(attr); q=g.n('SeparateXYZ'); g.l(p,q.inputs[0]); cb=g.n('CombineXYZ'); g.l(g.m('DIVIDE',g.m('SUBTRACT',q.outputs[1],x0),w),cb.inputs[0]); g.l(g.m('DIVIDE',q.outputs[2],h),cb.inputs[1])
    i=bpy.data.images.load(TXD+'panelwall_diff.png'); t=g.n('TexImage',image=i,extension='MIRROR'); g.l(cb.outputs[0],t.inputs[0]); v=g.scl(p,1/2.2); d=g.tex('concrete_wall_008','diff',v,'sRGB'); h_=g.tex('concrete_wall_008','disp',v); bw=g.n('RGBToBW'); g.l(d,bw.inputs[0]); k=g.ramp(bw.outputs[0],.12,.55,.72 if attr is None else .45,1.22 if attr is None else 1.3)
    x=g.n('VectorMath',operation='SCALE'); g.l(t.outputs[0],x.inputs[0]); g.l(g.m('MULTIPLY',k,gain),x.inputs['Scale']); c=g.mix(1.,x.outputs[0],tint,'MULTIPLY'); g.l(c,g.b.inputs['Base Color']); g.l(g.ramp(bw.outputs[0],.1,.6,.95,.7),g.b.inputs['Roughness'])
    b2=g.n('RGBToBW'); g.l(t.outputs[0],b2.inputs[0]); B=g.n('Bump'); B.inputs['Strength'].default_value=.8; B.inputs['Distance'].default_value=.03; g.l(g.m('ADD',h_,g.m('MULTIPLY',b2.outputs[0],1.2)),B.inputs['Height']); g.l(B.outputs[0],g.b.inputs['Normal']); return g.M
