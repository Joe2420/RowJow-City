"""Worn metal: bare bright edges, scratches, grime and rust in the corners. All procedural."""
import bpy
REST=False
def metal(name,dark,light,rough=(.28,.5),rust=.5,wear=1.,scr=1.,bump=1.,rustcol=(.20,.07,.022),metallic=1.,edge=(.52,.50,.47)):
    M=bpy.data.materials.new(name); M.use_nodes=True; t=M.node_tree; N=t.nodes; L=t.links; b=N.get('Principled BSDF')
    def n(k,**a):
        q=N.new('ShaderNode'+k)
        for i,v in a.items():
            if i.startswith('_'): setattr(q,i[1:],v)
            else: q.inputs[i.replace('_',' ')].default_value=v
        return q
    def math(op,x,y=None,c=False):
        q=N.new('ShaderNodeMath'); q.operation=op; q.use_clamp=c
        for i,z in enumerate((x,y)):
            if z is None: continue
            if isinstance(z,(int,float)): q.inputs[i].default_value=z
            else: L.new(z,q.inputs[i])
        return q.outputs[0]
    def rng(x,a,b2,c=0.,d=1.):
        q=N.new('ShaderNodeMapRange'); q.interpolation_type='SMOOTHSTEP'; L.new(x,q.inputs[0]); q.inputs[1].default_value=a;q.inputs[2].default_value=b2;q.inputs[3].default_value=c;q.inputs[4].default_value=d; return q.outputs[0]
    def mix(f,a,b2):
        q=N.new('ShaderNodeMix'); q.data_type='RGBA'; 
        L.new(f,q.inputs[0]) if not isinstance(f,float) else None
        for i,z in((6,a),(7,b2)):
            if isinstance(z,tuple): q.inputs[i].default_value=(*z,1)
            else: L.new(z,q.inputs[i])
        return q.outputs[2]
    if REST: ra=N.new('ShaderNodeAttribute'); ra.attribute_name='rest'; co=ra.outputs['Vector'] # wear is glued to the robot's rest shape, so it never slides when a limb moves
    else: co=n('TexCoord').outputs['Object']
    oi=N.new('ShaderNodeObjectInfo').outputs['Random']
    ad=N.new('ShaderNodeVectorMath'); ad.operation='ADD'; L.new(co,ad.inputs[0]); cb=N.new('ShaderNodeCombineXYZ'); L.new(math('MULTIPLY',oi,40.),cb.inputs[0]); L.new(cb.outputs[0],ad.inputs[1]); co=ad.outputs[0]
    def noise(sc,det=4,ro=.6,vec=None,dis=0): q=n('TexNoise',Scale=sc,Detail=det,Roughness=ro,Distortion=dis); L.new(vec or co,q.inputs['Vector']); return q.outputs[0]
    def mp(sc,rot): q=N.new('ShaderNodeMapping'); q.inputs['Scale'].default_value=sc; q.inputs['Rotation'].default_value=rot; L.new(co,q.inputs['Vector']); return q.outputs[0]
    big=noise(1.6,5); mid=noise(7,6,.65); fine=noise(60,3)
    # scratches: thin iso-lines of long stretched noise, three directions
    sc=None
    for s_,r_,w_ in (((1.2,9,9),(.4,.5,.9),.0045),((9,1.0,7),(.7,.2,.3),.004),((6,8,.8),(.5,.9,.1),.0045)):
        q=math('ABSOLUTE',math('SUBTRACT',noise(1.7,2,.5,mp(s_,r_)),.5)); l=rng(q,0.,w_,1.,0.); sc=l if sc is None else math('MAXIMUM',sc,l)
    sc=math('MULTIPLY',math('MULTIPLY',sc,rng(mid,.42,.62)),scr)
    # bright worn edges from the rounded-normal difference
    bv=N.new('ShaderNodeBevel'); bv.samples=4; bv.inputs[0].default_value=.028; ge=N.new('ShaderNodeNewGeometry'); d=N.new('ShaderNodeVectorMath'); d.operation='DOT_PRODUCT'; L.new(bv.outputs[0],d.inputs[0]); L.new(ge.outputs['Normal'],d.inputs[1])
    ed=math('SUBTRACT',1.,d.outputs['Value']); ed=rng(math('MULTIPLY',ed,math('ADD',math('MULTIPLY',mid,1.7),-.2)),.012,.07); ed=math('MULTIPLY',ed,wear,True)
    ao=N.new('ShaderNodeAmbientOcclusion'); ao.samples=4; ao.inputs['Distance'].default_value=.22; occ=math('SUBTRACT',1.,ao.outputs['AO'])
    ru=rng(math('ADD',math('MULTIPLY',occ,.45),math('ADD',math('MULTIPLY',big,.55),math('MULTIPLY',mid,.45))),.80-.28*rust,.98-.28*rust); ru=math('MULTIPLY',ru,min(1.,rust*1.6))
    base=mix(rng(math('ADD',math('MULTIPLY',big,.6),math('MULTIPLY',mid,.4)),.36,.64),dark,light)
    wearm=math('MAXIMUM',ed,math('MULTIPLY',sc,.8)); col=mix(wearm,base,edge)
    rc=mix(rng(noise(22,5,.7),.35,.65),tuple(c*.35 for c in rustcol),rustcol); ruf=math('MULTIPLY',ru,math('SUBTRACT',1.,math('MULTIPLY',ed,.8)),True); col=mix(ruf,col,rc)
    grime=math('MULTIPLY',rng(occ,.35,.95),.75); col=mix(grime,col,(.012,.010,.009))
    L.new(col,b.inputs['Base Color'])
    ro=rng(math('ADD',math('MULTIPLY',mid,.6),math('MULTIPLY',fine,.4)),.35,.65,*rough); ro=math('ADD',ro,math('MULTIPLY',ruf,.42)); ro=math('ADD',ro,math('MULTIPLY',grime,.2),True); L.new(ro,b.inputs['Roughness'])
    L.new(math('MULTIPLY',math('SUBTRACT',1.,math('MULTIPLY',ruf,.85)),metallic),b.inputs['Metallic'])
    hgt=math('ADD',math('MULTIPLY',big,.05),math('ADD',math('MULTIPLY',mid,.006),math('ADD',math('MULTIPLY',fine,.0008),math('ADD',math('MULTIPLY',sc,-.0022),math('MULTIPLY',math('MULTIPLY',ruf,fine),.006)))))
    bp=N.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.55*bump; bp.inputs['Distance'].default_value=1.; L.new(hgt,bp.inputs['Height']); L.new(bp.outputs[0],b.inputs['Normal'])
    return M
