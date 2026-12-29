"""env.py : the factory. A cast-concrete frame every 8 m carries a crane runway, a steel roof and two-storey side aisles; metres, z up, same places for the two walls and the columns as before"""
import bpy,sys,os,numpy as np,json
sys.path.insert(0,os.path.expanduser('~/f2')); sys.path.insert(0,os.path.expanduser('~/f2/t3'))
from mathutils import Matrix,Vector
from chore import *
from mat3 import *
XR=Rz(0); YRR=Rz(90); ZR=Ry(-90)
rg=np.random.default_rng(21)
class B3(MB):
    """boxes with real, slightly worn edges (metres)"""
    def bx(s,a,b,c,m,M=None,e=.02):
        e=min(e,a*.45,b*.45,c*.45); v=[];f=[]
        for x,k in ((-a,1),(-a+e,0),(a-e,0),(a,1)):
            B,C=b-(e if k else 0),c-(e if k else 0); ee=e if not k else e*.4
            v+=[(x,-B+ee,-C),(x,B-ee,-C),(x,B,-C+ee),(x,B,C-ee),(x,B-ee,C),(x,-B+ee,C),(x,-B,C-ee),(x,-B,-C+ee)]
        for k in range(3): f+=[(k*8+i,k*8+(i+1)%8,k*8+8+(i+1)%8,k*8+8+i) for i in range(8)]
        f+=[tuple(range(8))[::-1],tuple(24+i for i in range(8))]; return s.add(v,f,m,M)
    def ibeam(s,L,h,w,m,M=None,t=.03): s.bx(L/2,w/2,t,m,M@T(0,0,h/2-t),.006); s.bx(L/2,w/2,t,m,M@T(0,0,-h/2+t),.006); s.bx(L/2,t*.6,h/2-t,m,M,.004); return s
    def bar(s,p,q,r,m,sq=False):
        p,q=np.array(p,float),np.array(q,float); d=q-p; L=np.linalg.norm(d); x=d/L; y=np.cross((0,0,1),x); y=y/np.linalg.norm(y) if np.linalg.norm(y)>1e-3 else np.array((0,1.,0)); M=np.eye(4); M[:3,0]=x; M[:3,1]=y; M[:3,2]=np.cross(x,y); M[:3,3]=(p+q)/2
        if sq: s.bx(L/2,r,r,m,M,.005)
        else: s.cyl(r,L,m,M,n=12)
        return s
