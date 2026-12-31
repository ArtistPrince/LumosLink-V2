#include "ll.h"
// Outer erasure code. Symbols 0..K-1 of a block are the data itself; every later symbol is the XOR of a
// pseudo-random set of data symbols (9 in 10 light with 64 picks, 1 in 10 heavy with half the block).
// The receiver solves the missing ones by elimination, so about K+2 symbols of any kind are enough.
static void xorn(uint8_t*d,const uint8_t*s,int n){ int i=0; for(;i+16<=n;i+=16)VS(d+i,VXOR(VL(d+i),VL(s+i))); for(;i<n;i++)d[i]^=s[i]; }
static uint32_t rowseed(uint32_t blk,uint32_t esi){ uint32_t h=blk*0x9E3779B1u^(esi+0x7F4A7C15u)*0x85EBCA77u; h^=h>>15;h*=0x2C1B3C6Du;h^=h>>12;h*=0x297A2D39u;h^=h>>15; return h?h:1; }
static void rowbits(uint32_t blk,uint32_t esi,int K,uint32_t*w){ int nw=(K+31)>>5; for(int i=0;i<nw;i++)w[i]=0; uint32_t s=rowseed(blk,esi); prng(&s); int heavy=K<=128||prng(&s)%10==0; if(heavy){for(int i=0;i<nw;i++)w[i]=prng(&s)*0x9E3779B1u;} else for(int i=0;i<64;i++){uint32_t k=(uint32_t)(((uint64_t)(prng(&s)*0x9E3779B1u)*K)>>32);w[k>>5]^=1u<<(k&31);} if(K&31)w[nw-1]&=(1u<<(K&31))-1; }
static uint32_t RB[4096/32+1];
EXPORT void ll_repair(const uint8_t*src,int K,int T,uint32_t blk,uint32_t esi,uint8_t*out){ rowbits(blk,esi,K,RB); for(int i=0;i<T;i++)out[i]=0; for(int w=0;w<(K+31)>>5;w++){uint32_t v=RB[w];while(v){int b=__builtin_ctz(v);v&=v-1;xorn(out,src+(w*32+b)*(long)T,T);}} }
// data: K*T bytes with known symbols in place; have: K flags; rep: nrep repair symbols (T bytes each, modified), esis: their numbers.
// work must hold nrep*(ceil(miss/32)*4) + 4*K + 4*nrep bytes. Returns 0 when solved, else how many more symbols are needed.
EXPORT int ll_solve(uint8_t*data,uint8_t*have,int K,int T,uint32_t blk,uint8_t*rep,const uint32_t*esis,int nrep,uint8_t*work){
  int32_t*mi=(int32_t*)work; uint8_t*wp=work+4*K; int32_t*ord=(int32_t*)wp; wp+=4*nrep; int m=0; int32_t*ms=mi; static int32_t idx[4096]; for(int i=0;i<K;i++){if(!have[i]){idx[i]=m;m++;}else idx[i]=-1;} (void)ms; if(!m)return 0; if(nrep<m)return m-nrep;
  int nw=(m+31)>>5; uint32_t*A=(uint32_t*)wp; for(int r=0;r<nrep;r++){ uint32_t*a=A+(long)r*nw; for(int i=0;i<nw;i++)a[i]=0; rowbits(blk,esis[r],K,RB); uint8_t*q=rep+(long)r*T; for(int w=0;w<(K+31)>>5;w++){uint32_t v=RB[w];while(v){int b=__builtin_ctz(v);v&=v-1;int k=w*32+b;if(idx[k]<0)xorn(q,data+(long)k*T,T);else a[idx[k]>>5]^=1u<<(idx[k]&31);}} ord[r]=r; }
  int rank=0; for(int c=0;c<m;c++){ int p=-1; for(int r=rank;r<nrep;r++)if(A[(long)ord[r]*nw+(c>>5)]>>(c&31)&1){p=r;break;} if(p<0)return m-rank>0?(m-rank):1; int t=ord[p];ord[p]=ord[rank];ord[rank]=t; uint32_t*pr=A+(long)t*nw; uint8_t*ps=rep+(long)t*T;
    for(int r=0;r<nrep;r++){ if(r==rank)continue; uint32_t*a=A+(long)ord[r]*nw; if(a[c>>5]>>(c&31)&1){ for(int i=c>>5;i<nw;i++)a[i]^=pr[i]; xorn(rep+(long)ord[r]*T,ps,T);} } rank++; }
  for(int k=0;k<K;k++)if(idx[k]>=0){ __builtin_memcpy(data+(long)k*T,rep+(long)ord[idx[k]]*T,T); have[k]=1; } return 0; }
EXPORT uint32_t ll_crc(uint32_t c,const uint8_t*p,int n){ ll_tables(); return crc32(c,p,n); }
