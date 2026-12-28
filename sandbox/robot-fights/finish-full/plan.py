"""plan.py : which key pictures each shot has and in which order they are painted"""
KEYS={'puddle':[22,47],'breach':[50,57,64,71,78,85,93],'standoff':[94,100,106,112],'chase':[113,120,127,134,141,147,153],'dodge':[154,161,168,175,182,189],'crash':[190,197,204,211,218,225,232,239]}
RANGE={'puddle':(44,50),'breach':(50,94),'standoff':(94,113),'chase':(113,154),'dodge':(154,190),'crash':(190,240)}
MID={'puddle':22,'breach':71,'standoff':106,'chase':134,'dodge':168,'crash':218}
LV={}
for s,k in KEYS.items():
    m=k.index(MID[s])
    for i,f in enumerate(k):
        if i!=m: LV.setdefault(abs(i-m),[]).append((k[i-1] if i>m else k[i+1],f))
def near(f):
    for s,(a,b) in RANGE.items():
        if a<=f<b: k=KEYS[s]; return sorted({max([q for q in k if q<=f],default=k[0]),min([q for q in k if q>=f],default=k[-1])})
if __name__=='__main__':
    need={}
    for f in range(44,240):
        for k in near(f): need.setdefault(k,set()).add(f)
    for l in LV.values():
        for a,b in l: need.setdefault(a,set()).update((a,b)); need.setdefault(b,set()).add(b)
    need.pop(22,None)
    chain={}
    for l in sorted(LV):
        for a,b in LV[l]: chain.setdefault(a,set()).update((a,b)); chain.setdefault(b,set()).add(b)
    chain.pop(22,None)
    J=[(k,chain[k]) for k in sorted(chain,key=lambda k:min([l for l in LV for a,b in LV[l] if k in (a,b)]))]+sorted(need.items())
    for i in (0,1): open(f'/root/fn/pos{i}.sh','w').write('cd ~/f2/t2\n'+''.join(f"(TH=1 ~/f2/bv/bin/python proj.py pos /root/fn/pos {k} {' '.join(map(str,sorted(v)))})\n" for k,v in J[i::2]))
    K=[MID[s] for s in KEYS if s!='puddle']+[b for l in sorted(LV) for a,b in LV[l]]; print(LV,len(K)); open('/root/fn/keys.txt','w').write(' '.join(map(str,K)))
    R=[f for f in range(44,240) if f not in K]; open('/root/fn/rest.txt','w').write(' '.join(map(str,R)))
