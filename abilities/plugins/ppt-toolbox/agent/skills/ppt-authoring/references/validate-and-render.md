# Validate and visually render

Always run the validator after any write; render when LibreOffice is available.

```bash
python3 "$SKILL_DIR/scripts/ppt_validate.py" out.pptx            # exit 0 = OK
python3 "$SKILL_DIR/scripts/ppt_validate.py" out.pptx --json     # machine-readable report
python3 "$SKILL_DIR/scripts/ppt_render.py" out.pptx --out render --dpi 120
python3 "$SKILL_DIR/scripts/ppt_render.py" out.pptx --out render --slides 1,3-5 --keep-pdf
```

- `ppt_render.py` needs LibreOffice (`soffice`) and `pdftoppm` (poppler) or `mutool`. If missing, skip rendering and say so; do not claim visual verification.
- **Look at the rendered PNGs** (use the image view tool): check font fallback/CJK glyphs, text overflow, image crops, overlapping shapes, chart labels and margins.
- `ppt_validate.py` checks: required parts, all XML parseable, relationship targets exist, slide child order (`cSld`, `clrMapOvr`, `transition`, `timing`, `extLst`), unique shape ids, animation targets exist, unique timing ids.
- Validation warnings (not errors): slide count mismatch between `presentation.xml` and `ppt/slides/` — investigate before delivery.
- Do not run `ppt_animations.py --clear` to "fix" validation errors unless the user wants animations removed.
