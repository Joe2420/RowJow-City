"""steel.py : robot surfaces that came out in the colour of the wall or smoke are turned back into dark steel"""
import cv2,numpy as np
from warp import rough,low
def steel(o,f,dbg=False):
    I=np.load(f'/root/fn/id/{f:04d}.npy'); r=rough(f); out=o.copy(); K=np.zeros(I.shape,np.float32)
    for j in (1,2):
        g=I==j
        if g.sum()<300: continue
        a=low(o.mean(2,keepdims=True).repeat(3,2),g,5)[...,0]; b=low(r.mean(2,keepdims=True).repeat(3,2),g,5)[...,0]; warm=(o[...,2]>o[...,0]*1.25+8)|(r[...,2]>r[...,0]*1.5+30)
        q=(a+6)/(b+6); md=np.median(q[g&~warm]); k=np.clip((q/md-1.7)/.9,0,1)*np.clip((a-38)/25,0,1)*g*(~warm); k=cv2.GaussianBlur(k,(0,0),2.5)*g; t=r.mean(2,keepdims=True)*min(md,1.6)*np.array([1.06,1.,.95],np.float32)+3
        d=o.mean(2,keepdims=True)-a[...,None]; t=np.clip(t+d*.45,0,255); out=out*(1-k[...,None])+t*k[...,None]; K=np.maximum(K,k)
    return (out,K) if dbg else out
if __name__=='__main__':
    c=lambda a,x,y:cv2.resize(a[y:y+290,x:x+500],(800,464)); R=[]
    for f,x,y,s in ((161,60,180,'o'),(164,60,180,'o'),(120,250,130,'o'),(158,300,100,'o')):
        o=cv2.imread(f'/root/fn/o/{f:04d}.png').astype(np.float32); p,K=steel(o,f,True); R.append(np.hstack([c(o,x,y),c(p,x,y),c((K*255)[...,None].repeat(3,2),x,y)]))
    cv2.imwrite('/root/fn/w.jpg',np.vstack(R))
