# Edit an existing .pptx

Prefer surgical edits. There are two safe paths:

## A. Zero-loss OOXML edit (recommended when animations/media/layout must survive)

```bash
python3 "$SKILL_DIR/scripts/ppt_unpack.py" in.pptx work --force
# edit only the parts you need under work/ (usually ppt/slides/slideN.xml, ppt/media/, rels)
python3 "$SKILL_DIR/scripts/ppt_pack.py" work out.pptx
python3 "$SKILL_DIR/scripts/ppt_validate.py" out.pptx
```

Use `lxml.etree` with namespaces from `_ppt_common.py` (`SKILL_DIR` is the absolute path given in the skill prompt, not an environment variable — substitute it directly):
```python
import sys
sys.path.insert(0, r"<SKILL_DIR>/scripts")   # 替换成技能提示给出的绝对路径
from _ppt_common import parse_xml, serialize_xml, qn, ordered_slide_parts
# 用 ordered_slide_parts(entries) 取真实放映顺序；读取 work/ppt/slides/<name>，改 <a:t> 或插入元素后写回
```
- Keep `p:sld` children in order: `p:cSld`, `p:clrMapOvr`, `p:transition`, `p:timing`, `p:extLst`.
- Relationship targets are relative to the source part directory; add missing rels to `<part dir>/_rels/<name>.rels`.
- Never hand-edit binary media; replace files under `ppt/media/` and keep names/relationships consistent.

## B. Content edits with python-pptx

```python
from ppt_lib import *
prs = Presentation("in.pptx")          # open existing deck
for slide in prs.slides:
    for shape in slide.shapes:
        if shape.has_text_frame and "旧标题" in shape.text_frame.text:
            shape.text_frame.text = shape.text_frame.text.replace("旧标题", "新标题")
slide = prs.slides[1]
add_image(slide, "assets/new.png", 8.5, 1.2, 4.0, 3.0, fit="cover", rounded=True)
add_notes(slide, "补充备注")
save(prs, "out.pptx")
```

- python-pptx 打开再另存通常保留母版、版式、图片与多数元素；对动画/切换/复杂媒体做关键编辑时优先走 A 路径。
- 不确定原文件有什么，先 `ppt_reader.py in.pptx --outline` / `--slide N` 再动手。
- 修改前保留原文件，输出写新文件名，验证通过后再替换；`.pptx` 被 PowerPoint 占用时先关闭再写。
