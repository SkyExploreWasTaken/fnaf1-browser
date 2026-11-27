# FNAF 1 – browser port (unofficial fan project)

Plays *Five Nights at Freddy's* in a browser, with game-speed controls. Nothing is hand-ported:
the game's own event lists are read from the decompiled project and run by a small Clickteam
Fusion event interpreter written in JavaScript (`web/js/fusion.js`).

**This repository contains no game content.** No images, sounds, or extracted game data are
included. You must supply them from your own legally owned copy of the game.

## Setup (bring your own game files)
Requires Python 3 and a modern browser.

1. Buy and install *Five Nights at Freddy's* on Steam.
2. Decompile your own copy with Nebula FD (a Clickteam Fusion decompiler; find the current release yourself). Point it at the game's exe. It produces `FiveNights-55.mfa` plus
   `Images\`, `Sounds\` and `Packed Data\` folders. Keep these in a separate folder.
3. Run the extractor, pointing at that folder:
   ```
   python tools/extract_mfa.py "C:\path\to\your\decompiled\FNAF1"
   ```
   (or set the `FNAF1_GAME_DIR` environment variable). It reads the folder without modifying it and
   fills `web/data/` (game.json, events.txt) and `web/assets/` (images, sounds). Both are git-ignored.
4. Launch: double-click `start-server.bat`, or run `python tools/serve.py 8765` and open
   http://localhost:8765/. The server binds to 127.0.0.1 only. Click the page once to start
   (browsers require a click before audio).

## Speed controls and hotkeys
- **Tab**: show/hide the speed panel. Slider 0.1x to 8x, presets 0.25 / 0.5 / 1 / 2 / 4.
- `[` / `]`: slower / faster (x1.25 per press). `\`: reset to 1x.
- `P`: pause/resume. `.` (or the button): step one 1/60 s tick while paused.

Game logic runs in fixed 1/60 s ticks, as Fusion does at 60 fps. Speed only changes how many ticks
run per real second, so timers, AI, the clock, power and animations all scale together. Audio
playback rate follows the speed.

Saves go to browser localStorage (keys `fnaf1web:freddy:freddy:*`). Hold Delete on the title
screen to wipe them, as in the original, or clear site data.
Debug URL flags: `?frame=N` starts at frame N (3 = office), `?mute=1` silences audio.

## Layout
- `tools/mfareader.py`: read-only MFA parser. `tools/extract_mfa.py`: dumps data and copies assets.
- `tools/eventnames.py`: readable event descriptions. `tools/serve.py`: local static server.
- `web/`: `index.html`, `js/fusion.js` (runtime), `js/main.js` (fixed-timestep loop), `js/overlay.js` (speed panel).

## Known inexact parts
- The Perspective extension's "Panorama" warp (office/camera curvature) is reimplemented from the
  extension data and is an approximation, not pixel-identical to the original.
- Only the parts of Fusion's runtime that this game uses are implemented; behavior elsewhere is untested.

## Disclaimer
*Five Nights at Freddy's* and all related characters, art, and audio belong to Scott Cawthon.
This is an unofficial fan project and is not affiliated with, endorsed by, or sponsored by
Scott Cawthon or Steel Wool Studios. The code here is MIT licensed (see `LICENSE`); that license
does not extend to any game content.
