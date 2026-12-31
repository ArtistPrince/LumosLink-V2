import ctypes as C, numpy as np, os
D=os.path.dirname(os.path.abspath(__file__)); L=C.CDLL(D+'/sim.so')
class P(C.Structure):
    _fields_=[('W',C.c_int),('H',C.c_int),('os',C.c_int),('SW',C.c_int),('SH',C.c_int),('nframes',C.c_int),('f0',C.c_int),('Hm',C.c_double*9),('k1',C.c_double)]+[(k,C.c_double) for k in 't0 readout expo txfps scan tau blur bloom bloom_s ewhite readn'.split()]+[('wb',C.c_double*3),('cross',C.c_double*9)]+[(k,C.c_double) for k in 'ambient vign sharpen vx vy'.split()]+[('subpix',C.c_int),('seed',C.c_int),('gamma_s',C.c_double),('cblur',C.c_double)]
def homog(src,dst):
    A=[];b=[]
    for (x,y),(u,v) in zip(src,dst):
        A+=[[x,y,1,0,0,0,-u*x,-u*y],[0,0,0,x,y,1,-v*x,-v*y]];b+=[u,v]
    return np.append(np.linalg.solve(np.array(A,float),np.array(b,float)),1)
CAM=dict(W=1920,H=1080,os=2,readout=.012,expo=.001,scan=1/60,tau=.0025,blur=.9,cblur=1.6,bloom=.06,bloom_s=6,ewhite=1200,readn=3,wb=(1.04,1,.94),cross=(.78,.18,.04,.12,.78,.10,.03,.17,.80),ambient=.006,vign=.2,sharpen=.6,vx=0,vy=0,subpix=0,k1=-.02,gamma_s=.2)
def capture(frames,f0,t0,txfps,fill=.92,rot=.5,tilt=(.02,-.015),shift=(0,0),seed=1,**kw):
    """frames: (n,SH,SW,3) uint8; fill: share of the camera picture the screen image fills. Returns I420, quad, scale"""
    q={**CAM,**kw}; n,SH,SW,_=frames.shape; W,H=q['W'],q['H']
    s=min(W/SW,H/SH)*fill; a=np.deg2rad(rot); pts=[]
    for x,y in [(0,0),(SW,0),(SW,SH),(0,SH)]:
        X=(x-SW/2)*s;Y=(y-SH/2)*s; fx=1+np.sign(Y)*tilt[0]*.5; fy=1+np.sign(X)*tilt[1]*.5
        X*=fx;Y*=fy; pts.append((W/2+shift[0]*W+X*np.cos(a)-Y*np.sin(a),H/2+shift[1]*H+X*np.sin(a)+Y*np.cos(a)))
    p=P()
    for k,v in q.items():
        if k in('wb','cross'): setattr(p,k,type(getattr(p,k))(*v))
        else: setattr(p,k,v)
    p.SW,p.SH,p.nframes,p.f0,p.t0,p.txfps,p.seed=SW,SH,n,f0,t0,txfps,seed; p.Hm=(C.c_double*9)(*homog(pts,[(0,0),(SW,0),(SW,SH),(0,SH)]))
    out=np.empty(W*H*3//2,np.uint8); fr=np.ascontiguousarray(frames)
    L.sim(C.byref(p),fr.ctypes.data_as(C.c_void_p),out.ctypes.data_as(C.c_void_p)); return out,np.array(pts),s
def to_bgr(i420,W,H):
    import cv2; return cv2.cvtColor(i420.reshape(H*3//2,W),cv2.COLOR_YUV2BGR_I420)