def link(o,c): c.objects.link(o); return o
def prop(coll,k,L,M,pick=None,drop=None,rz=0,axis=None,tint=None):
    """a downloaded model, scaled so that its longest side is L metres, standing on z=0 at M. Copies share their mesh."""
    if k not in PR:
        old=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'/root/env/glb/{k}.glb'); new=[o for o in bpy.data.objects if o not in old]; bpy.context.view_layer.update(); PR[k]=[(o.data,np.array(o.matrix_world),o.name) for o in new if o.type=='MESH']
        for o in new: bpy.data.objects.remove(o)
    P=[p for p in PR[k] if (not pick or any(q in p[2] for q in pick)) and not (drop and any(q in p[2] for q in drop))]; R0=np.array(Rz(rz)) if axis is None else np.array(axis)
    A=np.concatenate([np.array([c.co for c in me.vertices])@(R0@m)[:3,:3].T+(R0@m)[:3,3] for me,m,_ in P]); lo,hi=A.min(0),A.max(0); s=L/(hi-lo).max(); C=np.eye(4)*s; C[3,3]=1; C[:3,3]=-s*np.array([(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,lo[2]]); out=[]
    for me,m,n in P: o=bpy.data.objects.new(k,me); o.matrix_world=Matrix((np.array(M)@C@R0@m).tolist()); link(o,coll); out.append(o)
    return out,(hi-lo)*s
PR={}
def floorx(g,P,c,r):
    """fine cracks, tyre and drag marks along the hall, a worn yellow lane line"""
    v=g.n('TexVoronoi',feature='DISTANCE_TO_EDGE'); w=g.n('VectorMath',operation='ADD'); nn=g.n('TexNoise'); nn.inputs['Scale'].default_value=1.1; nn.inputs['Detail'].default_value=6; g.l(P,nn.inputs['Vector']); g.l(P,w.inputs[0]); g.l(nn.outputs[1],w.inputs[1]); g.l(w.outputs[0],v.inputs['Vector']); v.inputs['Scale'].default_value=.42
    k=g.m('MULTIPLY',g.ramp(v.outputs[0],.0,.012,1.,0.),g.ramp(g.noise(P,.35,3),.46,.56)); c=g.mix(k,c,(.012,.012,.012))
    m=g.m('MULTIPLY',g.ramp(g.noise(g.scl(P,(.05,2.6,1.)),1.,6,.6),.55,.68),g.ramp(g.noise(P,.8,6),.4,.62)); c=g.mix(g.m('MULTIPLY',m,.75),c,(.022,.021,.02))
    s=g.n('SeparateXYZ'); g.l(P,s.inputs[0]); ly=g.m('MULTIPLY',g.ramp(g.m('ABSOLUTE',g.m('SUBTRACT',g.m('ABSOLUTE',s.outputs[1]),9.9)),.065,.075,1.,0.),g.ramp(g.noise(P,2.6,8,.7),.44,.54)); c=g.mix(g.m('MULTIPLY',ly,.8),c,(.26,.15,.025))
    return c,r
def aggr(attr):
    """broken concrete: pebbles of different colour in the cement, rough at every size"""
    def ex(g,P,c,r):
        p=g.coord(attr); H=None
        for sc,a in ((26.,.9),(60.,.45)):
            v=g.n('TexVoronoi'); g.l(p,v.inputs['Vector']); v.inputs['Scale'].default_value=sc; d=g.ramp(v.outputs['Distance'],.18,.42,1.,0.); s=g.n('SeparateColor'); g.l(v.outputs['Color'],s.inputs[0]); on=g.m('MULTIPLY',d,g.ramp(s.outputs[0],.55,.62)); t=g.mix(s.outputs[1],(.05,.052,.055),(.27,.24,.20)); c=g.mix(g.m('MULTIPLY',on,.75),c,t); H=g.m('MULTIPLY',on,a) if H is None else g.m('ADD',H,g.m('MULTIPLY',on,a))
        n1=g.noise(p,5.,9,.72); H=g.m('ADD',g.m('MULTIPLY',H,.35),g.m('MULTIPLY',n1,3.2)); B=g.n('Bump'); B.inputs['Strength'].default_value=1.; B.inputs['Distance'].default_value=.055; g.l(H,B.inputs['Height']); g.ag=B
        c=g.mix(g.ramp(n1,.36,.52,.55,0.),c,(.03,.029,.027)); return c,g.m('MAXIMUM',r,.85)
    return ex
def mats():
    D={}
    D['conc']=pbr('conc','concrete_wall_008',3.2,second='cracked_concrete_wall',s2=3.,cov=(.50,.58),nz=.28,gain=.62,sat=.8,stain=.8,dust=.8,grime=.8,bump=1.)
    D['conc2']=pbr('conc2','concrete_wall_006',2.8,second='chipped_concrete',s2=2.2,cov=(.52,.57),nz=.3,gain=.55,sat=.75,stain=.9,dust=.8,grime=.9)
    D['brick']=pbr('brick','factory_brick',2.4,second='broken_wall',s2=2.6,cov=(.58,.62),nz=.22,gain=.55,stain=.8,dust=.6,grime=.9)
    D['floor']=pbr('floor','concrete_floor_worn_001',2.6,second='concrete_floor_damaged_01',s2=2.2,cov=(.46,.52),nz=.33,gain=.42,sat=.6,stain=.9,dust=.35,dustc=(.10,.097,.09),grime=0,wet=(.60,.615,.17),oil=.95,rough=(.10,.95),bump=1.6,extra=floorx)
    D['rust']=pbr('rust','rusty_metal_02',1.6,second='rusty_metal_04',s2=1.8,nz=.5,gain=.42,metal=.35,dust=.7,grime=.4,bump=.5,stain=.5)
    D['steel']=pbr('steel','rusty_painted_metal',2.2,second='rusty_metal_05',s2=1.7,cov=(.50,.60),nz=.6,gain=.34,sat=.55,tint=(.85,.95,1.),metal=.25,dust=.75,grime=.4,bump=.5,stain=.6)
    D['yellow']=pbr('yellow','rusty_painted_metal',2.6,second='rust_coarse_01',s2=1.5,cov=(.54,.60),nz=.5,gain=1.,sat=.0,tint=(.70,.36,.035),metal=.1,dust=.7,grime=.4,bump=.4,stain=.7)
    D['green']=pbr('green','green_metal_rust',2.,gain=.5,metal=.2,dust=.7,bump=.4)
    D['sheet']=pbr('sheet','worn_corrugated_iron',2.6,second='rusty_corrugated_iron',s2=2.6,cov=(.47,.58),nz=.2,gain=.38,metal=.3,dust=.4,grime=.5,stain=.6,bump=1.)
    D['shut']=pbr('shut','rusted_shutter',2.4,gain=.45,metal=.2,dust=.4,stain=.6)
    D['grate']=pbr('grate','metal_grate_rusty',1.2,gain=.42,sat=.35,tint=(.9,.95,1.),metal=.45,dust=.45,grime=0)
    D['panel']=panel('panel',None); D['pale']=pbr('pale','painted_concrete',3.,second='chipped_concrete',s2=2.,cov=(.50,.54),nz=.33,gain=.60,sat=.6,stain=.9,dust=.6,grime=.9)
    D['rubber']=pbr('rubber','rough_concrete',1.,gain=.05,dust=.5,stain=0,grime=0,bump=.3)
    D['broken']=pbr('broken','gravel_concrete',1.3,second='granular_concrete',s2=1.1,cov=(.45,.6),nz=1.2,gain=.55,sat=.6,stain=.45,dust=.35,grime=.2,bump=1.,extra=aggr(None))
    g=G('glass'); g.b.inputs['Base Color'].default_value=(.05,.08,.10,1); g.b.inputs['Roughness'].default_value=.25; g.b.inputs['Emission Color'].default_value=(.22,.42,.75,1); n_=g.noise(g.scl(g.coord(),(.9,.9,.9)),1.,3); g.l(g.ramp(n_,.38,.66,.02,.55),g.b.inputs['Emission Strength']); D['glass']=g.M
    g=G('lens'); g.b.inputs['Emission Color'].default_value=(1,.50,.17,1); g.b.inputs['Emission Strength'].default_value=38; D['warm']=g.M
    g=G('lensc'); g.b.inputs['Emission Color'].default_value=(.62,.82,1,1); g.b.inputs['Emission Strength'].default_value=30; D['cold']=g.M
    return D
ORD=['conc','conc2','brick','floor','rust','steel','yellow','green','sheet','shut','grate','pale','rubber','broken','glass','warm','cold']; I={k:i for i,k in enumerate(ORD)}
LAMPS=[]   # (x,y,z,warm?) -> lights are set by the renderer
COLS=[x for x in np.arange(-30,75,8.)]
def shell(b):
    c,c2,br,st,ru=I['conc'],I['conc2'],I['brick'],I['steel'],I['rust']
    r=np.random.default_rng(4)
    for sd in (1,-1):
        for i,x in enumerate(COLS):
            b.bx(.55,.65,5.6,c,T(x,sd*17,5.6),.05); b.bx(.75,.9,.45,c,T(x,sd*17,.45),.05)               # column on its plinth
            b.bx(.5,.65,.55,c,T(x,sd*16.1,10.7),.06); b.bx(.42,.5,3.9,c,T(x,sd*17.2,15.1),.04)              # corbel under the crane rail, upper column
            b.bx(.60,.03,.9,I['yellow'],T(x,sd*16.33,1.9),.01)                                                # impact plate on the column
            for z in (5.75,): b.bx(.32,7.2,.42,c,T(x,sd*24.4,z),.04)                                            # floor beams of the aisle
            b.bx(.45,.45,5.6,c2,T(x,sd*31.2,5.6),.04)
        for i,x in enumerate(COLS[:-1]):
            m=x+4; b.bx(4,.28,.5,c,T(m,sd*17,5.5),.04); b.bx(4,7.4,.13,c2,T(m,sd*24.4,6.25),.03)               # edge beam and gallery slab
            b.ibeam(8,1.1,.42,I['yellow'] if i%3==1 else st,T(m,sd*15.85,11.85)); b.bx(4,.05,.06,ru,T(m,sd*15.85,12.46),.01)  # crane runway + rail
            for q in np.arange(-3,4,2.): b.bx(.02,.18,.5,st,T(m+q,sd*15.85,11.85),.004)
            b.bx(4,.25,.4,c,T(m,sd*17.2,13.0),.04)
            # above the runway: masonry with a long window
            b.bx(4,.16,.9,br,T(m,sd*17.3,14.2),.01); b.bx(4,.16,.5,br,T(m,sd*17.3,18.4),.01); b.bx(3.6,.02,1.4,I['glass'],T(m,sd*17.35,16.5),.002)
            for q in np.linspace(-3.6,3.6,9): b.bx(.03,.05,1.45,st,T(m+q,sd*17.3,16.5),.004)
            for z in (15.6,16.5,17.4): b.bx(3.6,.045,.025,st,T(m,sd*17.3,z),.004)
            # aisle back wall: brick, big windows on both floors
            for z0,h in ((0,5.6),(6.4,5.2)):
                b.bx(4,.2,.55,br,T(m,sd*31.4,z0+.55),.01); b.bx(4,.2,.35,br,T(m,sd*31.4,z0+h-.35),.01); b.bx(.6,.2,h/2,br,T(m-3.4,sd*31.4,z0+h/2),.01); b.bx(.6,.2,h/2,br,T(m+3.4,sd*31.4,z0+h/2),.01)
                if (i+int(z0))%4!=2:
                    b.bx(2.8,.02,h/2-.9,I['glass'],T(m,sd*31.5,z0+h/2+.1),.002)
                    for q in np.linspace(-2.8,2.8,8): b.bx(.025,.05,h/2-.9,st,T(m+q,sd*31.4,z0+h/2+.1),.004)
                    for z in np.linspace(z0+1.1,z0+h-.7,5): b.bx(2.8,.045,.02,st,T(m,sd*31.4,z),.004)
                else: b.bx(2.8,.2,h/2-.9,br,T(m,sd*31.42,z0+h/2+.1),.01)
            b.bx(4,7.3,.1,I['sheet'],T(m,sd*24.4,12.0),.02)
            # some bays are closed on the ground floor
            k=(i+(sd>0))%5
            if k==0: b.bx(3.45,.14,1.6,br,T(m,sd*17.05,1.6),.01); b.bx(3.45,.05,.06,ru,T(m,sd*17,3.25),.01)
            if k==3: 
                b.bx(3.45,.06,2.35,I['shut'],T(m,sd*17.05,2.75),.01); b.bx(3.45,.3,.3,st,T(m,sd*17.05,5.0),.03)
            # walkway bracketed off the gallery, with railing, grating and kick plate
            y=sd*15.9; b.bx(4,.72,.03,I['grate'],T(m,y,6.35),.004); b.ibeam(8,.24,.12,st,T(m,sd*15.2,6.2),t=.012); b.bx(4,.01,.07,st,T(m,sd*15.18,6.45),.003)
            for z in (6.9,7.42): b.bar((x,sd*15.2,z),(x+8,sd*15.2,z),.024,I['yellow'])
            for q in np.linspace(.2,7.8,6): b.bar((x+q,sd*15.2,6.3),(x+q,sd*15.2,7.42),.022,I['yellow'])
            for q in (.6,4,7.4): b.bar((x+q,sd*16.6,5.4),(x+q,sd*15.25,6.12),.035,st,True)
    # roof: trusses on every frame, purlins, sheeting with open light strips
    for i,x in enumerate(COLS):
        for z in (18.9,21.4): b.ibeam(34.4,.26,.3,st,T(x,0,z)@YRR,t=.02)
        for k,y in enumerate(np.linspace(-17,17,13)[:-1]):
            s=34/12; b.bar((x,y,18.9 if k%2 else 21.4),(x,y+s,21.4 if k%2 else 18.9),.06,st,True); b.bar((x,y,18.9),(x,y,21.4),.05,st,True)
    for y in np.arange(-16,17,3.2): b.ibeam(COLS[-1]-COLS[0],.2,.1,st,T((COLS[0]+COLS[-1])/2,y,21.7),t=.01)
    for i,x in enumerate(COLS[:-1]):
        for y in (-13,-6.5,0,6.5,13):
            op=(y in (0,) and i%2==0) or (i,y) in ((2,6.5),(5,-6.5),(8,6.5))
            if not op: b.bx(4,3.25,.03,I['sheet'],T(x+4,y,21.9)@Rx(0),.005)
    for sd in (1,-1): b.bx((COLS[-1]-COLS[0])/2,.03,1.6,I['sheet'],T((COLS[0]+COLS[-1])/2,sd*17.4,20.4),.005)
    # floor: cast bays with joints; crane-hall rails set in the concrete; a covered cable trench
    r=np.random.default_rng(8)
    for i in range(-10,20):
        for j in range(-8,9): b.bx(1.992*1.0,1.992,.3,I['floor'],T(i*4,j*4,-.3-abs(r.normal(0,.006)))@Rx(r.normal(0,.05))@Ry(r.normal(0,.05)),.012)
    for y in (-10.7,-9.26): b.bx(50,.035,.02,ru,T(14,y,.0),.006)
    for x in np.arange(-28,70,1.): b.bx(.485,.32,.02,I['grate'] if r.random()<.75 else st,T(x,11.2,.004+.004*r.random())@Rz(r.normal(0,.4)),.004)
    # far end: big sliding doors in a brick gable
    b.bx(.25,17,6,br,T(74,0,16),.02); b.bx(.2,8,5,I['shut'],T(74.2,0,5),.02)
    for sd in (1,-1): b.bx(.25,5,5,br,T(74,sd*13,5),.02)
def services(b):
    """pipes, ducts, cable trays, hanging cables: each runs from somewhere to somewhere"""
    r=np.random.default_rng(6); st,ru=I['steel'],I['rust']
    for sd,y,z,rad,m in ((1,16.15,8.6,.22,ru),(1,16.2,9.25,.13,I['green']),(-1,16.15,8.7,.26,I['green']),(-1,16.2,9.4,.11,ru),(1,18.6,4.6,.30,ru),(-1,18.6,4.7,.24,ru),(1,19.3,4.65,.12,st),(-1,19.3,4.75,.14,I['green'])):
        x0,x1=COLS[0]+.5,COLS[-1]-.5
        b.bar((x0,sd*y,z),(x1,sd*y,z),rad,m)
        for x in np.arange(x0+2,x1,4.): b.cyl(rad*1.38,.09,m,T(x+r.normal(0,.4),sd*y,z),n=14)
        for x in COLS: b.bar((x,sd*(y+.1),z-rad),(x,sd*(y+1.),z-rad-.02),.04,st,True)
        if y<17:
            for x in r.choice(COLS[1:-1],3,False): q=x+1.2+r.uniform(0,3); b.bar((q,sd*y,z),(q,sd*y,6.4),rad*.55,m); b.cyl(rad*.9,.14,I['yellow'],T(q,sd*y,z-1)@ZR,n=12)
    for sd in (1,-1): # square air duct under the roof, partly fallen
        for i,x in enumerate(np.arange(-29,72,2.5)):
            if r.random()<.12: continue
            b.bx(1.22,.55,.42,I['sheet'],T(x+1.25,sd*11.5,17.9)@Rx(r.normal(0,1.)),.02); b.bx(.03,.6,.47,st,T(x,sd*11.5,17.9),.005); b.bar((x,sd*11.5,18.3),(x,sd*11.5,18.9),.012,st)
    for sd in (1,-1): # cable tray + sagging cables
        b.bx(50,.22,.02,st,T(22,sd*15.2,10.6),.004); b.bx(50,.01,.05,st,T(22,sd*15.42,10.64),.003); b.bx(50,.01,.05,st,T(22,sd*14.98,10.64),.003)
        for x in COLS[1:-2:2]:
            for k in range(3):
                x1=x+r.uniform(3,9); dz=r.uniform(.6,2.6); P=[(x+(x1-x)*q,sd*(15.1-.1*k),10.6-dz*4*q*(1-q)) for q in np.linspace(0,1,9)]
                for p,q in zip(P,P[1:]): b.bar(p,q,.022,I['rubber'])
    for x in COLS[1::3]: # vertical conduits and switch boxes on the columns
        for sd in (1,-1): b.bar((x+.3,sd*16.28,0.3),(x+.3,sd*16.28,10.5),.03,st); b.bx(.28,.12,.4,I['green'],T(x-.1,sd*16.2,3.4),.02)
def crane(b,x,ty,hz,seedy=0):
    y_=I['yellow']; st=I['steel']
    for dx in (-1.1,1.1): b.bx(.32,15.6,.62,y_,T(x+dx,0,13.35),.02); b.bx(.03,15.6,.04,st,T(x+dx,0,14.0),.005)
    for sd in (1,-1):
        b.bx(2.1,.35,.4,y_,T(x,sd*15.85,12.9),.03)
        for dx in (-1.5,1.5): b.cyl(.34,.12,st,T(x+dx,sd*15.85,12.8)@YRR,n=18)
    for y in np.arange(-15,15.1,1.5): b.bar((x+1.75,y,13.8),(x+1.75,y,14.8),.02,y_)
    for z in (14.3,14.8): b.bar((x+1.75,-15,z),(x+1.75,15,z),.02,y_)
    b.bx(.28,15.4,.02,I['grate'],T(x+1.6,0,13.8),.003)
    b.bx(1.25,.95,.3,st,T(x,ty,14.3),.03); b.cyl(.42,1.5,I['rust'],T(x,ty+.1,14.75),n=20); b.bx(.4,.28,.3,I['green'],T(x-.7,ty-.55,14.8),.04)
    for dx in (-.16,-.05,.06,.17): b.bar((x+dx,ty,hz+1.2),(x+dx*1.6,ty,14.4),.014,st)
def plant(b):
    """the production line this hall was built for: furnace pit wall, roller table, coil stacks, crane ladle on its stand, press foundation"""
    c,c2,ru,st,ye,br=[I[k] for k in ('conc','conc2','rust','steel','yellow','brick')]; r=np.random.default_rng(31)
    for sd in (1,-1):
        for x in (COLS[0]-.3,74.): b.bx(.25,7.2,3.,br,T(x,sd*24.4,3.),.02); b.bx(.25,7.2,2.9,br,T(x,sd*24.4,9.2),.02)
    for x in np.arange(-15,27,.75): # roller table along the north side
        if -9.<x<-5: continue
        b.cyl(.16,2.2,st,T(x,12.7,.98)@YRR,n=14)
    for y in (11.55,13.85):
        for a,e in ((-15.4,-9.2),(-4.8,26.6)): b.ibeam(e-a,.42,.2,ye if y<12 else st,T((a+e)/2,y,.95),t=.02)
        for x in np.arange(-14.6,27,2.4):
            if not -9.4<x<-4.6: b.bx(.12,.12,.4,st,T(x,y,.38)); b.bx(.26,.26,.03,st,T(x,y,.03),.006)
    b.bx(3.2,1.0,.1,ru,T(1.6,12.7,1.25),.01); b.bx(2.2,.9,.09,ru,T(18.,12.75,1.24)@Rz(3),.01)
    for x,y,n in ((-22.5,-11.8,2),(-16.4,-12.3,3),(27.0,-12.2,2),(41,12.4,3),(46.5,12.6,2)): # coils of steel strip on cradles
        for k in range(n):
            for q in np.linspace(.42,.92,6): b.loft([(-.75,q,q,0),(-.75+.01,q+.02,q+.02,0),(.75-.01,q+.02,q+.02,0),(.75,q,q,0)],ru,T(x+k*2.05,y,.98)@YRR@Rx(r.uniform(0,90)),n=28,e=1)
            b.bx(.95,.12,.12,c2,T(x+k*2.05,y-.5,.12)); b.bx(.95,.12,.12,c2,T(x+k*2.05,y+.5,.12))
    for x,y in ((-1.5,8.9),(52,9.5)): # casting ladle on a stand
        prof=[(0,1.02),(.12,1.1),(1.0,1.18),(1.9,1.28),(2.0,1.36),(2.15,1.36),(2.15,1.16),(.5,.95)]; n=30; v=[(rr*np.cos(a),rr*np.sin(a),z) for z,rr in prof for a in np.linspace(0,2*np.pi,n,False)]; b.add(v,[(k*n+i,k*n+(i+1)%n,k*n+n+(i+1)%n,k*n+n+i) for k in range(len(prof)-1) for i in range(n)]+[tuple(range((len(prof)-1)*n,len(prof)*n))],ru,T(x,y,1.0))
        for sd in (1,-1): b.cyl(.2,.5,st,T(x,y+sd*1.45,2.35)@YRR); b.bx(.22,.22,1.05,ye,T(x,y+sd*1.55,1.05)); b.bx(.7,.35,.12,st,T(x,y+sd*1.55,.12))
        b.bx(.9,1.0,.14,st,T(x,y,.88),.02)
    for x,y,a in ((-12.4,-12.6,4),(33.5,13.0,0)): # press foundation: big cast frame
        for sd in (1,-1): b.bx(.55,.42,2.5,I['green'],T(x,y,0)@Rz(a)@T(0,sd*1.55,2.9),.06)
        b.bx(.8,2.1,.62,I['green'],T(x,y,5.6)@Rz(a),.08); b.bx(.9,2.2,.4,c,T(x,y,.4)@Rz(a),.05); b.bx(.6,1.0,.45,st,T(x,y,3.4)@Rz(a),.04); b.cyl(.36,1.4,st,T(x,y,4.5)@ZR,n=20); b.cyl(.85,.22,ye,T(x+.95,y,5.7)@Rz(a),n=30)
    for x,y,a in ((-27.2,-11.8,8),(24.4,-11.,-14),(24.6,9.4,20),(38.2,-12.4,0),(40.8,-12.9,9)): b.bx(1.5,.3,.42,c2,T(x,y,.42)@Rz(a),.06); b.bx(1.45,.16,.25,c2,T(x,y,1.0)@Rz(a),.05)
def partition(b):
    """the wall the rhino breaks at x=WALL2 stands in a concrete frame; brick and a roller door beside it"""
    x=WALL2; c=I['conc']; br=I['brick']
    for sd in (1,-1):
        b.bx(.53,.55,6.4,c,T(x,sd*8.1,6.4),.05); b.bx(.23,2.6,1.6,br,T(x,sd*14.0,7.6),.02); b.bx(.3,2.7,.4,c,T(x,sd*14.0,6.1),.03); b.bx(.12,2.6,2.85,I['shut'],T(x-.05,sd*11.4,2.85),.01); b.bx(.3,.3,3.,c,T(x,sd*14.2,3.),.03); b.bx(.25,1.1,3.0,br,T(x,sd*15.5,3.0),.02); b.bx(.25,2.7,2.,br,T(x,sd*11.35,8.),.02); b.bx(.27,4.3,1.7,br,T(x,sd*12.7,11.),.02)
    b.bx(.5,8.6,.55,c,T(x,0,9.08),.05); b.bx(.22,7.55,1.5,br,T(x,0,11.2),.02); b.bx(.35,17,.3,c,T(x,0,12.95),.04)
    for y in np.arange(-6.6,7,3.3): b.bx(.04,1.2,.9,I['glass'],T(x+.22,y,11.2),.002); b.bx(.06,1.25,.03,I['steel'],T(x+.24,y,11.2),.004); [b.bx(.06,.02,.9,I['steel'],T(x+.24,y+q,11.2),.004) for q in (-1.2,-.4,.4,1.2)]
    b.bx(.08,17,2.7,I['sheet'],T(x,0,16.),.01)
    # end wall frame (the first wall is the panel wall of the opening shot)
    b.bx(.55,16.4,.6,c,T(WALL1,0,15.6),.05); b.bx(.12,17,2.6,I['sheet'],T(WALL1,0,18.8),.01)
    for sd in (1,-1): b.bx(.5,.5,8,c,T(WALL1,sd*16.6,8),.05)
def yard(b):
    x=WALL1+.36; b.ibeam(32,.62,.34,I['steel'],T(x+.1,0,6.66)@YRR,t=.04); b.bx(.05,16,4.1,I['sheet'],T(x,0,11.05),.01)   # the wall of the opening: dark beam on top, columns at both ends, cladding above
    for y in (-8.96,5.62): b.bx(.28,.30,3.18,I['conc2'],T(x-.05,y,3.18),.05); b.ibeam(8.2,.22,.2,I['steel'],T(x+.14,y,11)@ZR)
    for y in (-15,-12,-3,0,3,12,15): b.ibeam(8.2,.16,.14,I['steel'],T(x+.12,y,11)@ZR,t=.015)
    for y in np.arange(-15.5,16,1.): b.cyl(.03,.03,I['rust'],T(x+.28,y,6.66)@Rz(0),n=8)
    X=WALL1; c=I['conc2']; st=I['steel']; b.bx(30,40,.05,I['floor'],T(X-31,0,-.06),.01)
    for sd in (1,-1):
        for y in np.arange(4,35,4.): b.bx(.05,.05,1.6,st,T(X-15,sd*y,1.6),.01)
        for z in np.arange(.4,3.1,.35): b.bx(.012,15.5,.012,st,T(X-15,sd*19.5,z),.002)
    b.cyl(3.4,8.5,I['rust'],T(X-27,-7.5,4.25)@ZR,n=40); b.cyl(3.4,8.5,I['steel'],T(X-28,1.5,4.25)@ZR,n=40)
    for z in (1.4,3.6,5.8,8.2): b.cyl(3.47,.10,st,T(X-27,-7.5,z)@ZR,n=40); b.cyl(3.47,.10,I['rust'],T(X-28,1.5,z)@ZR,n=40)
    b.cyl(1.7,34,I['brick'],T(X-44,9,17)@ZR,n=28); b.bx(5,14,6.5,c,T(X-50,-12,6.5),.05); b.bx(4,9,4.,I['sheet'],T(X-38,19,4.),.03)
    for y in np.arange(-24,1,3.4): b.bx(.05,1.1,.8,I['warm' if int(y*10)%3==0 else 'glass'],T(X-44.98,y,8.3),.004)
    for z in (5.4,6.1): b.cyl(.28,40,I['rust'],T(X-20,0,z)@YRR,n=14)
    for y in (-14,-4,7,17): b.ibeam(5.2,.3,.26,st,T(X-20,y,2.6)@ZR)
    for x,y in ((X-11,5.5),(X-12,-10)): b.bar((x,y,0),(x,y,7),.08,st); b.bar((x,y,7),(x+.9,y,7.2),.05,st); b.bx(.25,.12,.06,I['warm'],T(x+.95,y,7.12),.01)
def props(coll):
    P=lambda k,L,x,y,rz=0,z=0,**kw: prop(coll,k,L,T(x,y,z)@Rz(rz),**kw)
    P('5274bba6',5.6,WALL1-9.5,6.,80); P('ff0abe17',2.6,WALL1-7.5,-5.2,15)
    for x,y in ((-14,23.5),(-9.2,23.5),(42,-23.),(10,24.5)): P('771fcf3c',5.1,x,y,rg.uniform(0,360))
    for x,y in ((-20,-22),(18,-23),(22.6,-23.4),(34,23)): P('57be2eaf',4.6,x,y,rg.uniform(0,360))
    for x,y,a in ((2,21.5,20),(-3,-22,200),(26,22,90),(50,21.5,10)): P('e1aa6b17',4.2,x,y,a)
    for x,y,a in ((6,-21,30),(14,20.4,-60),(-25,21,120),(39,20.6,0),(56,-20,45)): P('05cb0187',3.4,x,y,a)
    for x,y,a in ((-6,20.5,0),(30.5+7,-20.6,180),(20,21,0)): P('0998c905',4.4,x,y,a)
    for x,y,a in ((-22,-13.6,200),(12,14.1,160)): P('e79f0768',3.6,x,y,a)
    for x,y,a in ((-2,-14.4,5),(4,-14.2,-12),(8.6,14.3,40),(20,-14,0),(57,13,20)): P('5f3dbff1',4.,x,y,a)
    for x,y,a in ((-18,13.6,12),(24.5,13.4,-8),(52,-13,100)): P('5274bba6',5.6,x,y,a)
    for x,y,a in ((-11,14.6,0),(0.5,14.8,0)): P('74a794f8',6.5,x,y+2.5,a)
    for x,y,a in ((-27,-14.8,-20),(16,14.9,10),(36,14.5,100),(27,-14.8,170)): P('ff0abe17',2.6,x,y,a)
    for x,y,a in ((-16,-23,0),(28,24,30),(48,-22.5,0)): P('b4b59318',4.4,x,y,a)
    P('43c6b3bc',2.3,-7,4.5,20,9.0); P('43c6b3bc',2.3,48,-6,60,8.5)
    for x,y in ((-27.6,-14.),(-27.5,12.2),(25.5,-9.4),(26.4,10.3)): P('3f161258',3.4,x,y,rg.uniform(0,360))
def litter(b):
    """what an abandoned hall collects: dust banks and chips along the edges, not in the middle"""
    r=np.random.default_rng(12)
    for _ in range(1500):
        s=abs(r.normal(0,.05))+.012; sd=r.choice([-1,1]); y=sd*(16.4-abs(r.exponential(1.9))); x=r.uniform(-29,72)
        if abs(y)<3: continue
        a=s*r.uniform(.6,1.4); c_=s*r.uniform(.4,.9); v=np.array([(i*s,j*a,k*c_) for i in(-1,1) for j in(-1,1) for k in(-1,1)])*r.uniform(.6,1.2,(8,3)); b.add(v,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],I['broken'],T(x,y,c_*.7)@Rz(r.uniform(0,360))@Rx(r.uniform(-30,30)))
    for _ in range(5200):
        s=abs(r.normal(0,.011))+.004; x=r.uniform(-29,60); y=r.normal(0,7.); v=np.array([(i*s,j*s*.8,k*s*.6) for i in(-1,1) for j in(-1,1) for k in(-1,1)])*r.uniform(.5,1.2,(8,3)); b.add(v,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],I['broken'],T(x,y,s*.4)@Rz(r.uniform(0,360)))
    for _ in range(46): x=r.uniform(-28,70); sd=r.choice([-1,1]); y=sd*r.uniform(12.5,15.3); L=r.uniform(.8,3.4); b.bar((x,y,.05),(x+L*np.cos(r.uniform(-.5,.5)),y+L*.3*r.uniform(-1,1),.05+r.uniform(0,.12)),r.uniform(.02,.06),I['rust'] if r.random()<.6 else I['steel'])
