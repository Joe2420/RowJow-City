import sys; sys.path.insert(0,'/root/hd')
import pv,cv2,numpy as np
E=pv.load('old_bus_depot').astype(np.float32); C=np.load('/root/hd/clean.npy').astype(np.float32); HH,WW=E.shape[:2]
d=np.load('/root/hd/pano.npz'); D=np.linalg.norm(d['P']-[0,0,1.6],axis=-1).astype(np.float32); occ=(d['i']==2)
Dn=np.where(occ,D,1e4).astype(np.float32); Dn=cv2.erode(Dn,np.ones((3,5),np.uint8))   # nearest occluder, a little wider
def color(P,idx,see=None):
    v=P-np.array([0,0,1.6],np.float32); r=np.linalg.norm(v,axis=-1); u=(np.arctan2(v[...,0],v[...,1])/(2*np.pi)+.5)%1; w=.5-np.arcsin(np.clip(v[...,2]/np.maximum(r,1e-6),-1,1))/np.pi
    mx,my=(u*WW-.5).astype(np.float32),(w*HH-.5).astype(np.float32); a=cv2.remap(E,mx,my,cv2.INTER_CUBIC,borderMode=cv2.BORDER_WRAP); b=cv2.remap(C,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_WRAP)
    dn=cv2.remap(Dn,(u*Dn.shape[1]-.5).astype(np.float32),(w*Dn.shape[0]-.5).astype(np.float32),0,borderMode=cv2.BORDER_WRAP); hid=(r>dn*1.06+.25)
    if see is not None: hid&=~see
    return np.maximum(np.where(hid[...,None],b,a),0)
def film(c,ev,f,grain=.018,bloom=.10,vig=.22,seed=0,sat=.88,tint=(1.02,1,.985)):
    """camera: exposure, lens bloom, vignette, soft shoulder, grain"""
    c=np.minimum(c*ev,14.); h,w=c.shape[:2]; g=sum(k*cv2.GaussianBlur(c,(0,0),s*w/1280) for s,k in((3,.5),(14,.3),(55,.2))); c=c*(1-bloom)+g*bloom
    y,x=np.mgrid[0:h,0:w]; q=((x/w-.5)**2+((y/h-.5)*h/w)**2)*4; c=c*(1-vig*q)[...,None]; l=c@np.array([.114,.587,.299],np.float32); c=l[...,None]+(c-l[...,None])*sat; c=np.maximum(c*np.array(tint,np.float32),0)
    c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); c=np.clip(c,0,1)**(1/2.2); rg=np.random.default_rng(seed*7+f); n=rg.normal(0,1,(h,w,1)).astype(np.float32)*.8+rg.normal(0,1,(h,w,3)).astype(np.float32)*.35; n=cv2.GaussianBlur(n,(0,0),.7)*1.7
    return np.clip((c+n*grain*(.35+.9*c*(1-c)*2))*255,0,255).astype(np.uint8)
