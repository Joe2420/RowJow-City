"""opening: the hall, the puddle that mirrors it, and what the simulation does behind it"""
import sys,os,numpy as np,cv2,bpy,math
SRC,OUT=sys.argv[1],sys.argv[2]; FS=list(map(int,sys.argv[3:])); os.makedirs(OUT,exist_ok=True); sys.argv=['x','/tmp/x','640','1']
from pos import *; import warp,dustB,crackB,water as WA; from shotO import CAMO
W=int(os.environ.get('W','1280')); Hh=W*9//16; EV=float(os.environ.get('EV','1.1')); sc,co=setup(W*2,Hh*2); co.data.type='PERSP'; co.rotation_mode='XYZ'; sc.render.threads_mode='FIXED'; sc.render.threads=3
rs=lambda a,i=1:cv2.resize(a.astype(np.float32),(W,Hh),interpolation=i); ds=lambda a:cv2.resize(a.astype(np.float32),(W,Hh),interpolation=cv2.INTER_AREA)[...,None]; N0=None
def shn(a):
    a=a.astype(np.float32); m=(a.sum(2)>1e-3).astype(np.float32); m=cv2.erode(m,np.ones((3,3))); g=lambda x,s:cv2.GaussianBlur(x,(0,0),s); o=g(a*m[...,None],.8)/np.maximum(g(m,.8),1e-3)[...,None]; w=np.clip(g(m,.8)*2,0,1)[...,None]; far=g(a*m[...,None],4)/np.maximum(g(m,4),1e-3)[...,None]; return rs(o*w+far*(1-w),1)
for f in FS:
    CAM=CAMO(f); k=max(0,f-WA.OFF); co.location=CAM['p']; co.rotation_euler=(math.radians(90+CAM['pit']),0,-math.radians(CAM['yaw'])); co.data.angle=math.radians(CAM['fov']); fp=f'/tmp/co{os.getpid()}.exr'; sc.render.filepath=fp; bpy.ops.render.render(write_still=True); d=rd(fp); os.remove(fp); P=np.stack([d['Position.'+c] for c in 'XYZ'],-1).astype(np.float32); raw=np.minimum(warp.color(P,None),40)
    D=dict(np.load(f'{SRC}/{f:04d}.npz')); q_=SRC+f'w/{f:04d}.npz'; D.update(np.load(q_) if os.path.exists(q_) else {}); fl=(P[...,2]<.03); up=fl|((np.abs(P[...,2]-.2)<.03)&(P[...,1]<17.29))
    # puddle and its wet shore
    dp=np.where(fl,WA.depth(P[...,0],P[...,1]),-9).astype(np.float32); wet=np.clip((dp+.13+.02*WA.sm(WA.N2,P[...,0],P[...,1]))/.10,0,1)*fl; wm=np.clip(dp/.012,0,1)*fl
    floor=raw*(1-.50*wet)[...,None]; pw=(crackB.powder(P,k)*up*(1-wm))[...,None]*.45; floor=floor*crackB.cracks(P,k)[...,None]; amb0=cv2.GaussianBlur(raw,(0,0),W/30); floor=floor*(1-pw)+pw*amb0*np.array([1.02,1.06,1.08],np.float32)*1.12
    r=(shn(D['sh'])+1e-3)/((N0 if N0 is not None else shn(np.load(f'{SRC}/0000.npz')['sh']))+1e-3); r=np.where(r<1,r**2.,1+(r-1)*.9); r=np.clip(r,0,1.35)[...,::-1] if k>=26 else np.ones_like(r)
    bg=ds3=cv2.resize(floor,(W,Hh),interpolation=cv2.INTER_AREA); u2=ds(up&(P[...,0]>-3.45)|fl&(P[...,1]<14.4)); bg=bg*(1+(r-1)*u2)
    V=P-np.array(CAM['p'],np.float32); si=np.abs(V[...,2])/np.maximum(np.linalg.norm(V,axis=-1),1e-6); F=.02+.98*(1-si)**5; wv=cv2.resize(D['wa'].astype(np.float32),(W*2,Hh*2))[...,::-1]; deep=np.clip(dp/.25,0,1)[...,None]; bed=raw*(.42-.30*deep)*np.array([.86,.95,1.],np.float32); wat=wv*F[...,None]+bed*(1-F)[...,None]; W3=ds(wm); wat=cv2.resize(wat*wm[...,None],(W,Hh),interpolation=cv2.INTER_AREA); bg=bg*(1-W3)+wat
    a=np.clip(rs(D['al']),0,1)[...,None]*(k>=26); R=rs(D['rob'])[...,::-1]*(k>=26); gap=ds(crackB.standing(P,k))*(cv2.GaussianBlur(cv2.medianBlur((rs(D['py'],0)>17.285).astype(np.uint8),7).astype(np.float32),(0,0),.7))[...,None]; a=a*(1-gap); R=R*(1-gap)
    c=bg*(1-a)+R; zz=cv2.resize(np.minimum(D['z'],1e3),(W,Hh),interpolation=0); da,dl=dustB.dust(k,CAM,W,np.where(a[...,0]>.5,zz,1e3)); amb=cv2.GaussianBlur(np.minimum(c,1.6),(0,0),W/22)*2.*np.array([1.02,1.,.96],np.float32); c=c*(1-da)+amb*dl*da
    np.save(f'{OUT}/{f:04d}.npy',c.astype(np.float16)); cv2.imwrite(f'{OUT}/{f:04d}.png',warp.film(c,EV,f,bloom=.06))
