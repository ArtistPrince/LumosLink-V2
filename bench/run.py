# timed simulation: sender shows frames at txfps, camera captures at capfps with rolling shutter; counts unique correct data
import sys,time,json
from simlib import *; from codec import *
def run(tx=18,ty=10,s=2,rate=1,planes=3,txfps=30,capfps=30,secs=.6,seed=1,vary=True,skip0=0.0,sweep=1,ncap=None,**kw):
    t=Tx(tx,ty,planes,rate,fps=txfps); r=Rx(); W,H=kw.get('W',1920),kw.get('H',1080); rng=np.random.default_rng(seed)
    frames=[];nums={};f0=0; phase=rng.random()/txfps; got=set();bad=0;n=ncap or int(round((secs+skip0)*capfps)); t_dec=[];per=[];start=0
    drift=1+rng.uniform(-2e-3,2e-3)
    for k in range(n):
        tc=k*(1/capfps+sweep/txfps/n)+phase+3/txfps; need=int((tc+.03)*txfps)+2; a=int(tc*txfps)-3
        while f0+len(frames)<=need:
            fr=t.frame(s); frames.append(fr); nums.update({int(q):t.p for q in ()}); 
        while f0<a: frames.pop(0);f0+=1
        m=dict(kw)
        if vary: m['shift']=(rng.normal(0,.0015),rng.normal(0,.0015)); m['rot']=.5+rng.normal(0,.05); m['vx']=rng.normal(0,30)*W/1920; m['vy']=rng.normal(0,30)*W/1920
        o,q,sc=capture(np.stack(frames),f0,tc,txfps,seed=seed*1000+k,**m)
        t0=time.time(); c,out,st=r.decode(o,W,H); t_dec.append(time.time()-t0)
        new=0
        if out is not None:
            for x in out:
                p=int(x[:4].view('<u4')[0]); fi=p//t.n; exp=np.random.default_rng(fi*t.n+t.seed).integers(0,256,(t.n,t.T),np.uint8)[p-fi*t.n] if (fi,) not in cache else None
                break
            ps=out[:,:4].copy().view('<u4').ravel()
            for fi in np.unique(ps//t.n):
                ref=np.random.default_rng(int(fi)*t.n+t.seed).integers(0,256,(t.n,t.T),np.uint8); sel=ps//t.n==fi; ok=(ref[ps[sel]-fi*t.n]==out[sel][:,4:]).all(1); bad+=int((~ok).sum())
                for p in ps[sel][ok]:
                    if int(p) not in got: got.add(int(p)); new+=1
        if k/capfps<skip0: start=len(got)
        per.append(new)
    dur=n/capfps
    return dict(MBps=EFF(got,t.n)*t.n*t.T*txfps/1e6,px=float(st[0]),perframe=t.n*t.T,maxMB=t.n*t.T*min(txfps,1e9)/1e6,bad=bad,ms=1e3*float(np.median(t_dec)),cap=t.n,eff=EFF(got,t.n))
cache={}
def EFF(got,n):
    # share of each sender frame that arrived, over frames that were on screen fully inside the filmed stretch
    f=np.bincount(np.array(sorted(got),int)//n) if got else np.zeros(1); i=np.nonzero(f)[0]; lo,hi=(i[0]+1,i[-1]) if len(i) else (0,0); return float(f[lo:hi].sum()/((hi-lo)*n)) if hi>lo else 0.
if __name__=='__main__':
    kw=eval(sys.argv[1]); r=run(**kw); print(kw,'->',{k:(round(v,3) if isinstance(v,float) else v) for k,v in r.items()},flush=True)
