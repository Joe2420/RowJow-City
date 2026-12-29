"""fin3.py f.. : dust, sparks, motion blur and grain over the finished frames -> /root/fn/f2/%04d.png (1280x720)"""
import sys; FS=list(map(int,sys.argv[1:])); sys.argv=['x','a','b','0']
import cv2,numpy as np,os,dust
from warp import rough,moving
from plan import near
from tone import tone
W,H=1280,720; h,w=576,1024; os.makedirs('/root/fn/f2',exist_ok=True); CUT=(50,94,113,154,190,240)
inv=lambda v:(lambda y:(-(.59*y-.03)-np.sqrt(np.maximum((.59*y-.03)**2-4*(2.43*y-2.51)*.14*y,0)))/(2*(2.43*y-2.51)))(np.clip(v,0,.985)**2.2)
PU,SP=dust.PU,dust.SPK; yy,xx=np.mgrid[0:h,0:w].astype(np.float32); dis=cv2.DISOpticalFlow_create(1)
def zz(f):
    import glob; g=sorted(glob.glob(f'/root/fn/pos/k*_{f:04d}.npz')); return np.load(g[0])['z'].astype(np.float32)
G=lambda f:cv2.cvtColor(np.clip(rough(f),0,255).astype(np.uint8),cv2.COLOR_BGR2GRAY)
for f in FS:
    o=cv2.imread(f'/root/fn/o2/{f:04d}.png')[...,::-1].astype(np.float32)/255
    if f>=50:
        I=np.load(f'/root/fn/id/{f:04d}.npy'); import glob; k=sorted([int(p.split('/k')[-1].split('_')[0]) for p in glob.glob(f'/root/fn/pos/k*_{f:04d}.npz')],key=lambda q:abs(q-f)); k=[q for q in k if q!=f]; q=moving(k[0],f)&(I==0) if k and not 190<=f<197 else np.zeros((h,w),bool); q=cv2.GaussianBlur(cv2.erode(q.astype(np.uint8),np.ones((2,2))).astype(np.float32),(0,0),1)[...,None]*.7; g=o.mean(2,keepdims=True)*np.array([.96,1.,1.04],np.float32); o=o*(1-q)+g*q
    z=zz(f); lin=inv(o).astype(np.float32)
    def C(p,s): dust.PU=p; dust.SPK=s; dust.SPKL=np.zeros((h,w,3),np.float32); return dust.comp(f,lin.copy(),z)
    b=C([],[]); T=lambda q:tone(np.maximum(q,0)).astype(np.float32); d=cv2.GaussianBlur(T(C(PU,[]))-T(b),(0,0),1.2); g=d.mean(2,keepdims=True); d=np.where(g>0,g*np.array([.72,.95,1.12],np.float32),g*.45)*.8
    if f>=50: rb=cv2.GaussianBlur((I>0).astype(np.float32),(0,0),2)[...,None]; d=d*(1-.65*rb)
    live=any(0<f-q[0]<=q[3] for q in SP); s=np.maximum(C([],SP)-b,0) if live else 0
    im=((tone(np.maximum(lin+s,0))+d)*255).clip(0,255).astype(np.uint8)[...,::-1].copy()
    j=f+1 if f+1 not in CUT else f-1; fl=dis.calc(G(f),G(j),None)*(1 if j>f else -1); fl=np.clip(cv2.GaussianBlur(fl,(0,0),3),-70,70); a=0
    for t in np.linspace(-.15,.15,9): a=a+cv2.remap(im,xx+fl[...,0]*np.float32(t),yy+fl[...,1]*np.float32(t),1,borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    a=cv2.resize(a/9,(W,H),interpolation=cv2.INTER_LANCZOS4); a+=np.random.default_rng(f).normal(0,2.6,(H,W,1)); cv2.imwrite(f'/root/fn/f2/{f:04d}.png',a.clip(0,255).astype(np.uint8)); print(f,flush=True)
