"""frac3.py: a thick wall cut in full 3D. Heavy lumps, fist-size rubble and grit, several stones through the thickness where the blow lands, slanted break faces like real concrete. No plates.
Rest coordinates: x along the wall, d into the wall (0 = side we see), z up"""
import numpy as np
from scipy.spatial import Voronoi,cKDTree
from frac import n3
def seeds(rg,X0,X1,D,H,cen,R=1.55):
    """distance between seeds grows away from the hit; a random factor per place keeps the sizes uneven"""
    P=[];T=[]; cx,cz=cen
    def gap(p): r=np.hypot(p[0]-cx,(p[2]-cz)*.92); b=np.interp(r,(0,.5,1.1,R,2.3,4),(.115,.135,.19,.27,.46,.62)); return b
    n=np.r_[rg.uniform((X0,0,0),(X1,D,H),(26000,3))]; u=rg.lognormal(0,.38,len(n)); order=np.argsort(rg.random(len(n))); keep=[]; g=[]
    tree=None
    for k in order:
        p=n[k]; s=gap(p)*np.clip(u[k],.55,2.1)
        if s>D*.8: p=p.copy(); p[1]=D/2+(p[1]-D/2)*.35
        if keep:
            K=np.array(keep[-0:]) ; q=np.linalg.norm(K-p,axis=1)
            if (q<(np.array(g)+s)/2).any(): continue
        keep.append(p); g.append(s)
    return np.array(keep)
def cells(P,X0,X1,D,H):
    M=[P]; 
    for a,v in((0,X0),(0,X1),(1,0),(1,D),(2,0),(2,H)): q=P.copy(); q[:,a]=2*v-q[:,a]; M.append(q)
    vo=Voronoi(np.concatenate(M)); n=len(P); C=[dict(f=[]) for _ in range(n)]; N=[]
    for (a,b),v in zip(vo.ridge_points,vo.ridge_vertices):
        if -1 in v or (a>=n and b>=n): continue
        q=vo.vertices[v]; c=q.mean(0); A=.5*np.linalg.norm(sum(np.cross(q[i]-c,q[(i+1)%len(q)]-c) for i in range(len(q))))
        if A<1e-6: continue
        for i,j in((a,b),(b,a)):
            if i<n: k=-1 if j<n else (j//n-1); C[i]['f'].append((q,k,j if j<n else -1))   # k: -1 broken face, 2 front, 3 back, others the edge of the panel
        if a<n and b<n: N.append((a,b,A,c))
    for i,c in enumerate(C):
        v=np.unique(np.round(np.concatenate([q for q,_,_ in c['f']]),6),axis=0); o=P[i]; vol=0
        for q,_,_ in c['f']:
            m=q.mean(0)
            for t in range(len(q)): vol+=abs(np.dot(m-o,np.cross(q[t]-o,q[(t+1)%len(q)]-o)))/6
        c.update(v=v,vol=vol,o=v.mean(0))
    return C,N
def warp(p,D):
    """the same rough field for both neighbours, so every broken face fits its partner. p = rest place"""
    w=n3(p+9,.33)*.026+n3(p,.13)*.016+n3(p+3,.050)*.010+n3(p+7,.022)*.0065; e=np.minimum(p[:,1],D-p[:,1]); s=np.clip(e/.03,0,1); w[:,1]*=s*s*(3-2*s); return p+w
def mesh(c,D,h,X0,X1,H):
    """rough body for the picture: vertices, triangles, material (0 painted face, 1 broken, 2 back)"""
    import bpy,bmesh; bm=bmesh.new(); ix={}; ly=bm.faces.layers.int.new('nb')
    def vt(p):
        k=tuple(np.round(p,5)); 
        if k not in ix: ix[k]=bm.verts.new(k)
        return ix[k]
    for q,k,nb_ in c['f']:
        vs=[]
        for p in q:
            v=vt(p)
            if v not in vs: vs.append(v)
        if len(vs)<3: continue
        a=np.array([v.co for v in vs]); m=a.mean(0); nn=sum(np.cross(a[i]-m,a[(i+1)%len(a)]-m) for i in range(len(a)))
        if nn@(m-c['o'])<0: vs=vs[::-1]
        try: f=bm.faces.new(vs)
        except ValueError: continue
        f.material_index={2:0,3:2}.get(k,1); f[ly]=nb_
    bmesh.ops.triangulate(bm,faces=bm.faces[:],quad_method='BEAUTY',ngon_method='BEAUTY')
    for _ in range(9):
        E=[e for e in bm.edges if e.calc_length()>h]
        if not E: break
        bmesh.ops.subdivide_edges(bm,edges=E,cuts=1,use_grid_fill=False); bmesh.ops.triangulate(bm,faces=[f for f in bm.faces if len(f.verts)>3],quad_method='SHORT_EDGE',ngon_method='BEAUTY')
    bm.verts.ensure_lookup_table(); cr=[(*v.co,next(f[ly] for f in v.link_faces if f.material_index==1)) for v in bm.verts if any(f.material_index==0 for f in v.link_faces) and any(f.material_index==1 for f in v.link_faces)]
    bm.verts.ensure_lookup_table(); V=np.array([v.co for v in bm.verts]); bm.verts.index_update(); F=[tuple(v.index for v in f.verts) for f in bm.faces]; M=[f.material_index for f in bm.faces]; bm.free(); W=warp(V,D)
    ed=(V[:,0]<X0+1e-4)|(V[:,0]>X1-1e-4)|(V[:,2]<1e-4)|(V[:,2]>H-1e-4); W[ed]=V[ed]
    # crumbled rim: the painted face chips back along every crack
    rim=np.full(len(V),.2,np.float32); fr=V[:,1]<1e-5
    nbv=np.full(len(V),-1); cut=np.zeros(len(V),np.float32); cr=np.array(cr)
    if len(cr): d,q=cKDTree(cr[:,:3]).query(V[fr]); rim[fr]=np.minimum(d,.2); nbv[fr]=cr[q,3].astype(int)
    k=np.clip(.55+n3(V+2,.07)[:,0]*.9+n3(V+5,.025)[:,1]*.5,.05,1.5); cut[fr]=np.clip(1-rim[fr]/.016,0,1)*.013*k[fr]   # how deep the edge crumbles once the neighbour on that side is gone
    return W,F,M,(rim,cut,nbv)
if __name__=='__main__':
    import time; t=time.time(); rg=np.random.default_rng(5); P=seeds(rg,-3.1,2.75,.30,3.75,(-.15,2.05)); C,N=cells(P,-3.1,2.75,.30,3.75); s=np.array([c['vol'] for c in C])*2400; print(len(P),'joints',len(N),'kg',np.percentile(s,(1,10,50,90,99)).round(1),'sum',s.sum().round(),'should be',5.85*3.75*.3*2400,round(time.time()-t,1))
    t=time.time(); n=[len(mesh(c,.30,.03,-3.1,2.75,3.75)[0]) for c in C[:40]]; print('verts',np.mean(n),round(time.time()-t,1))
