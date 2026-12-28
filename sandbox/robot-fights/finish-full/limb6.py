import numpy as np,sys
from chore import *
from bake import Body6
k,a,b=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); B=Body6(k); rg=np.random.default_rng(0); t=rg.choice(len(B.f),40000,False); e=np.r_[B.f[t][:,:2],B.f[t][:,1:]]; L=np.linalg.norm(B.v[e[:,0]]-B.v[e[:,1]],axis=1); ok=L>.006; e,L=e[ok],L[ok]; R=[]; legs=[i for i,q in enumerate(B.n) if q[0] in 'FH' and q[1:2] in 'LR']; m=np.isin(B.dom[e[:,0]],legs)
for f in range(a,b):
    v=B.at(f); r=np.linalg.norm(v[e[:,0]]-v[e[:,1]],axis=1)/L; R.append((round(float(np.percentile(r[m],99.5)),2),round(float(r[m].max()),1),f,round(float(v[:,2].min()),2)))
R.sort(reverse=True); print(k,a,'worst leg stretch',R[:5],'median',np.median([q[0] for q in R]),'lowest',min(q[3] for q in R))
