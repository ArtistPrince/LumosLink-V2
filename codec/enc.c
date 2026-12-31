#include "ll.h"
// pkts: npk packets of T+4 bytes ([number u32 LE][payload]); fills cells (GW*GH colour indices)
EXPORT int ll_capacity(int tx,int ty,int planes){ int c=0; for(int j=0;j<ty;j++)for(int i=0;i<tx;i++)if(!is_corner(i,j,tx,ty))c++; return c*planes; }
EXPORT int ll_payload(int rate){ return payload_len(rate); }
static uint8_t db[4][72];
static void setd(Desc*d,int tx,int ty,int planes,int rate,int sid,int fps){ d->tx=tx;d->ty=ty;d->planes=planes;d->rate=rate;d->sid=sid;d->fps=fps; for(int c=0;c<4;c++){d->corner=c;desc_bits(d,db[c]);} }
EXPORT void ll_encode_static(int tx,int ty,int planes,int rate,int sid,int fps,uint8_t*cells){ ll_tables(); Desc d; setd(&d,tx,ty,planes,rate,sid,fps); int GW=gridw(tx),GH=gridw(ty); for(int y=0;y<GH;y++)for(int x=0;x<GW;x++){int s=struct_cell(x,y,&d,(const uint8_t(*)[72])db);cells[y*GW+x]=s<0?0:s;} }
EXPORT void ll_encode_frame(int tx,int ty,int planes,int rate,int sid,const uint8_t*pk,uint8_t*cells){
  ll_tables(); int GW=gridw(tx),T=payload_len(rate); const Code*c=&CODES[rate]; int kb=(NB-c->mb)*Z; uint8_t x[NBITS],by[200];
  for(int j=0;j<ty;j++)for(int i=0;i<tx;i++){ if(is_corner(i,j,tx,ty))continue; uint8_t*o=cells+(j*TP)*GW+i*TP; int sv=(i*5+j*3)&15;
    for(int p=0;p<planes;p++){ __builtin_memcpy(by,pk,T+4); uint32_t k=crc32((uint32_t)sid<<8|(uint32_t)p,by,T+4); for(int b=0;b<4;b++)by[T+4+b]=k>>(8*b);
      for(int b=0;b<kb;b++)x[b]=(by[b>>3]>>(b&7))&1; ldpc_encode(c,x); const uint8_t*sc=SCR[sv][p];
      if(planes==1) for(int b=0;b<NBITS;b++){int q=PERM[b];o[TCY[q]*GW+TCX[q]]=(x[b]^sc[b])?7:0;}
      else if(p==0) for(int b=0;b<NBITS;b++){int q=PERM[b];o[TCY[q]*GW+TCX[q]]=(x[b]^sc[b]);}
      else for(int b=0;b<NBITS;b++){int q=PERM[b];o[TCY[q]*GW+TCX[q]]|=(x[b]^sc[b])<<p;}
      pk+=T+4; } } }
// colour index -> RGBA pixels, one pixel per cell
EXPORT void ll_paint(const uint8_t*cells,uint32_t*px,int n){ static const uint32_t P[8]={0xff000000,0xff00ff00,0xff0000ff,0xff00ffff,0xffff0000,0xffffff00,0xffff00ff,0xffffffff}; for(int i=0;i<n;i++)px[i]=P[cells[i]]; }
EXPORT void* ll_malloc(uint32_t n){ return ll_alloc(n); }
