"""proj.py MODE args : textured rhino render (tex OUT f..) or key-position pass (pos OUT KEY f..)"""
import sys,os
mode=sys.argv[1];OUTP=sys.argv[2];rest=sys.argv[3:]
sys.argv=['render.py',OUTP,os.environ.get('WD','1024'),os.environ.get('SPP','48'),'1','0']
S=open('render.py').read().split('for f in FR:\n    fn = ')[0]
S=S.replace("return B, me","B.me=me; ra=me.attributes.new('rest','FLOAT_VECTOR','POINT'); ra.data.foreach_set('vector',np.asarray(getattr(B,'raw',B.v),np.float32).ravel()); (me.attributes.new('tint','FLOAT','POINT').data.foreach_set('value',B.tint) if getattr(B,'tint',None) is not None else None); (me.uv_layers['pic'].data.foreach_set('uv',B.uvl.astype(np.float32).ravel()) if getattr(B,'uvl',None) is not None else None); (me.attributes['vis'].data.foreach_set('value',B.glow) if hasattr(B,'glow') else None); return B, me")
S=S.replace("robot('rhino', robomat('RH', (.17,.17,.175), .5, .35, (1,.30,.05)))","robot('rhino', mats6.trellis(os.path.dirname(D[:-1])+'/v6/rhino/'), Body6('rhino'))").replace("RB, rme =","""
def forge():
    M=mat('RHt',(.05,.05,.052),.5,.85); t=M.node_tree; N,L=t.nodes,t.links; b=N['Principled BSDF']; uv=N.new('ShaderNodeUVMap'); uv.uv_map='pic'
    def img(p,cs): i=N.new('ShaderNodeTexImage'); i.image=bpy.data.images.load(D+p); i.image.colorspace_settings.name=cs; i.extension='EXTEND'; L.new(uv.outputs[0],i.inputs[0]); return i
    a=img('RH_alb.png','sRGB'); x=img('RH_aux.png','Non-Color'); e=img('RH_col.png','sRGB'); sp=N.new('ShaderNodeSeparateColor'); L.new(x.outputs[0],sp.inputs[0]); fire,h,tooth=sp.outputs
    vi=N.new('ShaderNodeAttribute'); vi.attribute_name='vis'; rs=N.new('ShaderNodeAttribute'); rs.attribute_name='rest'; no=N.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value=3; no.inputs['Detail'].default_value=9; L.new(rs.outputs['Vector'],no.inputs['Vector'])
    def mth(op,p,q):
        m=N.new('ShaderNodeMath'); m.operation=op
        for i,z in enumerate((p,q)):
            if isinstance(z,(int,float)): m.inputs[i].default_value=z
            else: L.new(z,m.inputs[i])
        return m.outputs[0]
    cr=N.new('ShaderNodeValToRGB'); E_=cr.color_ramp.elements; E_[0].position=.35; E_[0].color=(.02,.02,.021,1); E_[1].position=.7; E_[1].color=(.10,.098,.095,1); L.new(no.outputs[0],cr.inputs[0])
    mx=N.new('ShaderNodeMix'); mx.data_type='RGBA'; L.new(vi.outputs['Fac'],mx.inputs[0]); L.new(cr.outputs[0],mx.inputs[6]); L.new(a.outputs[0],mx.inputs[7]); L.new(mx.outputs[2],b.inputs['Base Color'])
    L.new(mth('MULTIPLY',mth('SUBTRACT',1.,tooth),.85),b.inputs['Metallic']); L.new(mth('SUBTRACT',.72,mth('MULTIPLY',h,.34)),b.inputs['Roughness'])
    hh=mth('ADD',mth('MULTIPLY',h,vi.outputs['Fac']),mth('MULTIPLY',no.outputs[0],.35)); bp=N.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.8; bp.inputs['Distance'].default_value=.04; L.new(hh,bp.inputs['Height']); L.new(bp.outputs[0],b.inputs['Normal'])
    L.new(e.outputs[0],b.inputs['Emission Color']); L.new(mth('MULTIPLY',mth('MULTIPLY',fire,vi.outputs['Fac']),7.),b.inputs['Emission Strength']); return M
RB, rme =""",1)
S=S.replace("robot('wolf', robomat('WH', (.065,.066,.072), .55, .42, (1,.02,.01)))","robot('wolf', wolfmat(), Body6('wolf'))").replace('def robot(kind, m):\n    B = Body(kind)','import mats6; mats6.REST=True\nfrom bake import Body6\ndef wolfmat(): return mats6.trellis(os.path.dirname(D[:-1])+"/v6/")\ndef robot(kind, m, B=None):\n    B = B or Body(kind)')
exec(S)
sc.render.threads=int(os.environ.get('TH','4'))
def shot(p):
    sc.render.filepath=f'/tmp/r{os.getpid()}.exr'; bpy.ops.render.render(write_still=True); E={k:c for q in OpenEXR.File(sc.render.filepath,separate_channels=True).parts for k,c in q.channels.items()}; g=lambda q:[E[k].pixels for k in E if k.endswith(q)][0]
    np.savez(p,c=np.stack([g('Combined.'+q) for q in 'RGB'],-1).astype(np.float32 if mode=='pos' else np.float16),z=np.minimum(g('Depth.Z'),500).astype(np.float32)); print(p,flush=True)
