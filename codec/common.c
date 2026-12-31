#include "ll.h"
#ifdef __wasm__
extern unsigned char __heap_base; static uint32_t hp=0;
void* ll_alloc(uint32_t n){ if(!hp)hp=(uint32_t)&__heap_base; uint32_t p=(hp+31)&~31u; hp=p+n; uint32_t need=(hp+65535)>>16,have=__builtin_wasm_memory_size(0); if(need>have&&__builtin_wasm_memory_grow(0,need-have)==(uint32_t)-1)return 0; return (void*)p; }
void ll_reset_heap(void){hp=0;}
void* memset(void*d,int c,unsigned long n){unsigned char*p=d;while(n--)*p++=c;return d;}
void* memcpy(void*d,const void*s,unsigned long n){unsigned char*p=d;const unsigned char*q=s;while(n--)*p++=*q++;return d;}
#else
#include <stdlib.h>
#include <string.h>
void* ll_alloc(uint32_t n){ void*p; if(posix_memalign(&p,32,n+64))return 0; memset(p,0,n); return p; }
void ll_reset_heap(void){}
#endif
static uint32_t CT[256];
uint32_t crc32(uint32_t c,const uint8_t*p,int n){ c=~c; for(int i=0;i<n;i++)c=CT[(c^p[i])&255]^(c>>8); return ~c; }
uint16_t PERM[TCELLS]; uint8_t SCR[16][3][TCELLS]; int16_t TCX[TCELLS],TCY[TCELLS];
static int ready=0;
void ll_tables(void){ if(ready)return; ready=1; for(uint32_t i=0;i<256;i++){uint32_t c=i;for(int k=0;k<8;k++)c=c&1?0xEDB88320u^(c>>1):c>>1;CT[i]=c;}
  int k=0; for(int y=0;y<TP;y++)for(int x=0;x<TP;x++){ if(x<MK&&y<MK)continue; TCX[k]=x;TCY[k]=y;k++; }
  for(int i=0;i<TCELLS;i++)PERM[i]=(i*787u)%TCELLS;   // code bit i lives in cell PERM[i]; 787 is prime to 1584
  uint32_t s=0x1337BEEF; for(int a=0;a<16;a++)for(int b=0;b<3;b++)for(int i=0;i<TCELLS;i++)SCR[a][b][i]=(prng(&s)>>11)&1; }
#define DLEN 72
void desc_bits(const Desc*d,uint8_t*b){ uint8_t y[9]; y[0]=0xA0|1; /* magic + version 1 */ y[1]=d->tx; y[2]=d->ty; y[3]=d->corner|(d->rate<<2)|((d->planes==3)<<4); y[4]=d->fps; y[5]=d->sid>>8; y[6]=d->sid; uint32_t c=crc32(0x4C4C,y,7); y[7]=c>>8; y[8]=c;
  uint32_t s=0xC0FFEE; for(int i=0;i<DLEN;i++)b[i]=((y[i>>3]>>(7-(i&7)))&1)^((prng(&s)>>9)&1); }
int desc_parse(const uint8_t*b,Desc*d){ uint8_t y[9]={0}; uint32_t s=0xC0FFEE; for(int i=0;i<DLEN;i++)y[i>>3]|=((b[i]^((prng(&s)>>9)&1))&1)<<(7-(i&7)); if(y[0]!=0xA1)return 0; uint32_t c=crc32(0x4C4C,y,7); if(y[7]!=(uint8_t)(c>>8)||y[8]!=(uint8_t)c)return 0;
  d->tx=y[1];d->ty=y[2];d->corner=y[3]&3;d->rate=(y[3]>>2)&3;d->planes=(y[3]>>4)&1?3:1;d->fps=y[4];d->sid=y[5]<<8|y[6]; return d->tx>=2&&d->ty>=2&&d->tx<=MAXTX&&d->ty<=MAXTY; }
static inline uint32_t hash2(int x,int y){ uint32_t h=(uint32_t)x*0x9E3779B1u^(uint32_t)y*0x85EBCA77u; h^=h>>15;h*=0x2C1B3C6Du;h^=h>>12;h*=0x297A2D39u;h^=h>>15;return h; }
int struct_cell(int x,int y,const Desc*d,const uint8_t db[4][72]){
  int GW=gridw(d->tx),GH=gridw(d->ty); int cx=x>=GW-TP?1:(x<TP?0:-1), cy=y>=GH-TP?1:(y<TP?0:-1);
  int u=cx==1?GW-1-x:x, v=cy==1?GH-1-y:y;
  if(cx>=0&&cy>=0&&u<FQ&&v<FQ){ // finder: 7 modules of 2 cells, light separator
    int m=u>>1,n=v>>1; if(m>=7||n>=7)return 7; int a=m<n?m:n,b=6-(m>n?m:n); int r=a<b?a:b; return r==1?7:0; }
  if(x%TP<MK&&y%TP<MK){ int a=x%TP,b=y%TP; return (a==1||a==2)&&(b==1||b==2)?0:7; }
  if(cx>=0&&cy>=0){ if(u>=FQ&&v<12)return db[cy*2+cx][(v>>1)*12+((u-FQ)>>1)]?7:0; }
  if(x>=GW-MK||y>=GH-MK||is_corner(x/TP,y/TP,d->tx,d->ty)){ uint32_t h=hash2(x,y); return d->planes==3?h&7:(h&1?7:0); }
  return -1; }
