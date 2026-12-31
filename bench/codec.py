import ctypes as C, numpy as np
import os
L=C.CDLL(os.path.join(os.path.dirname(os.path.abspath(__file__)),'ll.so'))
vp=C.c_void_p; L.ll_new.restype=vp; L.ll_stats.restype=C.POINTER(C.c_float); L.ll_stats.argtypes=[vp]; L.ll_out.restype=C.POINTER(C.c_uint8); L.ll_out.argtypes=[vp]; L.ll_tiles.restype=C.POINTER(C.c_uint8);L.ll_tiles.argtypes=[vp]
L.ll_decode.argtypes=[vp,vp,C.c_int,vp,vp,C.c_int,C.c_int,C.c_int,C.c_int,C.c_int]
PAL=np.array([[0,0,0],[0,255,0],[255,0,0],[255,255,0],[0,0,255],[0,255,255],[255,0,255],[255,255,255]],np.uint8)
def cells(tx,ty,planes,rate,sid,fps,pk):
    gw,gh=tx*40+4,ty*40+4; c=np.zeros(gw*gh,np.uint8); L.ll_encode_static(tx,ty,planes,rate,sid,fps,c.ctypes.data_as(vp)); L.ll_encode_frame(tx,ty,planes,rate,sid,pk.ctypes.data_as(vp),c.ctypes.data_as(vp)); return c.reshape(gh,gw)
def screen(c,s,q=4):
    c=np.pad(c,q,constant_values=7); return PAL[c].repeat(s,0).repeat(s,1)
class Tx:
    def __init__(o,tx,ty,planes=3,rate=1,sid=0x1234,fps=30,seed=5): o.a=(tx,ty,planes,rate,sid,fps); o.T=L.ll_payload(rate); o.n=L.ll_capacity(tx,ty,planes); o.p=0; o.seed=seed
    def payload(o,p): return np.random.default_rng(p*7+o.seed).integers(0,256,o.T,np.uint8)
    def frame(o,s):
        pk=np.zeros((o.n,o.T+4),np.uint8); nums=np.arange(o.p,o.p+o.n,dtype=np.uint32); pk[:,:4]=nums[:,None].view(np.uint8).reshape(-1,4); pk[:,4:]=np.random.default_rng(o.p+o.seed).integers(0,256,(o.n,o.T),np.uint8); o.last=pk; o.p+=o.n
        return screen(cells(*o.a,np.ascontiguousarray(pk).ravel()),s)
class Rx:
    def __init__(o): o.c=vp(L.ll_new())
    def decode(o,i420,W,H,skip=1):
        n=W*H; b=np.ascontiguousarray(i420); a=b.ctypes.data; r=L.ll_decode(o.c,a,W,a+n,a+n*5//4,W//2,1,W,H,skip); s=np.ctypeslib.as_array(L.ll_stats(o.c),(32,)).copy(); 
        if r<=0: return r,None,s
        sz=int(s[7]); out=np.ctypeslib.as_array(L.ll_out(o.c),(r*sz,)).copy().reshape(r,sz); return r,out,s
