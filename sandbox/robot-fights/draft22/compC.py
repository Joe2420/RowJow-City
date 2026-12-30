import sys,os,numpy as np,cv2,bpy
SRC,OUT=sys.argv[1],sys.argv[2]; FS=list(map(int,sys.argv[3:])); os.makedirs(OUT,exist_ok=True); sys.argv=['x','/tmp/x','640','1']
from pos import *; import warp,floorfx; from shotC import cam
W=int(os.environ.get('W','1280')); EV=float(os.environ.get('EV','2.6'))
sc,co=setup(W*2,W*9//8); sc.render.threads_mode='FIXED'; sc.render.threads=3
def clean(r):
    # render grain in the shadow: keep its shape, calm its colour and its faint blotches
    l=r.mean(2); b=cv2.GaussianBlur(l,(0,0),14*W/1280); k=np.clip((np.abs(l-b)/.10-.35)/.65,0,1); k=cv2.GaussianBlur(cv2.dilate(k,np.ones((9,9))),(0,0),4)
    l2=cv2.GaussianBlur(l,(0,0),2)*(1-k)*0+b*(1-k)+l*k; q=cv2.GaussianBlur(r,(0,0),40*W/1280); q=q/np.maximum(q.mean(2,keepdims=True),1e-4); return l2[...,None]*(1+(q-1)*.6)
for f in FS:
    cam(co,f); p=f'/tmp/cc{os.getpid()}.exr'; sc.render.filepath=p; bpy.ops.render.render(write_still=True); d=rd(p); os.remove(p); P=np.stack([d['Position.'+c] for c in 'XYZ'],-1); bg=warp.color(P,None)
    D=np.load(f'{SRC}/{f:04d}.npz'); sz=(W*2,W*9//8); up=lambda a:cv2.resize(a.astype(np.float32),sz,interpolation=cv2.INTER_LINEAR)
    E0=np.load('/root/hd/E.npy'); e=cv2.remap(cv2.GaussianBlur(E0,(0,0),2),((P[...,0]+24)*10-.5).astype(np.float32),((14-P[...,1])*10-.5).astype(np.float32),1,borderMode=cv2.BORDER_REPLICATE)
    sh=D['sh'].astype(np.float32); m0=(sh.sum(2)>0).astype(np.float32); m0=cv2.erode(m0,np.ones((5,5))); m0=cv2.GaussianBlur(cv2.erode(m0,np.ones((25,25)),borderValue=1),(0,0),8,borderType=cv2.BORDER_REPLICATE); m=up(m0)[...,None]; r=np.clip((up(sh)+1e-4)/(e+1e-4),0,1.5); r=clean(r); ct=(r.mean(2)<.4).astype(np.float32)*(m[...,0]>.5); ao=np.clip(cv2.GaussianBlur(ct,(0,0),sigmaX=26*W/1280,sigmaY=9*W/1280)*1.5,0,1)*.6+np.clip(cv2.GaussianBlur(ct,(0,0),5*W/1280)*1.3,0,1)*.35; r=np.where(r<1,r**2.6,1+(r-1)*.6)*(1-np.clip(ao,0,.8))[...,None]; r=(1+(r-1)*m)[...,::-1]; fl=(P[...,2]<.03)[...,None]; bg=np.where(fl,bg*r*floorfx.prints(P,f)[...,None],bg); bg=cv2.resize(np.minimum(bg,40),(W,W*9//16),interpolation=cv2.INTER_AREA)
    R=cv2.resize(D['rob'].astype(np.float32),(W,W*9//16))[...,::-1]; a=cv2.resize(D['al'].astype(np.float32),(W,W*9//16))[...,None]; z=cv2.resize(np.minimum(D['z'],1e3),(W,W*9//16),interpolation=0)
    co.rotation_mode='XYZ'; bpy.context.view_layer.update(); da,dc=floorfx.dust(f,np.array(co.matrix_world),co.data.angle,W,np.where(a[...,0]>.5,z,1e3)); amb=cv2.GaussianBlur(np.minimum(bg,1.),(0,0),W/40)*1.25+.004
    c=(bg*(1-a)+R)*(1-da)+amb*da; np.save(f'{OUT}/{f:04d}.npy',c.astype(np.float16)); cv2.imwrite(f'{OUT}/{f:04d}.png',warp.film(c,EV,f,bloom=.06))
    if os.environ.get('DBG'): cv2.imwrite('/root/hd/r.jpg',cv2.resize(np.clip(np.hstack([r.mean(2)*fl[...,0]*150,m[...,0]*200]),0,255).astype(np.uint8),(1600,450))); print('dbg',r.mean(2)[1040,1300:1700:50],e.mean(2)[1040,1300:1700:50],up(sh).mean(2)[1040,1300:1700:50])
