# Architecture

```
SENDER                                              RECEIVER
file                                                camera picture (1080p or 4K)
 | cut into blocks of up to 4,096 symbols            | find 4 corners, then every marker
 | data symbols first, then repair symbols           | sample each cell: brightness and colour
packets: number + 154 bytes + checksum               | learn filters from known cells
 | LDPC error correction, one codeword per           | green layer -> LDPC -> exact
 | tile and colour layer                             | red layer, green removed -> LDPC
grid of tiles, 8 colours                             | blue layer, green and red removed -> LDPC
 | whole screen refreshes, 10 to 60 fps              | checksum per packet
screen  ~ ~ ~ ~ ~ ~ ~ light ~ ~ ~ ~ ~ ~ ~ ~ ~ >      | store, repair, SHA-256 -> file
```

## Two paths, one stream of packets

The drawing above is the light path. The network path (`app/link.js`) carries the same numbered packets over WebRTC, so either path can finish what the other began. The receiver tells the sender which blocks it already has, and those are skipped. The two devices are introduced by a QR code or link, or by the light itself, through a mailbox (`api/link.js` online, `serve.mjs` locally) that only holds short encrypted notes.

## Files

| Path | Job |
|---|---|
| `send/`, `receive/`, `index.html` | the three pages |
| `app/send.js`, `app/receive.js` | screen timing, camera, speed display |
| `app/link.js`, `app/qr.js` | the network path, and the QR code that starts it |
| `api/link.js` | the online mailbox |
| `app/plan.js` | how a file maps to blocks, symbols and packet numbers |
| `app/sender-core.js`, `app/send-worker.js` | makes frames in the background |
| `app/decode-worker.js` | turns camera pictures into packets, 2 to 6 copies in parallel |
| `app/store-core.js`, `app/store-worker.js` | collects packets, repairs losses, writes the file |
| `app/advice.js` | hints and camera exposure |
| `app/turbo.wasm` | the codec, 73 KB, built from `codec/` |
| `sw.js` | keeps the app on the device |

There are no packages and no build step. `codec/build.sh` rebuilds the WebAssembly file with clang if you change the C code.

## The picture

- The grid is made of **tiles** of 40 × 40 cells. Each cell is one of 8 colours: red, green and blue on or off, so 3 bits.
- A 4 × 4 **marker** sits at every tile corner. The receiver finds all of them, which corrects perspective, lens distortion and a slightly bent picture to a fraction of a pixel.
- The four **corner tiles** hold a finder like the one in QR codes, a 72-bit description of the grid, and known colours for learning. The code reads at any rotation and mirrored.
- The camera needs about 2.4 pixels per cell in the best case, and 3.5 for a comfortable margin.

## Reading a picture

1. Find the corners, or follow them from the last picture.
2. Locate the markers and fit a smooth map from cells to pixels.
3. Sample brightness, and both colour channels, at every cell.
4. **Green.** A filter over the cell, its neighbours and the colour channels gives a confidence for each bit. Its weights are fitted to the known cells, then refined from tiles that already decoded.
5. **Red**, with the exact green bits as extra inputs. **Blue**, with green and red. Each layer in each tile is its own LDPC codeword and its own packet, so green data still arrives when a camera loses the other colours.

In a browser-grade WebAssembly test on the build computer, one 1080p picture takes about 25 ms on one core.

## Error correction

| Layer | What it does |
|---|---|
| LDPC, 1,584 bits, protection levels 88%, 82%, 73% and 64% | repairs wrong bits inside a tile |
| CRC-32 on every packet | throws away anything not repaired |
| Repair symbols | replace lost packets. A block of K symbols needs about K + 2 of any kind |
| SHA-256 | checks the finished file |

Packets of all blocks are interleaved, so bad stretches spread over the whole file. A receiver may join late, look away or come back. **Density**, **Frames a second** and **Colours** can change in the middle of a transfer without losing progress. **Protection** changes the packet size, so it starts again.

## Large files

The sender reads only the parts it needs. The receiver writes to the browser's private file storage above 128 MB, and keeps only small lists in memory. The limits are the free space the browser offers and your patience. Packet numbers allow about 330 GB.

## Safety

- The network path is encrypted. Light is not: any camera that sees the screen can read the file.
- The code flashes. The send page warns about it.
- File names come from the sender. Treat a received file like one from an unknown source.

## Tested, and not tested

- **Tested:** 30 automatic tests, transfers between two real browsers, a whole file through both pages in a page emulator, and the simulation in [results](results.md).
- **Not tested yet:** real phones, real cameras, and a real browser. The parts most likely to need a fix are camera start-up, exposure control and private file storage on particular phones.
