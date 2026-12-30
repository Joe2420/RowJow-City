import numpy as np,sys
for n in sys.argv[1:]:
    P=np.load(n,allow_pickle=True); p=P['pose']; m=np.array([x['m'] for x in P['pie']]); d=np.abs((p[1:,:,3:]*p[:-1,:,3:]).sum(-1)).clip(0,1); a=np.degrees(2*np.arccos(d)); print(n)
    for lo,hi in((0,8),(8,25),(25,900)):
        s=(m>=lo)&(m<hi); print('  kg',lo,hi,[tuple(int(x) for x in np.percentile(a[f][s&(a[f]>1)],[50,90,100])) for f in(28,32,36,44,55,70,90) if (s&(a[f]>1)).any()])
