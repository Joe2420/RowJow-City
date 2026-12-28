"""hand repairs in the dodge keys: far hind leg back to dark steel, wolf's head less icy"""
import cv2,numpy as np,shutil,os
from warp import rough
fe=lambda m,s:cv2.GaussianBlur(m.astype(np.float32),(0,0),s)[...,None]
def cool(k,f,ids=(1,2)):
    I=np.load(f'/root/fn/id/{f:04d}.npy'); g=np.isin(I,ids); warm=k[...,2]>k[...,0]*1.15+6; L=k.mean(2,keepdims=True); n=k*.4+L*np.array([1.1,1.,.93],np.float32)*.6; n=n*np.where(L>60,(60+(L-60)*.55)/np.maximum(L,1),1); w=fe(g&~warm,.8)*g[...,None]; return k*(1-w)+n*w
def leg(k,f,boxes,gain=1.25):
    I=np.load(f'/root/fn/id/{f:04d}.npy'); m=np.zeros(I.shape,bool)
    for j,x0,y0,x1,y1 in boxes: m[y0:y1,x0:x1]|=(I==j)[y0:y1,x0:x1]
    m&=~(k[...,2]>k[...,0]*1.3+12); r=rough(f); t=r*gain+4; L=t.mean(2,keepdims=True); t=t*np.where(L>70,(70+(L-70)*.35)/L,1); w=fe(m,1.2)*(I>0)[...,None]; return k*(1-w)+t*w
if __name__=='__main__':
    for f in (154,161):
        b=f'/root/fn/key{f}_b.png'
        if not os.path.exists(b): shutil.copy(f'/root/fn/key{f}.png',b)
    k=cv2.imread('/root/fn/key161_b.png').astype(np.float32); k=cool(k,161); k=leg(k,161,[(1,138,368,215,420)]); cv2.imwrite('/root/fn/key161.png',k.clip(0,255).astype(np.uint8))
    a=cv2.imread('/root/fn/key154_b.png').astype(np.float32); a=cool(a,154); a=leg(a,154,[(2,570,270,645,412)],1.3); cv2.imwrite('/root/fn/key154.png',a.clip(0,255).astype(np.uint8))
    c=lambda a,x,y:cv2.resize(a[y:y+290,x:x+500].clip(0,255).astype(np.uint8),(1000,580),interpolation=cv2.INTER_CUBIC); R=lambda f:255*(rough(f)/255)**.6
    cv2.imwrite('/root/fn/w.jpg',np.vstack([np.hstack([c(k,60,180),c(k,524,100)]),np.hstack([c(a,0,180),c(a,524,180)]),np.hstack([c(R(154),0,180),c(R(154),524,180)])]))