if mode=='tex':
    for f in map(int,rest):
        if not os.path.exists(f'{OUTP}/{f:04d}.npz'): put(f); shot(f'{OUTP}/{f:04d}.npz')
elif mode=='mov':
    for o in coll.objects: o.color=(0,0,0,1)
    M=bpy.data.materials.new('mv'); M.use_nodes=True; t=M.node_tree; t.nodes.clear(); a=t.nodes.new('ShaderNodeObjectInfo'); e=t.nodes.new('ShaderNodeEmission'); o_=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(a.outputs['Color'],e.inputs[0]); t.links.new(e.outputs[0],o_.inputs[0])
    bpy.context.view_layer.material_override=M; cy.samples=1; cy.use_denoising=False; cy.max_bounces=0; cy.pixel_filter_type='BOX'; cy.filter_width=.01; w.node_tree.nodes['Background'].inputs[1].default_value=0
    for q in coll.objects:
        if q.type=='LIGHT': q.hide_render=True
    ok=[bool(len(o.data.materials) and o.data.materials[0]==concp) for o in PC]
    for f in map(int,rest):
        put(f); d=np.linalg.norm(pose[f][:,:3]-pose[0][:,:3],axis=1)
        for k,o in enumerate(PC): v=min(1,d[k]/.4) if ok[k] else 0; o.color=(v,v,v,1)
        shot(f'/tmp/mv{os.getpid()}.npz'); np.save(f'{OUTP}/{f:04d}.npy',np.round(np.load(f'/tmp/mv{os.getpid()}.npz')['c'][...,0]*100).clip(0,100).astype(np.uint8))
elif mode in ('rob','stn'):
    for o in coll.objects:
        if o.type=='MESH' and 'rb' not in o.data.attributes: o.data.attributes.new('rb','FLOAT','POINT').data.foreach_set('value',np.full(len(o.data.vertices),(1. if (len(o.data.materials) and o.data.materials[0]==concp and o.name.split('.')[0]=='p') else 0.) if mode=='stn' else (1. if o.data is rme else (2. if o.data is wme else 0.)),np.float32))
    M=bpy.data.materials.new('kp'); M.use_nodes=True; t=M.node_tree; t.nodes.clear(); a=t.nodes.new('ShaderNodeAttribute'); a.attribute_name='rb'; e=t.nodes.new('ShaderNodeEmission'); o_=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(a.outputs['Fac'],e.inputs[0]); t.links.new(e.outputs[0],o_.inputs[0])
    bpy.context.view_layer.material_override=M; cy.samples=1; cy.use_denoising=False; cy.max_bounces=0; cy.pixel_filter_type='BOX'; cy.filter_width=.01; w.node_tree.nodes['Background'].inputs[1].default_value=0
    for q in coll.objects:
        if q.type=='LIGHT': q.hide_render=True
    for f in [q for q in map(int,rest) if not os.path.exists(f'{OUTP}/{int(q):04d}.npy')]: put(f); shot(f'/tmp/rob{os.getpid()}.npz'); np.save(f'{OUTP}/{f:04d}.npy',np.round(np.load(f'/tmp/rob{os.getpid()}.npz')['c'][...,0]).astype(np.uint8))
else:
    K_=int(rest[0]); FS=list(map(int,rest[1:])); put(K_); bpy.context.view_layer.update()
    for o in coll.objects:
        if o.type!='MESH' or o.name.startswith('ch'): continue
        me=o.data; n=len(me.vertices); v=np.zeros(n*3,np.float32); me.vertices.foreach_get('co',v); M=np.array(o.matrix_world); q=v.reshape(-1,3)@M[:3,:3].T+M[:3,3]
        q=np.zeros_like(q) if o.hide_render else (q+100)*.005
        if 'kp' in me.attributes: me.attributes.remove(me.attributes['kp'])
        me.attributes.new('kp','FLOAT_VECTOR','POINT').data.foreach_set('vector',q.astype(np.float32).ravel())
    M=bpy.data.materials.new('kp'); M.use_nodes=True; t=M.node_tree; t.nodes.clear(); a=t.nodes.new('ShaderNodeAttribute'); a.attribute_name='kp'; e=t.nodes.new('ShaderNodeEmission'); o_=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(a.outputs['Vector'],e.inputs[0]); t.links.new(e.outputs[0],o_.inputs[0])
    bpy.context.view_layer.material_override=M; cy.samples=1; cy.use_denoising=False; cy.max_bounces=0; cy.pixel_filter_type='BOX'; cy.filter_width=.01; sc.render.image_settings.color_depth='32'; w.node_tree.nodes['Background'].inputs[1].default_value=0
    for q in coll.objects:
        if q.type=='LIGHT': q.hide_render=True
    c=cam(K_); np.savez(f'{OUTP}/cam{K_}.npz',M=look(c),lens=c['lens'])
    for f in FS:
        if not os.path.exists(f'{OUTP}/k{K_}_{f:04d}.npz'): put(f); shot(f'{OUTP}/k{K_}_{f:04d}.npz')
