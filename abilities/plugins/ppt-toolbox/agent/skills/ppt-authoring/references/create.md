# Create a deck with ppt_lib

Write a small `build.py` in the project working directory and run:
`python3 "$SKILL_DIR/scripts/ppt_run.py" build.py`

All coordinates are **inches** (`13.333 × 7.5` = 16:9, `10 × 7.5` = 4:3). Colors are 6-digit hex strings.

```python
from ppt_lib import *

prs = new_deck(13.333, 7.5)                     # 16:9; new_deck(10, 7.5) for 4:3
slide = blank_slide(prs)
set_background(slide, color="FFFFFF", image="assets/bg.png", opacity=0.15, fit="cover")

add_text(
    slide, "季度复盘", x=0.8, y=1.2, w=11.5, h=1.2,
    font_size=44, font_name="Microsoft YaHei", color="1F2937", bold=True,
)
add_text(
    slide, x=0.8, y=2.7, w=11.5, h=0.8,
    runs=[
        {"text": "2026 Q4 ", "bold": True, "color": "1F2937"},
        {"text": "产品与增长", "font_size": 16, "color": "6B7280"},
    ],
)
add_image(slide, "assets/photo.png", 8.6, 1.0, 3.8, 4.8, fit="cover", rounded=True, alt="产品现场")
add_shape(slide, "roundRect", x=0.8, y=6.1, w=11.5, h=0.06, fill="D22645")
add_line(slide, 0.8, 5.6, 6.0, 5.6, color="D22645", width=2, end_arrow="triangle")
add_table(
    slide, ["指标", "本季", "上季"], [["MAU", "12.4万", "10.1万"], ["留存", "38%", "34%"]],
    x=0.8, y=3.8, w=7.2, h=1.6, header_fill="1F3A5F", zebra="F3F4F6",
)
add_notes(slide, "开场：先讲结论，再讲数据。")

chart_slide = blank_slide(prs)
add_chart(
    chart_slide, "bar", categories=["Q1", "Q2", "Q3"],
    series=[{"name": "销量", "values": [12, 18, 9]}],
    x=0.9, y=1.3, w=11.5, h=5.2,
    colors=["0F6E8C", "38BDF8"], show_values=True, title="季度销量",
)
add_notes(chart_slide, "来源：内部报表。")

save(prs, "quarterly-review.pptx")
```

Then run:
```bash
python3 "$SKILL_DIR/scripts/ppt_validate.py" quarterly-review.pptx
python3 "$SKILL_DIR/scripts/ppt_render.py" quarterly-review.pptx --out render   # look at PNGs
```

## API quick reference

- `new_deck(width=13.333, height=7.5)` → `Presentation`
- `blank_slide(prs)` → blank slide
- `set_background(slide, color=None, image=None, opacity=1.0, fit="cover")`
- `add_text(slide, text=None, runs=None, x, y, w, h, font_size=18, font_name="Arial", color="111111", bold=False, italic=False, underline=False, align="left", valign="top", fill=None, fill_transparency=0, line=None, line_width=1, margin=0.05, line_spacing=None, hyperlink=None)`
  - `text` supports `\n` for paragraphs; `runs=[{text, bold?, italic?, underline?, color?, font_size?, font_name?, hyperlink?}]` for one rich paragraph.
- `add_image(slide, path, x, y, w, h, fit="contain", alt=None, hyperlink=None, opacity=1.0, rounded=False)`
  - `fit="cover"` crops to fill the box without distortion; `fit="contain"` letterboxes inside the box.
- `add_shape(slide, shape_name="rect", x, y, w, h, fill=None, line=None, line_width=1, transparency=0, rotation=0, shadow={"color":"000000","opacity":0.35,"blur":6,"angle":45,"offset":4}, hyperlink=None, text=None, text_color=None, font_size=None)`
  - Shape names: `rect`, `roundRect`, `ellipse`, `triangle`, `diamond`, `chevron`, `rightArrow`, `leftArrow`, `upArrow`, `downArrow`, `star5`, `cloud`, `heart`, `callout1`, `hexagon`, `pentagon`, `octagon`, `frame`, `funnel`, `gear6`, … (see `SHAPES` in `ppt_lib.py`).
- `add_line(slide, x1, y1, x2, y2, color, width=1.5, dash=None, begin_arrow=None, end_arrow=None, transparency=0)`
  - Arrow values: `none`, `arrow`, `diamond`, `oval`, `stealth`, `triangle`.
- `add_table(slide, columns, rows, x, y, w, h, font_size=12, header_font_size=None, header_fill="1F3A5F", header_color="FFFFFF", body_color="111111", zebra=None, col_widths=None)`
- `add_chart(slide, kind="bar", categories=[...], series=[{"name": "...", "values": [...]}], x, y, w, h, colors=None, legend=True, legend_pos="b", show_values=False, title=None)`
  - Kinds: `bar`, `stackedBar`, `line`, `pie`, `doughnut`, `area`, `radar`.
- `add_notes(slide, text)`, `delete_slide(prs, index)`, `move_slide(prs, old_index, new_index)`, `save(prs, path)`

## Beyond the helpers

`add_text` / `add_shape` / `add_image` / `add_chart` / `add_table` return real python-pptx objects. For anything not wrapped (connectors, SmartArt-like groups, media, exact XML tweaks), use python-pptx or edit the returned `_element` directly; `ppt_lib` does not limit you.
