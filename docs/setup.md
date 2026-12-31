# Setup and testing

There is nothing to install or build. The folder is a finished website.

## Put it on the internet once (best for phones)

Phone cameras only open on `https` pages. Any free static host works. With Vercel, from the repository folder:

1. Run `npx vercel login` and sign in.
2. Run `npx vercel --prod`. `vercel.json` already says there is nothing to install or build.
3. If you change a file the app loads, also change `VERSION` in `sw.js`, or devices keep the old copy.
4. Open the page once on each device. It then says **Saved on this device**, and opens without internet from then on. **Add to Home Screen** makes it look like an app.

The internet is used only to load the page. The file itself never goes over a network.

## Run it on your own computer

```bash
node serve.mjs
```

Open `http://localhost:8080` on the computer. For a phone on the same network, use the `https` address it prints and accept the warning once. This way of opening it on a phone doesn't work offline, because browsers don't save pages with a home-made certificate.

## Test the real speed on two devices (3 minutes)

1. **Sender:** a laptop or monitor, brightness at full. Open **Send**, then **Speed test**.
2. **Receiver:** a phone. Open **Receive** and press **Start camera**.
3. Hold the phone sideways and fill its picture with the code. Lean it on something so it doesn't move.
4. Press **Start speed test** on the sender. It plays each setting for 8 seconds.
5. The phone lists the speed of every setting and marks the fastest one. Choose that setting on the sender from now on.

Then send a real file of about 50 MB and note the speed on the last screen.

## If it is slow

| What you see | What to do |
|---|---|
| "Move closer" | Fill the picture with the code |
| "Hard to read" | Choose a lower **Density**, or 15 or 20 frames a second |
| Many frames caught mid-change | Fewer frames a second on the sender: 20 for a 30 fps camera |
| Phone to phone is slow | The screen is too small to fill the picture at the closest focus distance. Send from a laptop, or try **Picture: 4K** on the receiver |
| iPhone | Safari gives about 30 pictures a second at 1080p. Start with 20 frames a second on the sender |
| Several GB | Expect hours. Use a cable |

## Turn it into an app later

The same folder can be wrapped with Capacitor, for example. A native camera layer is what unlocks more speed: 60 or 120 pictures a second and short exposure on iPhones. The codec in `codec/` is plain C and can be compiled straight into an Android or iOS app.
