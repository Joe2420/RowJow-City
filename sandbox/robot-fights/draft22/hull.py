"""the robot's real shape for the physics: convex pieces cut from the finished model, each moved exactly as the model moves. Never use hand-made boxes: they stuck out 1 m in front of the nose"""
import numpy as np,bpy,robo,ram
from scipy.spatial import ConvexHull
def build(NF):
    old=set(bpy.data.objects); B,o,m=robo.make(bpy.context.scene.collection,1.); W=np.array(B.W.todense() if hasattr(B.W,'todense') else B.W); a=W.argmax(1); r=robo.at(B,ram.pose(28)); G=[]
    hd=np.where(a==6)[0]; q=r[hd]; fr=q[:,1].min()
    # horns: cut the head in slices along its length; inside each slice low and high part apart
    for k in(6,7,8,9,10,12,13,14,16,26):
        i=np.where(a==k)[0]; y=r[i][:,1]; n={6:7,7:2,8:2,26:5}.get(k,1); e=np.linspace(y.min(),y.max()+1e-6,n+1)
        for c in range(n):
            j=i[(y>=e[c]-.02)&(y<e[c+1]+.02)]
            if len(j)<30: continue
            z=r[j]
            if k in(6,26):   # do not bridge the gaps between horn, ears and skull, or between the shoulders
                x=z[:,0]; m0=np.median(x); w=np.abs(x-m0)
                parts=[j[w<.2],j[(x-m0)>.15],j[(x-m0)<-.15]] if k==6 else [j]
            else: parts=[j]
            G+=[p for p in parts if len(p)>=30]
    ref=[r[g] for g in G]; H=[]
    for p in ref:
        c=p.mean(0); h=ConvexHull(p-c); v=(p-c)[h.vertices]; s=v[::max(1,len(v)//60)]; H.append((s,c))
    T=[]
    for f in range(1,NF+1):
        v=robo.at(B,ram.pose(f)); L=[]
        for g,p,(s,c) in zip(G,ref,H):
            st=max(1,len(g)//400); A=p[::st]-p[::st].mean(0); Q=v[g][::st]; b=Q.mean(0); U,S,V=np.linalg.svd(A.T@(Q-b)); D=np.diag([1,1,np.sign(np.linalg.det(V.T@U.T))]); R=V.T@D@U.T; L.append((R,b+R@(c-p[::st].mean(0))))
        T.append(L)
    for x in set(bpy.data.objects)-old: bpy.data.objects.remove(x)
    return H,T
if __name__=='__main__':
    H,T=build(60); print(len(H)); 
    for f in(30,44,60): print(f,min((s@T[f-1][i][0].T+T[f-1][i][1])[:,1].min() for i,(s,c) in enumerate(H)).round(2),[ (len(s)) for s,c in H][:40])
