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

def finish(B,o,m,keys,q0=(1.5,1.33,.95)):
    """the painted finish lies on the model itself. keys = [(ratio picture, vertices in that key's pose, camera position, rotation matrix, fov, picture w, x0, y0, size, depth picture, strength)]"""
    import cv2; me=o.data; n=len(B.v); t=m.node_tree; N,L=t.nodes,t.links; b=N['Principled BSDF']; f=B.f; li=np.zeros(len(f)*3,np.int32); me.loops.foreach_get('vertex_index',li)
    lg=[]; ws=[]; TOL=float(os.environ.get('KTOL','.45')); SOF=int(os.environ.get('KSOFT','10')); FA,FB=map(float,os.environ.get('KFAC','.10,.45').split(',')); q0=tuple(map(float,os.environ['Q0'].split(','))) if 'Q0' in os.environ else q0
    for i,(p,v,cp,R,fov,W,x0,y0,sz,z,k) in enumerate(keys):
        fn=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]]); nn=np.zeros_like(v); [np.add.at(nn,f[:,j],fn) for j in range(3)]; nn/=np.linalg.norm(nn,axis=1,keepdims=True)+1e-9
        d=v-cp; q=d@R; r=np.linalg.norm(d,axis=1); F=W/2/np.tan(fov/2); x=W/2+F*q[:,0]/-q[:,2]; y=W*9/32+F*q[:,1]/q[:,2]; fac=np.clip(-(d*nn).sum(1)/r,0,1)
        zz=cv2.dilate(np.minimum(z,1e3).astype(np.float32),np.ones((3,3))); zn=cv2.erode(np.minimum(z,1e3).astype(np.float32),np.ones((13,13))); zi=np.clip(np.round(y*z.shape[0]/(W*9/16)-.5),0,z.shape[0]-1).astype(int); zj=np.clip(np.round(x*z.shape[1]/W-.5),0,z.shape[1]-1).astype(int); zz=zz[zi,zj]; vis=(-q[:,2]<zz+.12)&(-q[:,2]<zn[zi,zj]+TOL)
        w=vis*np.clip((fac-FA)/FB,0,1)**1.5*k
        if os.environ.get('DBGK'): np.savez('/tmp/dk%d.npz'%i,x=x,y=y,fac=fac,d=-q[:,2],zz=zz,zn=zn[zi,zj],w=w)
        # soften where the view ends, along the surface
        _,mg=np.unique(np.round(B.raw*2000).astype(np.int64),axis=0,return_inverse=True); mg=mg.ravel(); nm_=mg.max()+1; wm=np.zeros(nm_); np.maximum.at(wm,mg,w); w=wm; A=mg[np.r_[f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]]; dg=np.bincount(A.ravel(),minlength=nm_)+1e-6
        for _ in range(SOF): s=np.bincount(A[:,0],w[A[:,1]],nm_)+np.bincount(A[:,1],w[A[:,0]],nm_); w=np.minimum(w,.5*w+.5*s/dg)
        w=w[mg]; u=np.c_[(x-x0)/sz,1-(y-y0)/sz]; w=w*((u>.003)&(u<.997)).all(1); me.uv_layers.new(name='k%d'%i).data.foreach_set('uv',u[li].astype(np.float32).ravel()); ws.append(w); print('key',i,'covers',round(float((w>.05).mean()),3))
    # the first key rules, the next ones fill what it cannot see
    left=np.ones(n); acc=None
    for i,w in enumerate(ws):
        a=np.clip(w*(3. if i==0 else 2.5),0,1)*left; left=left-a; me.attributes.new('kw%d'%i,'FLOAT','POINT').data.foreach_set('value',a.astype(np.float32))
        uv=N.new('ShaderNodeUVMap'); uv.uv_map='k%d'%i; im=N.new('ShaderNodeTexImage'); im.image=bpy.data.images.load(keys[i][0]); im.image.colorspace_settings.name='Non-Color'; im.extension='EXTEND'; im.interpolation='Cubic'; L.new(uv.outputs[0],im.inputs[0]); at=N.new('ShaderNodeAttribute'); at.attribute_name='kw%d'%i
        sq=N.new('ShaderNodeVectorMath'); sq.operation='MULTIPLY'; L.new(im.outputs[0],sq.inputs[0]); L.new(im.outputs[0],sq.inputs[1]); sc=N.new('ShaderNodeVectorMath'); sc.operation='SCALE'; L.new(sq.outputs[0],sc.inputs[0]); ml=N.new('ShaderNodeMath'); ml.operation='MULTIPLY'; L.new(at.outputs['Fac'],ml.inputs[0]); ml.inputs[1].default_value=6.; L.new(ml.outputs[0],sc.inputs['Scale']); lg.append(sc.outputs[0])
    me.attributes.new('kwr','FLOAT','POINT').data.foreach_set('value',left.astype(np.float32)); at=N.new('ShaderNodeAttribute'); at.attribute_name='kwr'; sc=N.new('ShaderNodeVectorMath'); sc.operation='SCALE'; sc.inputs[0].default_value=q0; L.new(at.outputs['Fac'],sc.inputs['Scale']); s=sc.outputs[0]
    for q in lg: ad=N.new('ShaderNodeVectorMath'); ad.operation='ADD'; L.new(s,ad.inputs[0]); L.new(q,ad.inputs[1]); s=ad.outputs[0]
    # where the paint is darker than the plain model, everything the surface sends back gets darker, glancing shine included
    s0_=s; lm=N.new('ShaderNodeRGBToBW'); L.new(s,lm.inputs[0]); tt=N.new('ShaderNodeClamp'); L.new(lm.outputs[0],tt.inputs[0]); tt.inputs[1].default_value=.06; iv=N.new('ShaderNodeMath'); iv.operation='DIVIDE'; iv.inputs[0].default_value=1.; L.new(tt.outputs[0],iv.inputs[1]); sn=N.new('ShaderNodeVectorMath'); sn.operation='SCALE'; L.new(s,sn.inputs[0]); L.new(iv.outputs[0],sn.inputs['Scale']); s=sn.outputs[0]
    ou=next(n_ for n_ in N if n_.type=='OUTPUT_MATERIAL'); bl=N.new('ShaderNodeEmission'); bl.inputs[1].default_value=0.; ms=N.new('ShaderNodeMixShader'); L.new(tt.outputs[0],ms.inputs[0]); L.new(bl.outputs[0],ms.inputs[1]); L.new(b.outputs[0],ms.inputs[2]); L.new(ms.outputs[0],ou.inputs[0])
    if os.environ.get('DBGQ'): L.new(s0_,bl.inputs[0]); bl.inputs[1].default_value=.3; L.new(bl.outputs[0],ou.inputs[0])
    for nm in ('Base Color','Emission Color'):
        mu=N.new('ShaderNodeVectorMath'); mu.operation='MULTIPLY'; i=b.inputs[nm]
        if i.links: L.new(i.links[0].from_socket,mu.inputs[0])
        else: mu.inputs[0].default_value=tuple(i.default_value)[:3]
        L.new(s,mu.inputs[1]); L.new(mu.outputs[0],i)
