"""MUST PASS before any video is shown. flash.py VIDEO : looks at the finished film, whole picture in 32x18 tiles.
A flash = a tile that leaves the level of BOTH neighbours in the same direction (up and back, or down and back). Movement passes through, flashing comes back."""
import sys,cv2,numpy as np
v=cv2.VideoCapture(sys.argv[1]); I=[]
while 1:
    k,i=v.read()
    if not k: break
    I.append(cv2.resize(cv2.cvtColor(i,cv2.COLOR_BGR2GRAY).astype(np.float32),(64,36),interpolation=cv2.INTER_AREA))
I=np.stack(I); a,b,c=I[:-2],I[1:-1],I[2:]; up=np.minimum(b-a,b-c); dn=np.minimum(a-b,c-b); s=np.maximum(np.maximum(up,dn),0)   # 0..255 steps, there and back
n=(s>6).sum((1,2)); w=s.max((1,2)); g=np.abs(b.mean((1,2))-(a.mean((1,2))+c.mean((1,2)))/2)
print('frames',len(I),'whole-picture flash max %.2f'%g.max(),'| tiles that flash: worst frame %d (frame %d), mean %.1f of 2304'%(n.max(),n.argmax()+1,n.mean())); o=np.argsort(-n)[:8]
for k in o: y,x=np.unravel_index(s[k].argmax(),s[k].shape); print('  frame',k+1,'tiles',n[k],'strongest %.0f at'%w[k],(x*20,y*20))
print('PASS' if n.max()<=6 and g.max()<.6 else 'FAIL')