def glow(name,col,st):
    M=bpy.data.materials.new(name); M.use_nodes=True; b=M.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.02,.004,.004,1); b.inputs['Emission Color'].default_value=(*col,1); b.inputs['Emission Strength'].default_value=st; b.inputs['Roughness'].default_value=.2; return M
def rubber(name):
    M=bpy.data.materials.new(name); M.use_nodes=True; b=M.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.018,.018,.02,1); b.inputs['Roughness'].default_value=.42; return M
def fire(name):
    M=bpy.data.materials.new(name); M.use_nodes=True; t=M.node_tree; b=t.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.02,.008,.004,1); n=t.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value=3.2; n.inputs['Detail'].default_value=5; n.inputs['Distortion'].default_value=1.2; c=t.nodes.new('ShaderNodeTexCoord'); t.links.new(c.outputs['Object'],n.inputs['Vector']); r=t.nodes.new('ShaderNodeValToRGB'); e=r.color_ramp.elements; e[0].position=.34; e[0].color=(.02,.001,0,1); e[1].position=.70; e[1].color=(1,.34,.05,1); q=e.new(.50); q.color=(.75,.06,.0,1); t.links.new(n.outputs[0],r.inputs[0]); t.links.new(r.outputs[0],b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value=2.6; return M
def hot(name):
    'red-hot horn: dark crust at the root, brighter towards the tip (head space height)'
    M=metal(name,(.05,.035,.03),(.16,.09,.07),(.3,.5),.2,.5,.6); t=M.node_tree; b=t.nodes['Principled BSDF']; c=t.nodes.new('ShaderNodeTexCoord'); s=t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(c.outputs['Object'],s.inputs[0]); n=t.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value=5; n.inputs['Detail'].default_value=6; n.inputs['Roughness'].default_value=.7; t.links.new(c.outputs['Object'],n.inputs['Vector'])
    a=t.nodes.new('ShaderNodeMath'); a.operation='MULTIPLY_ADD'; t.links.new(n.outputs[0],a.inputs[0]); a.inputs[1].default_value=.9; t.links.new(s.outputs[2],a.inputs[2]); g=t.nodes.new('ShaderNodeMapRange'); g.inputs[1].default_value=.98; g.inputs[2].default_value=2.05; t.links.new(a.outputs[0],g.inputs[0]); r=t.nodes.new('ShaderNodeValToRGB'); e=r.color_ramp.elements; e[0].position=0; e[0].color=(0,0,0,1); e[1].position=1; e[1].color=(1,.20,.01,1); q=e.new(.35); q.color=(.35,.006,.0,1); q=e.new(.7); q.color=(.9,.03,.0,1); t.links.new(g.outputs[0],r.inputs[0]); t.links.new(r.outputs[0],b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value=1.5; return M
def wolf_mats():
    return [metal('nf_armour',(.018,.019,.021),(.062,.062,.064),(.30,.52),.30,.75,1.,1.3,edge=(.34,.32,.30)),metal('nf_mech',(.022,.022,.023),(.08,.077,.073),(.34,.58),.5,.7,.4,edge=(.30,.28,.26)),
        metal('nf_steel',(.32,.31,.30),(.55,.53,.50),(.18,.4),.35,.8,1.),glow('nf_eye',(1,.0,.0),3.2),rubber('nf_cable'),
        metal('nf_accent',(.14,.07,.03),(.32,.19,.09),(.3,.55),.7,1.,1.),glow('nf_core',(1,.006,.0),1.3),metal('nf_feather',(.03,.03,.034),(.10,.095,.09),(.3,.5),.55,.22,.5)]
def rhino_mats():
    return [metal('ih_armour',(.075,.08,.085),(.20,.205,.205),(.26,.48),.5,1.,1.1),metal('ih_mech',(.05,.05,.052),(.17,.165,.16),(.3,.55),.7,.9,.4),
        metal('ih_steel',(.30,.29,.27),(.52,.50,.47),(.2,.42),.4,.8,1.),glow('ih_eye',(1,.16,.0),1.1),rubber('ih_cable'),
        metal('ih_accent',(.13,.06,.025),(.30,.15,.06),(.35,.6),.95,1.,1.),fire('ih_core'),metal('ih_feather',(.05,.05,.05),(.13,.12,.11),(.3,.5),.55,.22,.5),hot('ih_horn')]

def trellis(d):
    """generated iron: its own colour and relief, cooled to black iron, plus fine scratches, soot in the recesses and fire where the 'vis' attribute says so"""
    M=metal('plate',(.017,.019,.022),(.066,.071,.078),(.34,.56),.22,.85,1.3,.9,edge=(.26,.26,.255)); t=M.node_tree; N,L=t.nodes,t.links; b=N['Principled BSDF']; uv=N.new('ShaderNodeUVMap'); uv.uv_map='pic'
    def img(p,cs): i=N.new('ShaderNodeTexImage'); i.image=bpy.data.images.load(d+p); i.image.colorspace_settings.name=cs; L.new(uv.outputs[0],i.inputs[0]); return i
    a=img('alb.png','sRGB'); s=N.new('ShaderNodeSeparateColor'); s.mode='HSV'; L.new(a.outputs[0],s.inputs[0])
    def mth(op,x,y,c=True):
        q=N.new('ShaderNodeMath'); q.operation=op; q.use_clamp=c
        for i,z in enumerate((x,y)):
            if isinstance(z,(int,float)): q.inputs[i].default_value=z
            else: L.new(z,q.inputs[i])
        return q.outputs[0]
    def mix(f,x,y):
        q=N.new('ShaderNodeMix'); q.data_type='RGBA'; L.new(f,q.inputs[0])
        for i,z in((6,x),(7,y)):
            if isinstance(z,tuple): q.inputs[i].default_value=(*z,1)
            else: L.new(z,q.inputs[i])
        return q.outputs[2]
    ivory=mth('MULTIPLY',mth('SUBTRACT',s.outputs[2],.42),6.); rgb=N.new('ShaderNodeSeparateColor'); L.new(a.outputs[0],rgb.inputs[0]); ivory=mth('MULTIPLY',ivory,mth('MULTIPLY',mth('SUBTRACT',rgb.outputs[1],mth('MULTIPLY',rgb.outputs[2],1.12)),14.))
    col=b.inputs['Base Color'].links[0].from_socket; g=N.new('ShaderNodeHueSaturation'); g.inputs['Saturation'].default_value=.25; g.inputs['Value'].default_value=2.2; L.new(a.outputs[0],g.inputs['Color']); mu=N.new('ShaderNodeMix'); mu.data_type='RGBA'; mu.blend_type='OVERLAY'; mu.inputs[0].default_value=.55; L.new(col,mu.inputs[6]); L.new(g.outputs[0],mu.inputs[7]); L.new(mix(ivory,mu.outputs[2],a.outputs[0]),b.inputs['Base Color'])
    me=b.inputs['Metallic']; L.new(mth('SUBTRACT',1.,ivory),me)
    nm=N.new('ShaderNodeNormalMap'); nm.uv_map='pic'; L.new(img('nrm.png','Non-Color').outputs[0],nm.inputs['Color']); x=b.inputs['Normal'].links; bp=x[0].from_node if x else None
    if bp is not None and 'Normal' in bp.inputs:
        while bp.inputs['Normal'].links: bp=bp.inputs['Normal'].links[0].from_node
        L.new(nm.outputs[0],bp.inputs['Normal'])
    at=N.new('ShaderNodeAttribute'); at.attribute_name='vis'; e=mth('POWER',at.outputs['Fac'],2.); r=N.new('ShaderNodeValToRGB'); q=r.color_ramp.elements; q[0].color=(.25,0,0,1); q[1].color=(1,.020,.006,1); L.new(e,r.inputs[0]); ra=N.new('ShaderNodeAttribute'); ra.attribute_name='rest'; no=N.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value=5.; no.inputs['Detail'].default_value=6.; no.inputs['Roughness'].default_value=.65; L.new(ra.outputs['Vector'],no.inputs['Vector']); coal=mth('MULTIPLY',mth('SUBTRACT',no.outputs[0],.40),4.5); ti=N.new('ShaderNodeAttribute'); ti.attribute_name='tint'; L.new(mix(ti.outputs['Fac'],r.outputs[0],mix(mth('POWER',coal,1.5),(.95,.075,.004),(1,.34,.03))),b.inputs['Emission Color']); fire_=mth('MULTIPLY',e,mth('ADD',mth('MULTIPLY',coal,3.4,False),.12,False),False); red_=mth('MULTIPLY',e,7.,False); st=N.new('ShaderNodeMix'); L.new(ti.outputs['Fac'],st.inputs[0]); L.new(red_,st.inputs[2]); L.new(fire_,st.inputs[3]); L.new(st.outputs[0],b.inputs['Emission Strength']); return M
