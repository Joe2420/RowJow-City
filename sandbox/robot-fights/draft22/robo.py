"""Ironhorn as one mesh with its own surface, in the hall's light"""
import bpy,numpy as np,os,sys
sys.path[:0]=[os.path.expanduser('~/f2/t2'),os.path.expanduser('~/f2')]
def make(coll,glow=.1,rough=0.,kind='rhino'):
    import mats6; mats6.REST=True; from bake import Body6; import bake
    here=os.getcwd(); os.chdir(os.path.expanduser('~/f2/t2')); B=Body6(kind); d=os.path.expanduser('~/f2/v6/')+('rhino/' if kind=='rhino' else ''); m=mats6.trellis(d); os.chdir(here)
    me=bpy.data.meshes.new(kind); me.from_pydata(B.v.tolist(),[],B.f.tolist()); me.materials.append(m); me.update(); o=bpy.data.objects.new(kind,me); coll.objects.link(o); me.polygons.foreach_set('use_smooth',np.ones(len(me.polygons),bool))
    li=np.zeros(len(B.f)*3,np.int32); me.loops.foreach_get('vertex_index',li); u=B.uv.copy(); u[:,1]=1-u[:,1]; me.uv_layers.new(name='pic').data.foreach_set('uv',(B.uvl if B.uvl is not None else u[li]).astype(np.float32).ravel())
    A=me.attributes.new; A('vis','FLOAT','POINT').data.foreach_set('value',B.glow); A('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector',B.raw.astype(np.float32).ravel())
    if B.tint is not None: A('tint','FLOAT','POINT').data.foreach_set('value',B.tint)
    t=m.node_tree; b=t.nodes['Principled BSDF']; s=b.inputs['Emission Strength']; x=t.nodes.new('ShaderNodeMath'); x.operation='MULTIPLY'; t.links.new(s.links[0].from_socket,x.inputs[0]); x.inputs[1].default_value=glow; t.links.new(x.outputs[0],s); return B,o,m
def setv(me,v): me.vertices.foreach_set('co',v.astype(np.float32).ravel()); me.update()
def at(B,P):
    v=B.b6.deform(B.v,B.W,B.n,B.b6.follow(B.b,B.rob.solve(P)))
    for l in ('FL','FR','HL','HR'):
        d=-v[B.foot[l],2].min()-.01
        if d>0: h=np.clip(1-(v[:,2]+d)/1.5,0,1); v[:,2]+=d*h*h*(3-2*h)*B.leg[l]
    return v
def weather(m,gain=2.0,dust=.55):
    """years in a dusty hall: duller iron, dry dust on everything that faces up and on the lower legs"""
    t=m.node_tree; N,L=t.nodes,t.links; b=N['Principled BSDF']
    def M(op,x,y=None,c=False,z=None):
        q=N.new('ShaderNodeMath'); q.operation=op; q.use_clamp=c
        for i,v in enumerate((x,y,z)):
            if v is None: continue
            if isinstance(v,(int,float)): q.inputs[i].default_value=v
            else: L.new(v,q.inputs[i])
        return q.outputs[0]
    def rng(x,a,b2,c=0.,d=1.):
        q=N.new('ShaderNodeMapRange'); q.interpolation_type='SMOOTHSTEP'; L.new(x,q.inputs[0])
        for i,v in enumerate((a,b2,c,d)): q.inputs[i+1].default_value=v
        return q.outputs[0]
    def mix(f,x,y):
        q=N.new('ShaderNodeMix'); q.data_type='RGBA'; L.new(f,q.inputs[0])
        for i,v in((6,x),(7,y)):
            if isinstance(v,tuple): q.inputs[i].default_value=(*v,1)
            else: L.new(v,q.inputs[i])
        return q.outputs[2]
    def src(n): return b.inputs[n].links[0].from_socket if b.inputs[n].links else b.inputs[n].default_value
    ra=N.new('ShaderNodeAttribute'); ra.attribute_name='rest'; ns=lambda s,d=6,r=.65:(lambda q:(setattr(q.inputs['Scale'],'default_value',s),setattr(q.inputs['Detail'],'default_value',d),setattr(q.inputs['Roughness'],'default_value',r),L.new(ra.outputs['Vector'],q.inputs['Vector']),q.outputs[0])[-1])(N.new('ShaderNodeTexNoise'))
    ge=N.new('ShaderNodeNewGeometry'); sx=N.new('ShaderNodeSeparateXYZ'); L.new(ge.outputs['Normal'],sx.inputs[0]); up=sx.outputs[2]; sp=N.new('ShaderNodeSeparateXYZ'); L.new(ge.outputs['Position'],sp.inputs[0]); ht=sp.outputs[2]
    n1,n2,n3=ns(1.7),ns(9.,8,.7),ns(45.,4,.7); ao=N.new('ShaderNodeAmbientOcclusion'); ao.samples=4; ao.inputs['Distance'].default_value=.18; occ=M('SUBTRACT',1.,ao.outputs['AO'])
    d=M('ADD',rng(up,.15,.95,0,.62),M('ADD',rng(ht,1.1,.0,0,.42),M('MULTIPLY',occ,.35))); d=M('MULTIPLY',d,rng(M('ADD',M('MULTIPLY',n1,.5),M('MULTIPLY',n2,.5)),.36,.62)); d=M('MULTIPLY',d,rng(n3,.25,.6,.55,1.)); vi=N.new('ShaderNodeAttribute'); vi.attribute_name='vis'; d=M('MULTIPLY',M('MULTIPLY',d,dust*1.5,True),M('SUBTRACT',1.,vi.outputs['Fac'],True),True)
    g=N.new('ShaderNodeHueSaturation'); g.inputs['Value'].default_value=gain; g.inputs['Saturation'].default_value=.9; L.new(src('Base Color'),g.inputs['Color'])
    streak=mix(rng(M('ADD',M('MULTIPLY',n2,.6),M('MULTIPLY',n1,.4)),.55,.72,0,.55),g.outputs[0],(.105,.062,.038))
    col=mix(d,streak,(.27,.245,.215)); r0,m0=src('Roughness'),src('Metallic'); L.new(col,b.inputs['Base Color'])
    L.new(M('ADD',M('MULTIPLY',r0,M('SUBTRACT',1.,d)),M('MULTIPLY',d,.95)),b.inputs['Roughness']); L.new(M('MULTIPLY',m0,M('SUBTRACT',1.,M('MULTIPLY',d,1.,True))),b.inputs['Metallic'])
    es=b.inputs['Emission Strength']; hot=rng(M('ADD',M('MULTIPLY',n2,.6),M('MULTIPLY',n3,.4)),.36,.60,.30,1.15); L.new(M('MULTIPLY',es.links[0].from_socket,hot),es)
