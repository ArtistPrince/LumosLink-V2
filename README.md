# LumosLink

**Transfer files with light.** One screen plays a file as moving colour codes, and another device's camera reads them. No Wi-Fi, Bluetooth, pairing or account.

**Try it: [lumoslink.vercel.app](https://lumoslink.vercel.app)** (open it on both devices; this site still runs version 1)

- **Works offline.** Open it once with internet and it stays on the device.
- **No fixed file size limit.** The previous version stopped at 64 MB.
- **Checked.** Every finished file is compared with its SHA-256 before you save it.
- **Nothing to install or build.** Plain JavaScript and a 73 KB WebAssembly codec, with no packages.

![The Receive page during and after a simulated transfer](docs/pictures/result-transfer.png)

> [!IMPORTANT]
> All LumosLink speeds on this page come from a **simulation** of a screen and a phone camera. They have not been measured on real phones yet. The app has a built-in speed test so you can measure your own devices.

## How to use it

1. Open **[Send](https://lumoslink.vercel.app/send/)** on a laptop or monitor, with brightness at full.
2. Open **[Receive](https://lumoslink.vercel.app/receive/)** on a phone and press **Start camera**.
3. On the sender, pick a **Speed**, then choose a file or paste some text. It starts playing straight away. **Steady** suits most cameras; **Fast** and **Fastest** need a sharp camera held still.
4. Hold the phone sideways, fill its picture with the code, and keep it still until it says **Done**.

You can join late, look away or come back: any missed piece is replaced by a later one.

To find the best setting for your devices, open **Send → Speed test** while the phone is on **Receive**. The phone lists the speed of each setting and marks the fastest. If a transfer is slow, see [setup and testing](docs/setup.md#if-it-is-slow).

> [!WARNING]
> - **Flashing light:** the code changes colour many times a second. Don't look at it if flashing light affects you.
> - **Not encrypted:** any camera that can see the sending screen can read the file.

## New in version 2: the fastest path, picked automatically

The light starts straight away and also carries an introduction. If the two devices can reach each other, the file moves to a direct WebRTC connection. If they can't, or it drops, the light finishes the job and keeps what already arrived.

1. Same Wi-Fi, or one device joined to the other's hotspot
2. Across the internet, when both networks allow a direct connection
3. Light only

The network path needs the small mailbox in `serve.mjs`, which passes one encrypted answer back to the sender. A static host has no mailbox, so there the app uses light only. The mailbox never gets the file. A public STUN server (Cloudflare) is asked for each device's own address. **Send → Fine-tune → Network** turns all of this off.

In a test with two browsers on one computer, the bare connection moved 13 MB/s and the full pages 4.3 MB/s. It has not been tried between real phones or over real Wi-Fi. To repeat it: `node bench/direct/run.mjs` and `node bench/direct/pages.mjs network` (or `light`, `drop`).

## Results

| Simulated setup | Speed | In 10 min | 1 GB takes |
|---|---|---|---|
| Original app, 30 fps camera | 58 KB/s | 35 MB | 4.8 hours (for comparison: its limit is 64 MB) |
| **Default setting**, 1080p camera, sender 20 fps | 0.63 MB/s | 359 MB | 28 min |
| Densest 1080p setting, 30 fps camera, sender 20 fps | 1.60 MB/s | 913 MB | 11 min |
| Densest 1080p setting, 30 fps camera, sender 30 fps | 1.96 MB/s | 1.12 GB | 9 min |
| Densest 1080p setting, 60 fps camera, sender 60 fps | 3.31 MB/s | 1.89 GB | 5 min |
| 4K camera at 30 fps, sender 30 fps (assumed optics) | 3.84 MB/s | 2.19 GB | 5 min |

In the same simulated conditions that is about 34 times the original app with a 30 fps camera, and about 38 times at 60 fps.

![Speed of the original and new versions in simulation](docs/pictures/result-speed.png)

- **Whole app:** a 4.78 MB picture went through the real send and receive pages with a simulated camera in 2.4 seconds, and arrived identical.
- **Large files:** 1 GB and 10 GB files were rebuilt correctly with one packet in five thrown away. That check covers the file handling, not the camera.
- **Harder conditions:** blur, low light and cameras that smooth colour reduce the speed. No wrong data was accepted in any run.

Full tables and how the simulation works: [results](docs/results.md).

## How it works

```mermaid
flowchart LR
  A[File] --> B[Packets and<br>repair packets]
  B --> C[Error correction]
  C --> D[Grid of cells<br>in 8 colours]
  D -. light .-> E[Camera picture]
  E --> F[Find corners<br>and markers]
  F --> G[Read green,<br>then red, then blue]
  G --> H[Repair losses,<br>check SHA-256]
  H --> I[File]
```

| Idea | Why it helps |
|---|---|
| Colour cells instead of a QR code | 3 bits per cell instead of 1, and far more cells in each picture |
| Green first, then red, then blue | Phone cameras blur colour more than brightness. Removing each known layer makes the next one readable |
| Learning from known cells in every picture | The decoder adapts to the lens, blur and colour of the camera in front of it |
| LDPC error correction that uses confidence | Copes with about 3% wrong bits, against about 1% for a typical Reed-Solomon code of the same size |
| Small independent tiles | A blurred corner loses only the tiles it touches |
| Repair packets across the whole file | No looping and no signal back to the sender |
| Large files kept in browser storage, not memory | Removes the 64 MB limit |

More detail: [architecture](docs/architecture.md).

## What light can and can't do

The camera sets the ceiling: pictures a second × cells × bits per cell × what is left after error correction. For a 1080p camera at 30 fps that is about 2.4 MB/s with this design.

Hundreds of megabytes in 5 to 10 minutes is a realistic goal for the web app. Sending 5 to 10 GB in that time would need 8 to 33 MB/s, which is out of reach today for a web page and a phone camera. For files of several GB, use a cable. The published measurements and sources behind this are in [research](docs/research.md).

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or newer. There is no `npm install` step.

```bash
git clone https://github.com/ArtistPrince/LumosLink-V2.git
cd LumosLink-V2
node serve.mjs   # http://localhost:8080
npm test         # 27 tests
```

If `openssl` is installed, the server also prints an `https` address for phones on the same network. Cameras only open on `https` pages or `localhost`.

To host your own copy, serve this folder from any static `https` host. [`vercel.json`](vercel.json) is set up for Vercel; the steps are in [setup](docs/setup.md).

## Project layout

| Path | What is in it |
|---|---|
| `index.html`, `send/`, `receive/` | The three pages |
| `app/` | Page scripts, background workers, styles and the compiled codec |
| `codec/` | The codec in C. `npm run build:codec` rebuilds it with clang |
| `tests/` | Automatic tests |
| `bench/` | The screen and camera simulation, with raw results |
| `docs/` | Setup, results, research and architecture |
| `sw.js` | Keeps the app on the device. Change `VERSION` when an app file changes |

## Status

The codec, file handling and pages are covered by automatic tests and simulation. Real phones and cameras are still to be tested. The parts most likely to need a fix are camera start-up, exposure control and private file storage on particular phones. If you try it, a [bug report](https://github.com/ArtistPrince/LumosLink-V2/issues/new/choose) with your devices and speed test results is very useful.

## Credits

Built by Priyansh Singh. LumosLink is based on [Decimen Optical Transfer](https://github.com/bashalarmistalt/decimen-optical-transfer) v0.3.0 by Evan Crawley, MIT licence. The logo and the idea of the app come from that version. The colour code, decoder, file handling and pages here are new.

Ideas were also learned from published work by [Lumen Code](https://github.com/mondaylabsltd/lumen-code) and [libcimbar](https://github.com/sz3/libcimbar). No code from them is included.

## Licence

MIT, © 2026 Priyansh Singh and © 2026 Evan Crawley. See [LICENSE](LICENSE).
