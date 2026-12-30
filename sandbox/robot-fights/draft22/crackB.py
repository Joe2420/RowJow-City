"""cracks that stay in the standing wall, and powder that settles on the floor. both come from the simulation"""
import numpy as np,cv2,os
from ram import WY
Z_=np.load(os.environ.get('PB','/root/hd/pB2.npz'),allow_pickle=True); PO=Z_['pose']; RI=Z_['RI']; PIE=Z_['pie']; X0,X1,Z0,Z1=-3.1,2.75,.3,4.05; S=300; g=np.random.default_rng(3)
off=np.linalg.norm(PO[:,:,:3]-PO[0,:,:3],axis=2); gone=off[-1]>.05; TR=np.where(off.max(0)>.05,(off>.05).argmax(0),999)
hc=np.array([p['loc'][[0,2]] for p,q in zip(PIE,gone) if q]); SEG=[]
def rough(p,q,n):
    t=np.linspace(0,1,n+1)[:,None]; d=q-p; L=np.linalg.norm(d)+1e-6; u=np.array([-d[1],d[0]])/L; w=np.cumsum(g.normal(0,1,n+1)); w-=np.linspace(w[0],w[-1],n+1); return p+d*t+u*(w*L*.035)[:,None]
near=np.array([p['loc'][[0,2]] for p in PIE]); hd=np.array([np.linalg.norm(hc-q,axis=1).min() for q in near])
for r in RI:
    a,b=int(r[0]),int(r[1]); 
    if gone[a] or gone[b]: continue
    if PIE[a]['ya']>1e-6 or PIE[b]['ya']>1e-6: continue
    p,q=np.array(r[2:4])+[0,Z0],np.array(r[4:6])+[0,Z0]; d=np.linalg.norm(PO[:,a,:3]-PO[:,b,:3],axis=1); op=np.abs(d-d[0]).max(); D=(hd[a]+hd[b])/2
    if D>1.5: continue
    s=min(1.,op/.002)*.7+max(0,1-D/1.1)*.75
    if g.random()>s*1.1: continue
    k=np.argsort(np.linalg.norm(hc-(p+q)/2,axis=1))[0]; t=max(31,TR[gone][k]-3)+np.linalg.norm(hc[k]-(p+q)/2)*3; SEG.append((t,rough(p,q,max(3,int(np.linalg.norm(p-q)/.03))),np.clip(.0022+.004*s*max(.2,1-D/1.3),.0015,.006),min(1,.45+.5*s),g.uniform(.7,1.3,40)))
print('cracks',len(SEG))
def cracks(P,f):
    """brightness factor on the wall picture"""
    m=np.zeros((int((Z1-Z0)*S*2),int((X1-X0)*S*2)),np.float32)
    for t,p,w,o,jw in SEG:
        if f<t: continue
        for i in range(len(p)-1): cv2.line(m,tuple(int(v) for v in (p[i]-[X0,Z0])*S*2*16),tuple(int(v) for v in (p[i+1]-[X0,Z0])*S*2*16),float(o),max(1,int(round(w*S*2*jw[i%40]))),cv2.LINE_AA,4)
    m=cv2.resize(m,None,fx=.5,fy=.5,interpolation=cv2.INTER_AREA); hal=np.roll(m,(-1,1),(0,1)); on=(np.abs(P[...,1]-WY)<.03); r=cv2.remap(m-.0*hal,((P[...,0]-X0)*S).astype(np.float32),((P[...,2]-Z0)*S).astype(np.float32),1,borderMode=cv2.BORDER_CONSTANT); return 1-.8*np.clip(r,0,1)*on
def powder(P,f):
    """share of the floor covered by fine grey powder"""
    f=min(f,len(PO)-1); low=(PO[f,:,2]<.75)&(off[f]>.3); h=np.zeros((400,600),np.float32); v=PO[f,low]; ms=np.array([PIE[i]['m'] for i in np.flatnonzero(low)])
    for q,mm in zip(v,ms):
        i,j=int((q[1]-8)*30),int((q[0]+10)*30)
        if 0<=i<400 and 0<=j<600: h[i,j]+=mm**.6
    h=cv2.GaussianBlur(h,(0,0),8)*200+cv2.GaussianBlur(h,(0,0),22)*600; n=cv2.resize(np.random.default_rng(9).normal(0,1,(100,150)).astype(np.float32),(600,400),interpolation=cv2.INTER_CUBIC); h=1-np.exp(-h*.02*np.clip(1+.45*n,.2,2)); return cv2.remap(h,((P[...,0]+10)*30).astype(np.float32),((P[...,1]-8)*30).astype(np.float32),1,borderMode=cv2.BORDER_CONSTANT)

def standing(P,f):
    """1 where the wall has not moved"""
    m=np.zeros((int((Z1-Z0)*S),int((X1-X0)*S)),np.uint8); f=min(f,len(PO)-1); mv=(off[f]>.006)|(off[min(f+1,len(PO)-1)]>.006)
    for want,v in((False,1),(True,0)):
        for p,q in zip(PIE,mv):
            if p['ya']<1e-6 and q==want: cv2.fillPoly(m,[np.round((p['poly']-[X0,0])*S).astype(np.int32)],v)
    m=cv2.erode(m,np.ones((7,7))); return cv2.remap(m.astype(np.float32),((P[...,0]-X0)*S).astype(np.float32),((P[...,2]-Z0)*S).astype(np.float32),1,borderMode=cv2.BORDER_CONSTANT)*(np.abs(P[...,1]-WY)<.03)
