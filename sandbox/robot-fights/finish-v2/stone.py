"""stone.py f.. : loose concrete gets chipped edges, pits and grain that stick to each stone (noise at the stone's own 3D points) -> /root/fn/o/"""
import sys,os,cv2,numpy as np
from warp import moving,F
MIDS=((44,50,47),(50,94,71),(94,113,106),(113,154,134),(154,190,168),(190,240,218))
rg=np.random.default_rng(11); N=[rg.random((64,64,64)).astype(np.float32) for _ in range(2)]
def noise(P,s,k=0):
    q=P/s; i=np.floor(q).astype(np.int32); f=(q-i).astype(np.float32); f=f*f*(3-2*f); i&=63; j=(i+1)&63; T=N[k]; r=0
    for a in (0,1):
        for b in (0,1):
            for c in (0,1): r=r+T[(j if a else i)[...,0],(j if b else i)[...,1],(j if c else i)[...,2]]*((f[...,0] if a else 1-f[...,0])*(f[...,1] if b else 1-f[...,1])*(f[...,2] if c else 1-f[...,2]))
    return r
def K2(f,K):
    import glob; k=[int(p.split('/k')[-1].split('_')[0]) for p in glob.glob(f'{F}k*_{f:04d}.npz')]; k=[a for a in k if a not in (f,K)]; return min(k,key=lambda a:abs(a-f)) if k else None
def stone(o,f,K):
    d=np.load(f'{F}k{K}_{f:04d}.npz'); q=d['c']; z=d['z']; I=np.load(f'/root/fn/id/{f:04d}.npy') if os.path.exists(f'/root/fn/id/{f:04d}.npy') else np.zeros(z.shape); P=q/.005-100
    mv=np.load(f'/root/fn/mov/{f:04d}.npy').astype(np.float32)/100; g=(mv>.05)&(I==0)&(q.min(2)>.05); g=cv2.morphologyEx(g.astype(np.uint8),cv2.MORPH_OPEN,np.ones((2,2)))>0
    px=z/ (1024*.9)        # about one picture point in metres
    n1=noise(P,.16); n2=noise(P,.055,1); n3=noise(P,.022); fade=lambda s:np.clip(s/(px*2.2)-.6,0,1)
    h=(n1-.5)*fade(.16)+(n2-.5)*.6*fade(.055)+(n3-.5)*.35*fade(.022)
    gx=cv2.Sobel(h.astype(np.float32),5,1,0,ksize=3)/8; gy=cv2.Sobel(h.astype(np.float32),5,0,1,ksize=3)/8; e=cv2.erode(g.astype(np.uint8),np.ones((3,3)))>0
    sh=np.clip((-gy*1.0-gx*.5)*1.9,-.27,.27)*e; pit=np.clip((n2-.70)*5,0,1)*fade(.055)*.45
    t=(1+(h*.38+sh))*(1-pit); w=cv2.GaussianBlur(g.astype(np.float32),(0,0),.6)*g; out=o*(1+(t-1)*w*mv)[...,None]
    # chipped edges: near the outline, where the stone's own noise is high, show what lies behind
    zz=np.where(g,z,z+0.); far=zz.copy(); src=o.copy(); ff=z.copy()
    for dy,dx in ((0,4),(0,-4),(4,0),(-4,0),(3,3),(3,-3),(-3,3),(-3,-3),(0,7),(0,-7),(7,0),(-7,0)):
        s=np.roll(np.roll(z,dy,0),dx,1); c=np.roll(np.roll(out,dy,0),dx,1); b=s>ff*1.04+.25; ff=np.where(b,s,ff); src=np.where(b[...,None],c,src)
    edge=(ff>z*1.04+.25)&g; dist=cv2.distanceTransform((~((ff>z*1.04+.25)&g)).astype(np.uint8)*0+g.astype(np.uint8),cv2.DIST_L2,3)
    size=np.clip(.05/px,1.2,5.5); bite=edge&(mv>.6)&(dist<size*np.clip((noise(P,.11,1)*.65+n1*.35-.47)*6,0,1.3)); b2=cv2.dilate(bite.astype(np.uint8),np.ones((3,3)))>0; rim=b2&~g; bg=(~(cv2.dilate(g.astype(np.uint8),np.ones((5,5)))>0)&(I==0)).astype(np.float32); nb=cv2.GaussianBlur(bg,(0,0),2.5); fb=cv2.GaussianBlur(o*bg[...,None],(0,0),2.5)/np.maximum(nb,1e-4)[...,None]; rim&=nb>.05; src=np.where(rim[...,None],fb,src); a=cv2.GaussianBlur((bite|rim).astype(np.float32),(0,0),.7)[...,None]
    return out*(1-a)+src*a
if __name__=='__main__':
    for f in map(int,sys.argv[1:]):
        K=[k for a,b,k in MIDS if a<=f<b][0]; p=f'/root/fn/o2/{f:04d}.png'; o=cv2.imread(f'/root/fn/o/{f:04d}.png').astype(np.float32); cv2.imwrite(p,stone(o,f,K).clip(0,255).astype(np.uint8)); print(f,flush=True)
