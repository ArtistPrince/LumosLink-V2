# LumosLink V2

**Scan a code. The file is there.** Send a file straight from one device to another over the internet or your own Wi-Fi. With no internet, the screen plays the file as light and the other camera reads it.

### **[Open LumosLink V2: lumoslink-v2.vercel.app](https://lumoslink-v2.vercel.app)**

[![Watch the 48 second demo](demo-poster.jpg)](https://lumoslink-v2.vercel.app/demo.mp4)

*[Watch the demo with sound](https://lumoslink-v2.vercel.app/demo.mp4) (48 seconds)*

> This is version 2, a separate project. [Version 1](https://github.com/ArtistPrince/LumosLink) sends by light only and stays at [lumoslink.vercel.app](https://lumoslink.vercel.app).

## What it does

- **One scan.** The sender shows an ordinary QR code and a link. Any phone camera opens it.
- **Straight across.** The file goes from device to device over an encrypted connection. It is never stored on a server.
- **Switches by itself.** If the connection fails or goes quiet for 12 seconds, light takes over and keeps what already arrived.
- **Checked.** Every file is compared with its SHA-256 before you save it.
- **No account, nothing to install.** The page also opens offline after the first visit.

![Choosing a file, then the QR code and link](docs/pictures/v2-pair.png)

## How to use it

1. On the sending device, open **[Send](https://lumoslink-v2.vercel.app/send/)** and choose a file, or paste text.
2. On the other device, scan the QR code with the normal camera app, or open the link.
3. Keep both pages open until the receiver says **Done**, then save the file.

**No internet?** The sender starts the light by itself. On the other device open **[Receive](https://lumoslink-v2.vercel.app/receive/)**, press **Start camera**, and fill the picture with the coloured code. Both devices need to have opened the page once before.

![Receiving by network, receiving by light, and done](docs/pictures/v2-receive.png)

## Choose how to send

Under **Send by** on the Send page:

- **Automatic:** internet or Wi-Fi, whichever is shorter, then light if both fail.
- **Wi-Fi or hotspot:** the file stays on your own network and never goes over the internet. Type your hotspot's name and password to get a second QR code that joins the other phone to it. You still turn the hotspot on yourself, and both devices need internet for a moment to find each other.
- **Light:** no network at all, just a screen and a camera.

## Which way a file goes

| Way | When it is used | What to know |
|---|---|---|
| **Same Wi-Fi or hotspot** | Both devices are on it | The file stays on your network. Internet is only needed to connect |
| **Internet** | The devices are on different networks | Some mobile and office networks block direct connections |
| **Light** | No internet, or a connection fails | Slower, and the two devices must face each other |

The first two are picked automatically, shortest route first.

```mermaid
flowchart LR
  S[Sender] -- "QR code or link" --> R[Receiver]
  S <-. "short encrypted hello" .-> M[(Mailbox)]
  M <-.-> R
  S == "file, direct and encrypted" ==> R
  S -. "light, if the connection fails" .-> R
```

> [!WARNING]
> - **Flashing light:** the coloured code changes many times a second. Don't look at it if flashing light affects you.
> - **Light is not encrypted:** any camera that can see the coloured code can read the file.
> - **The link is the key:** anyone who opens it while you are sending can receive the file.

## How fast is Lumos?

| Way | Speed | Where the number comes from |
|---|---|---|
| **Hotspot or Wi-Fi** | about 4 MB/s | Two browsers on one computer. A real hotspot or Wi-Fi may be slower |
| **Internet** | 2.5 MB/s with a 20 Mbit/s upload | An example. The sender's upload speed usually sets the pace |
| **Light, Steady** | 0.63 MB/s | Simulation |
| **Light, Fast** | 1.29 MB/s | Simulation |
| **Light, Fastest** | 1.96 MB/s | Simulation |

**By light**, from a simulation of a screen and a phone camera:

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

Full tables and how the simulation works: [results](docs/results.md). Why light has a ceiling: [research](docs/research.md).

> [!IMPORTANT]
> Nothing here has been measured on real phones yet. The Send page has a speed test for the light on your own devices.

## How it works

**The network path**
- The QR code holds a one-time secret. Both devices turn it into the same key.
- They swap two short notes, encrypted with that key, through a small mailbox. The mailbox deletes a note once it is read, or after two minutes.
- WebRTC then connects them directly. A public STUN server (Cloudflare) tells each device its own address and never sees the file.
- There is no relay server. When a network blocks direct connections, light is the way through.

**The light path**

| Idea | Why it helps |
|---|---|
| Colour cells instead of a QR code | 3 bits per cell instead of 1, and far more cells in each picture |
| Green first, then red, then blue | Phone cameras blur colour more than brightness. Removing each known layer makes the next one readable |
| Learning from known cells in every picture | The decoder adapts to the lens, blur and colour of the camera in front of it |
| LDPC error correction that uses confidence | Copes with about 3% wrong bits, against about 1% for a typical Reed-Solomon code of the same size |
| Small independent tiles | A blurred corner loses only the tiles it touches |
| Repair packets across the whole file | No looping and no signal back to the sender |
| Large files kept in browser storage, not memory | Removes the 64 MB limit |

Both paths carry the same packets, which is why one can finish what the other started. More detail: [architecture](docs/architecture.md).

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or newer. The app itself has no packages to install.

```bash
git clone https://github.com/ArtistPrince/LumosLink-V2.git
cd LumosLink-V2
node serve.mjs   # http://localhost:8080, mailbox included
npm test         # 30 tests
```

To test whole transfers in two real browsers (needs Chrome):

```bash
node bench/direct/pages.mjs link   # or wifi, linkdrop, stall, network, light, drop
```

To host it, deploy the folder to Vercel. [`vercel.json`](vercel.json) sets up the pages and the mailbox in `api/`. On a plain static host the app still works, by light only.

## Project layout

| Path | What is in it |
|---|---|
| `index.html`, `send/`, `receive/` | The three pages |
| `app/link.js`, `app/qr.js` | The network path and the QR code |
| `app/` | Everything else the pages use, and the compiled light codec |
| `api/link.js` | The online mailbox |
| `codec/` | The light codec in C |
| `tests/`, `bench/` | Automatic tests, browser tests and the light simulation |
| `docs/` | Setup, results, research and architecture |

## Not done yet

- **Real phones.** Transfers are tested between desktop browsers only.
- **Turning a hotspot on from the app.** A web page can't do this. It needs Android and iPhone apps. Until then, turn the hotspot on yourself and join it from the other device.
- **A relay** for networks that block direct connections.

If you try it, a [bug report](https://github.com/ArtistPrince/LumosLink-V2/issues/new/choose) with your devices is very useful.

## Credits

Built by Priyansh Singh. LumosLink is based on [Decimen Optical Transfer](https://github.com/bashalarmistalt/decimen-optical-transfer) v0.3.0 by Evan Crawley, MIT licence. The logo and the idea of the app come from that version. The colour code, decoder, file handling and pages here are new.

Ideas were also learned from published work by [Lumen Code](https://github.com/mondaylabsltd/lumen-code) and [libcimbar](https://github.com/sz3/libcimbar). No code from them is included.

## Licence

MIT, © 2026 Priyansh Singh and © 2026 Evan Crawley. See [LICENSE](LICENSE).
