import numpy as np,sys
Z=np.load(sys.argv[1],allow_pickle=True); p=Z['pose']; f0=int(Z['f0']); pie=Z['pie']; lv=np.array([q.get('live',False) for q in pie]); m=np.array([q.get('m',0) for q in pie]); sp=np.linalg.norm(np.diff(p[:,:,:3],axis=0),axis=2)*24
for a in range(0,len(sp),6 if len(sp)<60 else 10): s=sp[a:a+6][:,lv].max(0); z=p[a,lv,2]; print(f0+a,'moving',(s>.3).sum(),'p50',np.median(s[s>.3]).round(1) if (s>.3).any() else 0,'p90',np.percentile(s,90).round(1),'max',s.max().round(1),'highest',z.max().round(1),'far x',(p[a,lv,0]).max().round(1))
