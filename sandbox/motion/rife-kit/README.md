# Practical-RIFE kit: smooth jerky AI clips (MIT, model v4.26)

Turns a 16 fps clip into 32/64 fps by drawing in-between frames. Tested 28 Dec 2026 on two robot fight clips; joe: "not bad at all".

## Use
    python smooth.py input.mp4 output.mp4 4     # 4 = 4x the frames (16 -> 64 fps); 2 = 16 -> 32
- Needs: Python with torch, numpy; ffmpeg and ffprobe on PATH. Uses the graphics card if torch sees one, otherwise the processor.
- Speed: about 1.5 min per 29-frame 1080x1872 clip on 4 cloud CPU cores; seconds on a GPU.
- Video only: put the sound back afterwards (ffmpeg -i output.mp4 -i input.mp4 -map 0:v -map 1:a? -c copy).
- Flow is worked out at half size (scale 0.5), good for 1080p; images are padded to 128.
- Feed it the clip BEFORE any frame duplication or speed change (e.g. the raw 16 fps Wan output). A clip already converted 16->24 fps by repeating frames will stutter; smooth first, then cut.
- Fast legs can show a faint ghost on in-between frames; check a few stills.

## Files
- smooth.py: the runner (Claude-written).
- train_log/: model v4.26 (weights from huggingface.co/hzwer/RIFE, RIFEv4.26_0921.zip). Training-only loss imports are switched off in RIFE_HDv3.py.
- model/: helper code from github.com/hzwer/Practical-RIFE. LICENSE-Practical-RIFE: MIT.
