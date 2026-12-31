# Research: how fast can a screen talk to a camera?

## Answer

- **5 to 10 GB in 5 to 10 minutes is out of reach today** with a phone screen, a phone camera and a web page. It needs 8 to 33 MB/s. The best published test on real phones reached about 1.3 MB/s.
- **On paper, the fastest phones touch the edge of it.** A native app with a 4K camera at 120 fps, filming a 4K screen at 120 Hz, with every single picture read perfectly, comes to about 19 MB/s with this design. Nobody has shown that.
- **A realistic goal** for this web app is hundreds of megabytes in 5 to 10 minutes, and 1 GB or more in good conditions.

## What others have measured

| System | Speed | Conditions | Source |
|---|---|---|---|
| Lumen Code, native iPhone app | up to 1.29 MB/s, and 765 KB/s over a whole 95 MB file | iPhone 15 Pro at 1080p and 120 fps, 27-inch 4K monitor, reported by its makers | [Performance guide](https://github.com/mondaylabsltd/lumen-code/blob/main/docs/guide/04-performance.md) |
| Lumen Code, web page in Safari | 399 KB/s average, 484 at best | iPhone 15 Pro at 30 fps | same guide |
| Lumen Code, web page in Chrome on Android | 295 KB/s average, 376 at best | Galaxy S22 | same guide |
| Decimen Optical Transfer (the project LumosLink is based on) | 128 KB/s hand-held, 186 KB/s held still | QR codes at 60 fps, phone to phone, reported by its author | [Tom's Hardware](https://www.tomshardware.com/networking/streaming-qr-codes-at-60-fps-achieves-nearly-190-kb-s-data-rate-in-phone-to-phone-tests-browser-based-method-requires-no-app-no-networking-no-pairing-and-no-permissions-beyond-camera-access) |
| libcimbar | 106 KB/s | Colour symbols, older Android phone | [Performance notes](https://github.com/sz3/libcimbar/blob/master/PERFORMANCE.md) |
| PixNet (2010) | up to 12 Mbit/s, or 1.5 MB/s, for one link | LCD and off-the-shelf cameras at about 10 m | [MIT thesis](https://dspace.mit.edu/handle/1721.1/61553) |
| RescQR (2024) | 804 kbit/s raw, 402 kbit/s useful | 24-inch monitor to phone | [Paper](https://hhannuaa.github.io/papers/tmc2024_hhan.pdf) |

A Rutgers study put the theoretical capacity of a 1080p, 30 fps camera link at about 31 Mbit/s, or 3.9 MB/s, before any overhead, with the screen filling only a small part of the picture ([paper](https://www.winlab.rutgers.edu/~gruteser/papers/aashok_PerCom2014.pdf)).

## The real ceiling

Speed is pictures a second × cells in a picture × bits in a cell × the share left after error correction. The camera sets it:

| Camera | If every picture is read perfectly | Reached in simulation |
|---|---|---|
| 1080p at 30 fps | 2.4 MB/s | 1.96 MB/s |
| 1080p at 60 fps | 4.9 MB/s | 3.31 MB/s |
| 4K at 30 fps | 4.8 MB/s | 3.84 MB/s |
| 4K at 60 fps | 9.6 MB/s | 6.77 MB/s, needs a native app |
| 4K at 120 fps | 19.2 MB/s | not tried |

These use 2.4 camera pixels per cell at 1080p, 3.5 at 4K, 3 bits per cell and 82% left after error correction.

| Goal | Speed needed |
|---|---|
| 5 GB in 10 min | 8.3 MB/s |
| 10 GB in 10 min | 16.7 MB/s |
| 5 GB in 5 min | 16.7 MB/s |
| 10 GB in 5 min | 33 MB/s |

Three things keep real transfers below the ceiling:

- **The change between two frames.** A screen draws from top to bottom and a camera reads the same way, so part of many pictures shows a blend of two frames.
- **What browsers allow.** The Lumen Code tests found 30 usable pictures a second at 1080p in Safari, and 1080p as the largest size in Chrome on two Android phones.
- **Focus distance.** Many main cameras can't focus closer than 10 to 25 cm. A phone-sized screen then fills only part of the picture. A laptop or monitor as the sender avoids this.

### Could it reach 50 MB/s?

No, not through a phone camera and a web page. 50 MB/s is 400 million bits a second, and the camera has to catch every one of them:

| Camera | Bits needed from every pixel for 50 MB/s | This design's densest 1080p code, every picture perfect |
|---|---|---|
| 1080p at 30 fps | 6.4 | 2.4 MB/s |
| 1080p at 60 fps | 3.2 | 4.9 MB/s |
| 4K at 30 fps | 1.6 | 9.8 MB/s |
| 4K at 60 fps | 0.8 | 19.5 MB/s |
| 4K at 120 fps | 0.4 | 39 MB/s |

The densest code here carries about 0.31 useful bits per camera pixel, because a cell needs about 2.4 pixels in each direction to survive the lens and the sensor's colour pattern. The right-hand column assumes 4K cameras could read cells that small, which failed in simulation. A different kind of code, such as QR or more colours, doesn't change the number of pixels the camera delivers. The other published phone systems found are all below 2 MB/s.

At 50 MB/s the data has to travel another way, such as a cable or a direct network connection between the two devices.

## The design chosen, and why

| Idea | Why it helps |
|---|---|
| Colour cells instead of a QR code | 3 bits per cell instead of 1, and up to 292,000 cells instead of 31,000 |
| Reading green, then red, then blue, and removing each one before the next | Phone cameras store colour at half resolution and smooth it. Once green is known exactly, red and blue can be read from the sharp brightness signal too. In simulation this lets cells shrink from about 3.5 to 2.4 camera pixels |
| Filters learned from known cells in every picture | The decoder adapts to the lens, blur, sharpening and colour of the camera in front of it |
| Error correction that uses confidence (LDPC) | Copes with about 3% wrong bits. A typical Reed-Solomon code of the same size copes with about 1% |
| Many small independent tiles | A blurred corner or a half-changed picture loses only the tiles it touches |
| Repair symbols across the whole file | Any lost piece is replaced by any later piece. No looping, no feedback |
| Data kept on disk, not in memory | Removes the 64 MB limit |

**Tried or considered, and left out:** 4K density at 2.4 pixels per cell (fails in simulation because of the sensor's colour pattern), 16 or more colours (too close together for a phone camera), and subtracting the old frame from blended pictures. The last one could add 15 to 30% and is the best next step for speed.

## What it would take to reach 5 to 10 GB in minutes

1. A native app on both sides, for 4K at 60 or 120 fps and full control of exposure.
2. A 4K sender screen at 120 Hz.
3. Decoding on the graphics chip.
4. Even then, 5 GB in 10 minutes needs almost every 4K, 60 fps picture to be read perfectly.

Beyond phones, a company called XDC has shown a special microLED display that flashes up to a million frames a second to a high-speed camera, and suggests it could reach 1 Tbit/s one day. It gives no achieved speed ([Tom's Hardware](https://www.tomshardware.com/networking/new-display-hits-1-million-fps-but-its-not-for-gaming-display-and-high-speed-camera-could-enable-1-terabit-per-second-communication-speeds-beating-current-network-interfaces)).

## Without Wi-Fi or Bluetooth, a cable already does it

A plain USB 2 cable moved 590 MB in 10 seconds in a test with an iPhone 15 Pro Max, about 59 MB/s ([ITmedia](https://www.itmedia.co.jp/mobile/spv/2310/06/news055.html)). At that speed 10 GB takes about 3 minutes. For files of several GB, use a cable. Light is the better choice when nothing can be plugged in or connected.

## What could not be checked

- A paper on free-space communication between a high-density display panel and a camera (PMC13378358) could not be opened, so it is not used here.
- Lumen Code was read but not run, so there is no side-by-side test with it.
- Speeds in the first table come from each project's own reports, under different conditions.
