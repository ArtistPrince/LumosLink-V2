# Results

**Everything on this page is simulated.** No physical phone, screen or camera was available. Computer-made pictures of the moving code went through a model of a screen and a phone camera, and the app's real decoder read them. Treat the numbers as a guide to what the design can do, not as the speed of your phone. Your own speed is one test away: see [setup](setup.md).

## Speed and how much fits

| Setup | Speed | In 5 min | In 10 min | 1 GB | 5 GB | 10 GB |
|---|---|---|---|---|---|---|
| Original app, 1080p-class camera at 30 fps | 58 KB/s | 17 MB | 35 MB | 4.8 hours | not possible | not possible |
| Original app, camera at 60 fps | 87 KB/s | 26 MB | 52 MB | 3.2 hours | not possible | not possible |
| New, default setting (484 × 244 cells, 20 fps) | 0.63 MB/s | 179 MB | 359 MB | 28 min | 2.3 hours | 4.6 hours |
| New, 1080p at 30 fps, sender 20 fps | 1.60 MB/s | 457 MB | 913 MB | 11 min | 55 min | 1.8 hours |
| New, 1080p at 30 fps, sender 30 fps | 1.96 MB/s | 561 MB | 1.12 GB | 9 min | 45 min | 89 min |
| New, 1080p at 60 fps, sender 60 fps | 3.31 MB/s | 945 MB | 1.89 GB | 5 min | 26 min | 53 min |
| New, 4K at 30 fps, sender 30 fps (assumed optics) | 3.84 MB/s | 1.10 GB | 2.19 GB | 5 min | 23 min | 46 min |

The original app stops at 64 MB per file, so its 1 GB time is only for comparison. For the new version, amounts and times include the 5% extra that large files need. Speeds are averages over every possible timing between screen and camera. With lucky timing the original app reaches 153 KB/s in the same simulation, close to the 128 to 130 KB/s its own documentation claims on phones, which is a sign that the simulation is in the right range.

In the same conditions the new version is about 34 times faster than the original with a 30 fps camera, and about 38 times faster at 60 fps.

![Speed of the original and new versions, simulated](pictures/result-speed.png)

## Highest rate reached

- **1080p camera:** 3.31 MB/s, at 60 fps on both sides.
- **4K camera:** 3.84 MB/s at 30 fps. At 60 fps the simulation gives 6.77 MB/s, but I found no phone browser that delivers 4K at 60 fps, and the decoder would need a native app.

## A whole file through the whole app

A 4.78 MB picture was chosen in the real send page, played, filmed by the simulated camera at 1080p and 30 fps, and read by the real receive page. It took 2.4 seconds, 2.02 MB/s, and the received file is identical to the original.

The pages ran in a page emulator, not a browser, so the screen pictures come from the app's own page as it stood during that run, drawn by a document renderer, with the settings panels left out.

![A file sent and received by the app, simulated camera](pictures/result-transfer.png)

## Large files

A **1 GB** and a **10 GB** file of random data were cut into packets by the real sender code. One packet in five was thrown away, and the real receiver code rebuilt both files. Both came out identical and passed the SHA-256 check. They needed 5% more packets than the theoretical minimum. Memory use stayed at about 290 MB and 830 MB for sender and receiver together.

This check skipped the pictures and used ordinary files in place of the browser's private storage. It shows that the file handling copes with 10 GB, not that 10 GB is quick to send.

## Less friendly conditions

| Condition (1080p at 30 fps, sender 20 fps) | Speed | Share of data read |
|---|---|---|
| Density Fast, good conditions | 1.29 MB/s | 100% |
| Lens 30% blurrier, density Fast | 0.86 MB/s | 67% |
| Four times less light, density Fast | 0.87 MB/s | 68% |
| Exposure of 16 ms, density Fast | 1.29 MB/s | 100% |
| Camera that smooths colour heavily, density Fast | 0.42 MB/s | 32% |
| The same camera, density Standard | 0.62 MB/s | 98% |
| Code fills only 60% of the picture, density Standard | 0.57 MB/s | 91% |
| Tilted view, density Standard | 0.63 MB/s | 100% |

No wrong data was accepted in any run.

The simulated speeds were measured again with the final version of the decoder. All came within 2% of the tables.

## Finding the code

The data can imitate a corner pattern by chance, so the first look at a code was tried on 12,420 random pictures in eight grid layouts, without camera effects. The code was found and every tile was read each time.

## How the simulation works

- **Screen:** 60 Hz, drawn from top to bottom, with an LCD that takes a few milliseconds to change (time constant 2.5 ms).
- **Camera:** rows read one after another over 12 ms, exposure 1 ms unless stated, perspective, 2% lens distortion, vignetting, blur, light spill, colour crosstalk between sensor filters, Bayer pattern, shot and read noise, colour balance error, tone curve, sharpening, smoothed colour, and half-resolution colour as in real camera streams. Small hand movement is included.
- **Tuning:** blur and colour smoothing were set so that a plain nearest-colour reader makes about as many errors as published tests on an iPhone 15 Pro imply (see [research](research.md)). Lens blur 0.9 pixels, colour smoothing 1.6 pixels, 1,200 electrons at white.
- **4K:** no published data was found to tune it, so the 4K values are assumptions: blur 1.0 pixel, half the light per pixel, no oversampling.
- **Not modelled:** autofocus hunting, moiré between screen and sensor pixels, reflections, fingerprints on the lens, heat, and browsers that drop frames.

The code is in `bench/`, with the raw output in `bench/results.txt`.
