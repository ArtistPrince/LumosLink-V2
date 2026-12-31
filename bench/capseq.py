# film a recorded frame sequence with the simulated camera: capseq.py tx.bin gw gh s txfps capfps secs out part nparts [opts]
import sys; from simlib import *; from codec import PAL
f,gw,gh,s,tf,cf,secs,out,part,np_=sys.argv[1:11]; gw,gh,s,part,np_=map(int,(gw,gh,s,part,np_)); tf,cf,secs=map(float,(tf,cf,secs)); kw=eval(sys.argv[11]) if len(sys.argv)>11 else {}
d=np.fromfile(f,np.uint8).reshape(-1,gh,gw); W,H=kw.get('W',1920),kw.get('H',1080); n=int(secs*cf); rng=np.random.default_rng(9); jit=rng.normal(0,1,(n,5)); ph=rng.random()/tf
import os; sz=W*H*3//2
fd=os.open(out,os.O_RDWR|os.O_CREAT)
for k in range(part,n,np_):
    t=k*(1/cf+1/tf/n)+ph+3/tf; a=int(t*tf)-3; idx=[min(i,len(d)-1) for i in range(a,a+6)]
    fr=np.stack([PAL[np.pad(d[i],4,constant_values=7)].repeat(s,0).repeat(s,1) for i in idx]); m={'fill':.94,**kw}; m['shift']=(jit[k,0]*.0015,jit[k,1]*.0015);m['rot']=m.get('rot',.6)+jit[k,2]*.05;m['vx'],m['vy']=jit[k,3]*30*W/1920,jit[k,4]*30*W/1920
    o,_,_=capture(fr,a,t,tf,seed=500+k,**m); os.pwrite(fd,o.tobytes(),k*sz)
