"""frac.py : breaks a concrete slab into uneven cells. Every cell has a simple convex body for the physics and a rough, detailed body for the picture; neighbours share exactly the same rough surface, so the unbroken wall shows no seams"""
import numpy as np
from scipy.spatial import Voronoi
_r=np.random.default_rng(77); _N=_r.random((48,48,48,3)).astype(np.float32)*2-1
def n3(P,s):
    q=np.asarray(P,float)/s; i=np.floor(q).astype(int); f=q-i; f=f*f*(3-2*f); r=0
    for a in (0,1):
        for b in (0,1):
            for c in (0,1): r=r+_N[(i[...,0]+a)%48,(i[...,1]+b)%48,(i[...,2]+c)%48]*((f[...,0] if a else 1-f[...,0])*(f[...,1] if b else 1-f[...,1])*(f[...,2] if c else 1-f[...,2]))[...,None]
    return r
def rough(P): return n3(P,.55)*.075+n3(P,.21)*.05+n3(P,.085)*.024
def clip(p,lo,hi):
    for ax,val,sg in ((0,lo[0],1),(0,hi[0],-1),(1,lo[1],1),(1,hi[1],-1)):
        o=[]
        for i in range(len(p)):
            a,b=p[i],p[(i+1)%len(p)]; da,db=sg*(a[ax]-val),sg*(b[ax]-val)
            if da>=0: o.append(a)
            if da*db<0: o.append(a+(b-a)*da/(da-db))
        p=np.array(o)
        if len(p)<3: return None
    return p
def cells(rg,y0,y1,z1,cen,rad,n0,n1,nf):
    """small cells where the horn lands, large slabs further out"""
    cen=np.array(cen); a=rg.uniform(0,2*np.pi,n0); r=rad*.5*rg.uniform(0,1,n0)**.6; P=[cen+np.c_[r*np.cos(a),r*np.sin(a)]]; a=rg.uniform(0,2*np.pi,n1); r=rad*rg.uniform(.45,1.35,n1); P.append(cen+np.c_[r*np.cos(a),r*np.sin(a)*1.05]); q=np.c_[rg.uniform(y0,y1,nf*3),rg.uniform(0,z1,nf*3)]; q=q[np.linalg.norm(q-cen,axis=1)>rad*1.3][:nf]; P=np.concatenate(P+[q]); P=P[(P[:,0]>y0)&(P[:,0]<y1)&(P[:,1]>0)&(P[:,1]<z1)]
    m=np.r_[P,P*[1,-1],np.c_[P[:,0],2*z1-P[:,1]],np.c_[2*y0-P[:,0],P[:,1]],np.c_[2*y1-P[:,0],P[:,1]]]; vo=Voronoi(m); out=[]; 
    for i in range(len(P)): reg=vo.regions[vo.point_region[i]]; out.append(clip(vo.vertices[reg],(y0,0),(y1,z1)) if -1 not in reg and len(reg)>2 else None)
    nb=[(a,b,np.linalg.norm(np.subtract(*vo.vertices[v]))) for (a,b),v in zip(vo.ridge_points,vo.ridge_vertices) if a<len(P) and b<len(P) and -1 not in v]
    return P,out,nb
def solid(poly,x0,x1,y0,y1,z1,skin=(True,True),step=.10):
    """rough body of one cell: poly in (y,z), slab from x0 to x1. Returns vertices (rest place in the hall), faces, material (0 painted face, 1 broken)"""
    ring=[]
    A=np.dot(poly[:,0],np.roll(poly[:,1],-1))-np.dot(poly[:,1],np.roll(poly[:,0],-1))
    if A<0: poly=poly[::-1]
    for i in range(len(poly)):
        a,b=poly[i],poly[(i+1)%len(poly)]
        if tuple(np.round(b,6))<tuple(np.round(a,6)): L=np.linalg.norm(b-a); k=max(1,int(round(L/step))); ring+=[b+(a-b)*(1-q) for q in np.arange(k)/k]
        else: L=np.linalg.norm(b-a); k=max(1,int(round(L/step))); ring+=[a+(b-a)*q for q in np.arange(k)/k]
    ring=np.array(ring); n=len(ring); m=max(2,int(round((x1-x0)/step))); xs=np.linspace(x0,x1,m+1); V=[]; F=[]; M=[]
    edge=(ring[:,0]<y0+1e-4)|(ring[:,0]>y1-1e-4)|(ring[:,1]<1e-4)|(ring[:,1]>z1-1e-4)
    for x in xs: p=np.c_[np.full(n,x),ring]; d=rough(p); d[edge]=0; d[:,0]=0; V.append(p+d)
    V=np.concatenate(V)
    for k in range(m): F+=[(k*n+i,k*n+(i+1)%n,k*n+n+(i+1)%n,k*n+n+i) for i in range(n)]; M+=[1]*n
    def cap(k,x,flip,sk):
        nonlocal V
        R=np.arange(k*n,k*n+n)
        if sk: F.append(tuple(R[::-1] if flip else R)); M.append(0); return
        c=V[R].mean(0); last=R   # inner break: rough plane, in rings
        for q in (.85,.68,.5,.3): p=c+(V[R]-c)*q; b=len(V); V=np.r_[V,p]; new=np.arange(b,b+n); f=[(last[i],last[(i+1)%n],new[(i+1)%n],new[i]) for i in range(n)]; F.extend([g[::-1] for g in f] if flip else f); M.extend([1]*n); last=new
        F.append(tuple(last[::-1] if flip else last)); M.append(1)
    cap(0,x0,True,skin[0]); cap(m,x1,False,skin[1])
    if not skin[0] or not skin[1]:   # both halves share this surface
        for sk,x in ((skin[0],x0),(skin[1],x1)):
            if not sk: i=np.abs(V[:,0]-x)<1e-6; w=np.clip(np.minimum.reduce([np.linalg.norm(V[:,None,1:]-ring[None],axis=2).min(1)])/.05,0,1)*0+1; V[i,0]+=(rough(np.c_[np.full(i.sum(),x),V[i,1:]])[:,0]*1.5)
    return V,F,M
