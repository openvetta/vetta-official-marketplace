# Slide transitions and entrance animations

`ppt_animations.py` edits slide XML in place by default (ZIP repack, all other parts preserved); pass `--out new.pptx` to write a separate file and keep the original.

```bash
# transition on all slides (write to a new file to keep the original)
python3 "$SKILL_DIR/scripts/ppt_animations.py" deck.pptx --transition fade --slides all --out deck-fade.pptx

# push transition + fade entrance animation for every shape on slides 1,3-5
python3 "$SKILL_DIR/scripts/ppt_animations.py" deck.pptx --out deck-animated.pptx \
  --transition push --direction l --animate fade --duration 500 --delay 100 --slides 1,3-5

# clear transition/timing on chosen slides
python3 "$SKILL_DIR/scripts/ppt_animations.py" deck.pptx --clear --slides 2

# remove only animation on all slides
python3 "$SKILL_DIR/scripts/ppt_animations.py" deck.pptx --animate none --slides all
```

- Transitions: `fade`, `push`, `wipe`, `dissolve`, `cut`, `cover`, `none`; `--direction l|u|r|d` applies to push/wipe/cover.
- Entrance animation: `fade`, `appear`, `wipe-up`, `none`. Generated as one click-triggered effect per top-level shape on the selected slides (`p:timing` with `presetClass="entr"`, `animEffect transition="in"`).
- Timing/ids are generated per slide; `ppt_validate.py` checks XML and target shape ids.
- After running, read back with `ppt_reader.py deck.pptx --outline` (shows `t:<transition>` / `anim:<count>`), validate, and render if needed.
- Playback (typewriter vs smooth, WPS/Keynote differences) must be confirmed in PowerPoint/WPS; if a client ignores an effect, remove it or adjust `--duration/--delay`.
- Need something beyond these effects (morph, motion paths, emphasis exits, per-shape timing)? Edit `timing` XML directly with `ppt_unpack`/`ppt_pack`; `ppt_animations.py` shows the minimal structure.
