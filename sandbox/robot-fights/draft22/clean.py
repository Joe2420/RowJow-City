"""second layer of the photo: what stands behind columns, trusses and the bus, filled from the neighbouring real pixels"""
import sys; sys.path.insert(0,'/root/hd')
import pv,cv2,numpy as np
E=pv.load('old_bus_depot'); H,W=E.shape[:2]; d=np.load('/root/hd/pano.npz'); m=(cv2.resize(d['i'],(W,H),interpolation=0)==2).astype(np.uint8)
m=cv2.dilate(m,np.ones((9,13),np.uint8)); C=E.copy(); y0,y1=int(H*.18),int(H*.62)
for y in range(y0,y1):
    r=m[y]
    if not r.any(): continue
    s=np.flatnonzero(np.diff(np.r_[r[-1],r])==1); e=np.flatnonzero(np.diff(np.r_[r,r[0]])==255)  # ends (uint8 wrap)
    for a in s:
        b=a
        while r[b%W]: b+=1
        n=b-a
        if n>W//2: break
        k=np.arange(a,b); L=(2*a-1-k)%W; R=(2*b-k)%W; t=((k-a+.5)/n)[:,None]
        okL=1-r[L][:,None].astype(np.float32); okR=1-r[R][:,None].astype(np.float32); w=np.clip((t-.5)*4+.5,0,1); wl=(1-w)*okL+1e-4; wr=w*okR+1e-4
        fl=np.where(okL>0,E[y,L],E[y,(a-2)%W]); fr=np.where(okR>0,E[y,R],E[y,(b+1)%W]); C[y,k%W]=(fl*wl+fr*wr)/(wl+wr)
# soften row noise in the filled part only
B=cv2.GaussianBlur(C,(1,5),0); M=cv2.GaussianBlur(m.astype(np.float32),(5,5),0)[...,None]; C=C*(1-M)+B*M
np.save('/root/hd/clean.npy',C.astype(np.float16)); cv2.imwrite('/root/hd/clean.jpg',cv2.resize(pv.tm(C,1.8)[y0:y1],(2400,int((y1-y0)*2400/W)),interpolation=3))
