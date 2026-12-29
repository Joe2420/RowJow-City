"""open4.py f.. (44-49): the last six frames of the locked opening shot. Its picture stays; only the stones that really move, the hole, the rhino behind it and the dust are laid in, matched to the colour of its light"""
import sys; FS=list(map(int,sys.argv[1:])); sys.argv=['x']; sys.path[:0]=['/root/f2/t2','/root/f2/t3']
import cv2,numpy as np,os
FS_=FS
from comp4 import *
FS=FS_
S=np.load('/root/f2/t3/scene.npz'); PA=np.load('/root/f2/t3/pA.npz',allow_pickle=True); QA=np.load('/root/f2/t3/qA.npz',allow_pickle=True); live=[i for i,q in enumerate(PA['pie']) if q.get('live')]
def K(f): F=S['lens'][f]/36*w; return S['M'][f],F
def proj(P,f): M,F=K(f); q=(np.asarray(P)-M[:3,3])@M[:3,:3]; return np.stack([w/2+F*q[...,0]/-q[...,2],h/2-F*q[...,1]/-q[...,2]],-1).astype(np.float32)
def plate(f):   # wall of frame 43 seen from the camera of frame f; floor and water from the finished frame f
    W4=np.array([(-29.65,y,z) for y in(-8,5) for z in(0,7)],float); H=cv2.getPerspectiveTransform(proj(W4,43),proj(W4,f)); a=cv2.resize(cv2.imread('/root/pud/o/0043.png'),(w,h),interpolation=cv2.INTER_AREA).astype(np.float32); wl=cv2.warpPerspective(a,H,(w,h),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE); o=cv2.imread(f'/root/fn/o2/{f:04d}.png').astype(np.float32)
    m=np.zeros((h,w),np.float32); q=proj(np.array([(-29.6,-4.4,.05),(-29.6,-4.4,6.4),(-29.6,4.6,6.4),(-29.6,4.6,.05)]),f); cv2.fillPoly(m,[q.astype(np.int32)],1); m=B(m,9)[...,None]
    g=(B(o,40)+3)/(B(wl,40)+3); g=1+(g-1)*0; return inv(((wl*g)*m+o*(1-m))[...,::-1]/255).astype(np.float32)
def moved(f,ix):
    P=PA['pose'][f-int(PA['f0'])]; P0=PA['pose'][0]; ok=np.zeros(5000,bool); k=0
    dsp=[float(np.linalg.norm(P[i,:3]-P0[i,:3])) for i in live]; n=0
    # the render numbers its moving objects in the order they were made: cells and their bars, then chips
    return dsp
if __name__=='__main__':
    V0=None
    for f in FS:
        d=np.load(f'{R_}/{f:04d}.npz'); c=d['c'].astype(np.float32); z=d['z'].astype(np.float32); M,F=K(f); X,Y=np.meshgrid(np.arange(w)+.5-w/2,h/2-np.arange(h)-.5); P=np.stack([X/F*z,Y/F*z,-z],-1)@M[:3,:3].T+M[:3,3]
        pl=plate(f); fl=d['fl'].astype(np.float32); ix=d['i']
        off=np.abs(P[...,0]-(-29.65)); wallreg=(P[...,2]>.12)&(P[...,2]<6.25)&(np.abs(P[...,1])<5.)
        cr=d['r']/255.; mv=np.zeros((h,w),np.float32); mv[wallreg&((off>.10))]=1; mv=np.maximum(mv,cr); mv=np.maximum(mv,((ix>0)&(P[...,0]>-29.5)&(np.abs(P[...,1])<5.2)&(P[...,0]<-22)).astype(np.float32)); mv=cv2.morphologyEx(mv,cv2.MORPH_OPEN,np.ones((2,2))); 
        st=((mv<.1)&(off<.06)&(P[...,2]>.3)&(P[...,2]<6)&(np.abs(P[...,1])<7)).astype(np.float32); st=cv2.erode(st,np.ones((5,5))); a=(B(pl*st[...,None],35)+1e-3)/(B(c*st[...,None],35)+1e-3); a=np.clip(a,.1,4); gain=a
        x=c*gain; lx=x.mean(2,keepdims=True); hue=B(pl*st[...,None],35); hue=hue/(hue.mean(2,keepdims=True)+1e-4); x=lx*(.65*hue+.35*x/(lx+1e-4)); rb=(d['r']>128)[...,None]; x=np.where(rb,c*np.maximum(gain,.8),x)
        e=B(mv,.8)[...,None]; sh=np.clip(B(c*st[...,None],2.)*0+1,0,1)
        # soft contact shade the stones throw on the wall
        shd=1-.45*np.clip(np.roll(B(mv,7),(9,0),(0,1))-mv,0,1)[...,None]; y=pl*shd*(1-e)+x*e
        # mirror image in the puddle
        base=proj(np.array([[-29.6,0,0.]]),f)[0,1]; yy2=2*base-yy; wob=np.sin(yy*.55+f*1.7)*1.6+np.sin(yy*.21-f)*1.8; rf=cv2.remap(x,xx+wob.astype(np.float32),yy2.astype(np.float32),1); ra=cv2.remap(B(mv,1.),xx+wob.astype(np.float32),yy2.astype(np.float32),1); wm=np.zeros((h,w),np.float32); cv2.fillPoly(wm,[np.array([(225,398),(330,386),(630,386),(662,410),(625,465),(690,520),(560,545),(330,545),(225,470)],np.int32)+[0,int(base-352*576/562)]],1); wm=B(wm,5)*(yy>base+20); k=(ra*wm*.75)[...,None]; y=y*(1-k)+rf*.42*k
        C,T=smoke(f,z); C0,T0=smoke(43,z); g2=B(gain,20); y=y*np.clip(T/np.maximum(T0,1e-3),0,1)+np.maximum(C-C0*np.clip(T/T0,0,1),0)*g2*1.1
        s=SPARK(f,z) if any(0<f-q[0]<=q[3] for q in SP) else 0; fl2=fl*(e>.3); y=blur(y+s,fl2,z,.3)
        t=tone(y); o=cv2.resize(t.astype(np.float32),(W,H),interpolation=cv2.INTER_LANCZOS4)*255+np.random.default_rng(f).normal(0,2.0,(H,W,1)); cv2.imwrite(f'{OUT}/{f:04d}.png',o.clip(0,255).astype(np.uint8)[...,::-1]); print(f,flush=True)
