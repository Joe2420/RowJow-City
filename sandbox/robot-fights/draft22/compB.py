import sys,os,numpy as np,cv2,bpy,math
SRC,OUT=sys.argv[1],sys.argv[2]; FS=list(map(int,sys.argv[3:])); os.makedirs(OUT,exist_ok=True)
from pos import *; import warp
CAM=dict(p=(.9,1.0,1.55),yaw=-2.5,pit=1.9,fov=36.); W=int(os.environ.get('W','1280')); Hh=W*9//16; EV=float(os.environ.get('EV','1.1'))
Z_=np.load(os.environ.get('PB','/root/hd/pB2.npz'),allow_pickle=True); PO=Z_['pose']
sc,co=setup(W*2,Hh*2); co.data.type='PERSP'; co.location=CAM['p']; co.rotation_mode='XYZ'; co.rotation_euler=(math.radians(90+CAM['pit']),0,-math.radians(CAM['yaw'])); co.data.angle=math.radians(CAM['fov']); sc.render.filepath='/tmp/cb.exr'; bpy.ops.render.render(write_still=True); d=rd('/tmp/cb.exr'); P=np.stack([d['Position.'+c] for c in 'XYZ'],-1); BG=cv2.resize(np.minimum(warp.color(P,None),40),(W,Hh),interpolation=cv2.INTER_AREA); PZ=cv2.resize(P[...,2].astype(np.float32),(W,Hh),interpolation=cv2.INTER_AREA)
rs=lambda a,i=1:cv2.resize(a.astype(np.float32),(W,Hh),interpolation=i); no=np.load(f'{SRC}/0000.npz')['sh'].astype(np.float32); 
def shn(a):
    a=a.astype(np.float32); m=(a.sum(2)>1e-3).astype(np.float32); m=cv2.erode(m,np.ones((3,3))); g=lambda x,s:cv2.GaussianBlur(x,(0,0),s); o=g(a*m[...,None],.8)/np.maximum(g(m,.8),1e-3)[...,None]; w=np.clip(g(m,.8)*2,0,1)[...,None]; far=g(a*m[...,None],4)/np.maximum(g(m,4),1e-3)[...,None]; return rs(o*w+far*(1-w),1)
no=shn(np.load(f'{SRC}/0000.npz')['sh'])
PM=((np.abs(P[...,1]-17.3)<.03)&(P[...,0]>-3.1)&(P[...,0]<2.75)&(P[...,2]>.3)&(P[...,2]<4.05)).astype(np.float32); PM=cv2.resize(PM,(W,Hh),interpolation=cv2.INTER_AREA); print('window',np.percentile(BG[PZ>4.3],(5,50,95)).round(2),'wall',np.median(BG[PM>.9]).round(2))
ED=cv2.dilate((PM>0).astype(np.uint8),np.ones((3,3)))-cv2.erode((PM>.99).astype(np.uint8),np.ones((3,3)))
import dustB,crackB; FL2=((P[...,2]<.03)|(np.abs(P[...,2]-.2)<.03))&(P[...,1]<17.29); ds=lambda a:cv2.resize(a.astype(np.float32),(W,Hh),interpolation=cv2.INTER_AREA)[...,None]
for f in FS:
    D=np.load(f'{SRC}/{f:04d}.npz'); mv=np.linalg.norm(PO[min(f,len(PO)-1),:,:3]-PO[0,:,:3],axis=1); keep=np.zeros(3000,np.float32); keep[1:len(mv)+1]=mv<.006
    a=np.clip(rs(D['al']),0,1)[...,None]; R=rs(D['rob'])[...,::-1]; gap=ds(crackB.standing(P,f))*(cv2.GaussianBlur(cv2.medianBlur((rs(D['py'],0)>17.285).astype(np.uint8),7).astype(np.float32),(0,0),.7))[...,None]; a=a*(1-gap); R=R*(1-gap)
    r=(shn(D['sh'])+1e-3)/(no+1e-3); r=np.where(r<1,r**2.0,1+(r-1)*.9); fl=(((PZ<.03)|(np.abs(PZ-.2)<.03))).astype(np.float32)[...,None]; pw=ds(crackB.powder(P,f)*FL2)*float(os.environ.get('PW','.45')); B_=BG*ds(crackB.cracks(P,f)); B_=B_*(1-pw)+pw*cv2.GaussianBlur(BG,(0,0),W/60)*np.array([1.02,1.06,1.08],np.float32)*1.12; bg=B_*(1+(np.clip(r,0,1.35)[...,::-1]-1)*fl)
    ho=np.clip((R[...,2]/np.maximum(R[...,1],1e-4)-1.7)/1.2,0,1)*np.clip((1.9-R[...,1]/np.maximum(R[...,0],1e-4))/.5,0,1)*np.clip(R[...,2]/.15,0,1); ho=np.maximum(ho,np.clip((R[...,2]/np.maximum(R[...,1],1e-4)-7)/8,0,1)*np.clip(R[...,2]/.12,0,1)); ho=cv2.GaussianBlur(ho,(0,0),1.)[...,None]; hr=R[...,2:3]; R=R*(1-ho)+ho*np.concatenate([hr*.013+R[...,:1],hr*.010+R[...,1:2]*.6,hr*.10],2)
    c=bg*(1-a)+R; zz=cv2.resize(np.minimum(D['z'],1e3),(W,Hh),interpolation=0); da,dl=dustB.dust(f,CAM,W,np.where(a[...,0]>.5,zz,1e3)); amb=cv2.GaussianBlur(np.minimum(c,1.6),(0,0),W/22)*float(os.environ.get('DL','2.0'))*np.array([1.02,1.,.96],np.float32); c=c*(1-da)+amb*dl*da; np.save(f'{OUT}/{f:04d}.npy',c.astype(np.float16)); cv2.imwrite(f'{OUT}/{f:04d}.png',warp.film(c,EV,f,bloom=.06))
