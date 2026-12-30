"""concrete dust: born where a joint opens and where stones hit the ground, carried a little way, slowed by the air, then hanging and thinning"""
import numpy as np,cv2,math,os
from floorfx import SPR
from ram import WY
Z_=np.load(os.environ.get('PB','/root/hd/p6.npz'),allow_pickle=True); PO=Z_['pose']; J=Z_['J']; PIE=Z_['pie']; M_=np.array([p['m'] for p in PIE]); g=np.random.default_rng(21); PF=[]
G=float(os.environ.get('DG','.036'))
for a,b,k_,x,y,z in J:
    if k_: continue
    a,b=int(a),int(b); d=np.linalg.norm(PO[:,a,:3]-PO[:,b,:3],axis=1); k=np.flatnonzero(np.abs(d-d[0])>.012)
    if not len(k) or k[0]>len(PO)-2: continue
    f=int(k[0]); v=(PO[f+1,[a,b],:3]-PO[f,[a,b],:3]).mean(0)*24; p=(PO[f,a,:3]+PO[f,b,:3])/2
    if f>75 and g.random()<.6: continue
    for _ in range(g.integers(1,3)): PF.append((f+g.uniform(0,3),p+g.normal(0,.08,3)*[1,.3,1],v*g.uniform(.25,1.2)*[1.6,1,1]+g.normal(0,1.1,3),g.uniform(.08,.2),g.uniform(.55,1.7),g.uniform(.8,3.4),g.uniform(.45,1.),int(g.integers(8)),g.uniform(0,360)))
vz=np.diff(PO[:,:,2],axis=0)*24
for i in range(PO.shape[1]):
    h=np.flatnonzero((vz[1:,i]-vz[:-1,i]>1.6)&(vz[:-1,i]<-1.5)&(PO[1:-1,i,2]<.75))
    for f in h[:2]:
        E=min(1.6,(.5*M_[i]*vz[f,i]**2/60)**.4)
        for _ in range(1+int(E*2.2)): q=g.uniform(0,2*np.pi); PF.append((f+1+g.uniform(0,1.5),np.array([PO[f+1,i,0],PO[f+1,i,1],.22 if PO[f+1,i,1]>14.6 else .03]),np.array([np.cos(q),np.sin(q),0])*g.uniform(.5,1.8)*E+[0,0,g.uniform(.15,.7)],.07+.07*E,.22+.38*E,g.uniform(.7,2.4),g.uniform(.4,.9)*min(1,E),int(g.integers(8)),g.uniform(0,360)))
print('puffs',len(PF))
def dust(f,CAM,W,Z):
    H=W*9//16; T=np.ones((H,W),np.float32); LA=np.zeros((H,W),np.float32); LW=LA+1e-4; y_,p_=math.radians(CAM['yaw']),math.radians(CAM['pit']); fw=np.array([math.sin(y_)*math.cos(p_),math.cos(y_)*math.cos(p_),math.sin(p_)]); rt=np.array([math.cos(y_),-math.sin(y_),0]); up=np.cross(rt,fw); F=W/2/math.tan(math.radians(CAM['fov']/2)); C=np.array(CAM['p'])
    for t,p,v,r0,r1,life,al,k,ro in PF:
        q=(f-t)/24.
        if q<0 or q>life*1.7: continue
        w=p+v*(1-math.exp(-q*2.6))/2.6; w[2]=max(w[2]-.05*q*q,.05); r=r0+(r1-r0)*(1-math.exp(-q*1.3)); a=al*G*min(1,q*16)*math.exp(-q/life*2.5)
        if w[1]>WY-.05: w[1]=WY-.05
        c=w-C; z=c@fw
        if z<1: continue
        x,y=W/2+c@rt/z*F,H/2-c@up/z*F; n=int(r/z*F*2)+2
        if n<4: continue
        s=cv2.resize(cv2.warpAffine(SPR[k],cv2.getRotationMatrix2D((64,64),ro+q*10,1),(128,128)),(n,n)); x0,y0=int(x-n/2),int(y-n/2); a0,b0=max(0,x0),max(0,y0); a1,b1=min(W,x0+n),min(H,y0+n)
        if a1<=a0 or b1<=b0: continue
        vis=np.clip((Z[b0:b1,a0:a1]-(z-r*.6))/(r*1.2),0,1); o=np.clip(s[b0-y0:b1-y0,a0-x0:a1-x0]*a*vis,0,.9); T[b0:b1,a0:a1]*=1-o; LA[b0:b1,a0:a1]+=o*(1.+.35*min(1,max(0,w[2]-1)/2)); LW[b0:b1,a0:a1]+=o
    b=lambda i,s:cv2.GaussianBlur(i,(0,0),W/s); return (1-b(T,900))[...,None],np.clip(b(LA,400)/b(LW,400),.8,1.5)[...,None]
