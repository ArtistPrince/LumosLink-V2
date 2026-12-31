# baseline: the original app's settings (QR version 40-L, 2953 bytes a frame, 1280x960 capture) through the same simulated channel
import sys,time; from simlib import *; import zxingcpp as z
def run(txfps=60,capfps=60,secs=1.0,seed=1,s=6,fill=.94,W=1280,H=960,**kw):
    rng=np.random.default_rng(seed); frames=[];data=[];f0=0;phase=rng.random()/txfps; got=set();n=int(secs*capfps);ms=[]
    for k in range(n):
        tc=k*(1/capfps+1/txfps/n)+phase+3/txfps; need=int((tc+.03)*txfps)+2;a=int(tc*txfps)-3
        while f0+len(frames)<=need:
            d=rng.integers(0,256,2946,np.uint8).tobytes(); b=z.create_barcode(d,z.BarcodeFormat.QRCode,ec_level='L'); im=np.array(b.to_image(scale=1)); im=im if im.shape[0]>177 else np.pad(im,4,constant_values=255); im=im[...] if im.ndim==2 else im[...,0]
            frames.append(np.repeat(im.repeat(s,0).repeat(s,1)[...,None],3,2)); data.append(d)
        while f0<a: frames.pop(0);f0+=1
        m=dict(kw);m['shift']=(rng.normal(0,.0015),rng.normal(0,.0015));m['rot']=.5
        o,_,sc=capture(np.stack(frames),f0,tc,txfps,seed=seed*1000+k,W=W,H=H,fill=fill,**m); t=time.time(); r=z.read_barcodes(o[:W*H].reshape(H,W),formats=z.BarcodeFormat.QRCode,try_rotate=True,try_downscale=False); ms.append(time.time()-t)
        for q in r:
            if q.bytes in data[f0:]: got.add(data.index(q.bytes))
    g=sorted(got); tot=len(got); span=(g[-1]-g[0]-1) if len(g)>2 else 1; eff=(len(g)-2)/span if len(g)>2 else 0; return dict(eff=eff,KBpsnew=eff*txfps*2933/1.15/1e3,frames=tot,shown=n*txfps//capfps,KBps=tot*2933/1.15/secs/1e3,raw=tot*2933/secs/1e3,px=sc*s,ms=1e3*float(np.median(ms)))
if __name__=='__main__':
    kw=eval(sys.argv[1]);print(kw,run(**kw),flush=True)
