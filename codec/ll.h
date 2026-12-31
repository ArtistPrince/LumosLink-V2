// LumosLink Turbo codec: shared definitions. Freestanding C, builds native (tests) and to WebAssembly.
#ifndef LL_H
#define LL_H
#include <stdint.h>
#include "ldpc.h"
#include "codes.h"
#ifdef __wasm__
#define EXPORT __attribute__((visibility("default")))
#define FSQRT __builtin_sqrtf
#else
#include <math.h>
#define EXPORT __attribute__((visibility("default")))
#define FSQRT sqrtf
#endif
#define TP 40            // tile pitch, cells
#define MK 4             // marker size, cells
#define FQ 16            // finder block incl. separator, cells
#define MAXTX 64
#define MAXTY 64
#define TCELLS (TP*TP-MK*MK)
typedef float F4 __attribute__((vector_size(16),aligned(4)));
typedef struct { int tx,ty,planes,rate,sid,fps,corner; } Desc;
static inline int gridw(int t){return t*TP+MK;}
static inline int payload_len(int rate){ return (NB-CODES[rate].mb)*6-8; }
static inline uint32_t prng(uint32_t*s){ uint32_t x=*s; x^=x<<13; x^=x>>17; x^=x<<5; return *s=x; }
void* ll_alloc(uint32_t n); void ll_reset_heap(void);
uint32_t crc32(uint32_t c,const uint8_t*p,int n);
void ll_tables(void);
extern uint16_t PERM[TCELLS]; extern uint8_t SCR[16][3][TCELLS]; extern int16_t TCX[TCELLS],TCY[TCELLS];
// structure cells: returns -1 for data, else colour index 0..7 (bit0 G, bit1 R, bit2 B)
int struct_cell(int x,int y,const Desc*d,const uint8_t dbits[4][72]);
void desc_bits(const Desc*d,uint8_t*b); int desc_parse(const uint8_t*b,Desc*d);
static inline int is_corner(int i,int j,int tx,int ty){ return (i==0||i==tx-1)&&(j==0||j==ty-1); }
#endif