def lamps(b):
    """high-bay lamps: some still burn (warm sodium), a few cold work lights; positions are used for the real lights too"""
    for i,(x,y,w) in enumerate(((-22,-8,1),(-6,9,1),(2,-9,0),(10,9,1),(18,-8,1),(36,8,1),(41,-9,1),(55,0,1))): b.cyl(.34,.5,I['steel'],T(x,y,16.6)@ZR,n=18); b.bar((x,y,16.8),(x,y,18.9),.02,I['steel']); b.cyl(.30,.03,I['warm' if w else 'cold'],T(x,y,16.33)@ZR,n=18); LAMPS.append((x,y,16.2,w,'bay'))
    for sd,x in ((1,-26),(1,-10),(-1,-14),(1,6),(-1,2),(1,22),(-1,18),(1,38),(-1,34),(-1,50)): b.bx(.22,.12,.1,I['steel'],T(x+.2,sd*17.8,4.9),.02); b.bx(.18,.1,.02,I['warm'],T(x+.2,sd*17.8,4.79),.003); LAMPS.append((x+.2,sd*18.1,4.6,1,'wall'))
def build(coll):
    D=mats(); M=[D[k] for k in ORD]
    for n,fn in (('shell',shell),('services',services),('crane',lambda b:(crane(b,-7,4.5,10.1),crane(b,48,-6,9.6))),('plant',plant),('partition',partition),('litter',litter),('yard',yard),('lamps',lamps)): b=B3(); fn(b); b.obj(n,M,coll)
    props(coll); return D
