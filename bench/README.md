# Test bench

Everything here is a simulation. It makes pictures of the code, films them with a computer model of a phone camera, and runs the real decoder on them.

```bash
pip install numpy scipy opencv-python-headless zxing-cpp
gcc -O3 -march=native -fopenmp -shared -fPIC -o sim.so sim.c -lm
bash ../codec/build.sh native
python3 run.py "dict(fill=.94,txfps=30,capfps=30,ncap=30)"   # new version
python3 base.py "dict(txfps=30,capfps=30,secs=1.0)"          # original app's QR settings
bash suite.sh                                                # every case, into results.txt
node big.mjs 1 .2                                            # a 1 GB file with 20% of packets lost, no pictures
node firstlook.mjs 6 4 3 45                                  # is the code found on the first look, whatever the data is
```

- `sim.c`, `simlib.py`: the screen and camera model. The settings are in `CAM`.
- `calib.py`: tunes blur and colour smoothing with a plain nearest-colour reader.
- `sic.py`, `sic2.py`: how much each colour layer carries when read one after another.
- `base.py` uses zxing-cpp, the same decoder family as the original app, with 2,946 bytes per code instead of 2,953 because of how the Python version makes codes. It counts 15% extra for the original's repair code, as its documentation does.
