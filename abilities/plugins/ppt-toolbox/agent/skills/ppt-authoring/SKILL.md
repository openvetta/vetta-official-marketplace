---
name: ppt-authoring
description: Create, edit, inspect, animate and visually verify PowerPoint (.pptx) files with a runnable Python toolchain (python-pptx + lxml + LibreOffice rendering). Use when the user asks for a presentation/PPT/deck, wants to change slides, insert images/shapes/charts/tables, add slide transitions or entrance animations, or check a deck's visuals. Not for Word, Excel or PDF files.
---

# PPT Toolkit

一个可运行的 PowerPoint 工具链：新建用 `python-pptx`，结构检查/动画/零损失编辑走 OOXML，
渲染 PNG 自查视觉效果。不要凭记忆写不熟悉的 API；先跑 doctor，再按任务路由读一份 reference。

**脚本目录**：`SKILL_DIR` 由系统给出；下面所有命令中的 `$SKILL_DIR` 请替换为实际绝对路径。
输出文件一律写到当前工作目录，不要把任何文件写进 `SKILL_DIR`。

## First call (once per session)

```bash
python3 "$SKILL_DIR/scripts/ppt_doctor.py"
# 缺依赖时：python3 "$SKILL_DIR/scripts/ppt_doctor.py" --install
```

`READY` 表示 `python-pptx`、`lxml`、`Pillow` 可用；LibreOffice/pdftoppm 用于渲染自查，缺失时仍可创建/编辑。

## Quick commands

```bash
python3 "$SKILL_DIR/scripts/ppt_reader.py in.pptx --outline      # 大纲；--slide N 看单页；--json 机器可读
python3 "$SKILL_DIR/scripts/ppt_unpack.py in.pptx work --force   # 解包 OOXML
python3 "$SKILL_DIR/scripts/ppt_pack.py work out.pptx            # 重新打包
python3 "$SKILL_DIR/scripts/ppt_validate.py out.pptx             # 结构/关系/顺序校验
python3 "$SKILL_DIR/scripts/ppt_render.py out.pptx --out render  # 转 PDF→PNG 视觉验收
python3 "$SKILL_DIR/scripts/ppt_animations.py out.pptx --transition fade --animate fade --slides all
```

## Task routing

| 目标 | 做法 | 参考 |
| --- | --- | --- |
| **新建演示文稿**（图片、形状、文字、表格、图表、备注） | 在工作目录写一个 `build.py`，`from ppt_lib import *`，用 `python3 "$SKILL_DIR/scripts/ppt_run.py" build.py` 运行 | `references/create.md` |
| **修改已有 .pptx**（保留原版式/动画/媒体） | `ppt_unpack` → 只改必要 XML/部件 → `ppt_pack`；或写脚本用 `Presentation()` 打开后改内容再另存 | `references/editing.md` |
| **切换动画 / 入场动画** | `ppt_animations.py` 直接改 slide XML 注入 `<p:transition>` / `<p:timing>` | `references/animations.md` |
| **检查结果** | 始终 `ppt_validate.py`；能渲染就 `ppt_render.py` 后自己看 PNG | `references/validate-and-render.md` |
| **故障排查** | 先 doctor；看 stderr 的 `ERROR:` | `references/troubleshooting.md` |

## Non-negotiable workflow

1. **READ first**：改已有文件先 `ppt_reader.py --outline`（必要时 `--slide N`），不要盲改。
2. **ACT**：新建用 `ppt_lib` 精简脚本；局部改动用解包/打包或 python-pptx；动画只用 `ppt_animations.py` 或等价的最小心智 XML。
3. **VERIFY**：
   - 每个输出都通过 `ppt_validate.py`；
   - 有 LibreOffice 时用 `ppt_render.py` 渲染 PNG 并实际查看版式/字体/溢出/图片是否正常；
   - 动画/切换报告修改了哪些页，并提醒用户在 PowerPoint/WPS 中最终确认播放效果。

## Core rules

- **不要重做到处都是截图**：文字、形状、表格、图表都是原生可编辑对象；图片用 `add_image(..., fit="cover"|"contain")`。
- **省 token**：只读需要的页（`--slide` / `--outline`），脚本写一次运行一次；修改已有文件不要整份重建。
- **视觉质量**：每页留白充足、对齐网格；图片用 cover/contain 避免拉伸；标题/正文层级清晰；形状/线条做装饰而非堆字；配色不超过 2 个主色 + 中性色。
- **CJK**：设置中文字体名（如 `Microsoft YaHei` / `思源黑体`）给中文 run；字号按 pt。
- **安全**：不要删除原始文件；输出写到新文件或先在副本上操作（`ppt_animations.py` 默认原地修改，可用 `--out` 写到新文件）。超链接只允许 `http(s)://` / `mailto:`，`ppt_lib` 会拒绝其他 scheme。
- **通用 escape hatch**：`ppt_lib` 返回的是 python-pptx 对象；任何 `ppt_lib` 没封装的能力，直接调用 python-pptx API 或改返回对象的 `_element` OOXML，无需等工具箱支持。

## Scripts

| 脚本 | 用途 |
| --- | --- |
| `ppt_doctor.py` | 依赖与渲染工具自检，`--install` 安装 Python 包 |
| `ppt_reader.py` | 读大纲/单页/备注/图片/动画标记（zip+XML，不破坏文件） |
| `ppt_unpack.py` / `ppt_pack.py` | 解包 / 重新打包 `.pptx`（路径安全、原子写） |
| `ppt_validate.py` | XML 可解析、关系可达、幻灯片子元素顺序、形状/动画 id 校验 |
| `ppt_render.py` | LibreOffice → PDF → PNG 渲染验收 |
| `ppt_animations.py` | 注入/清除切换动画与基础入场动画（`fade`/`appear`/`wipe-up`） |
| `ppt_lib.py` | 创建/编辑辅助库：图片适配/透明度/圆角/阴影、形状、线条、富文本、表格、图表、备注、删/移页 |
| `ppt_run.py` | 运行使用 `ppt_lib` 的构建脚本（自动设置 sys.path） |

## Boundaries

- 音频/视频、SmartArt、Morph 切换等未被 `ppt_animations.py` 封装的能力：可以用 `unpack/pack` 直接编辑 OOXML 实现，但需自行校验。
- 切换/动画 XML 由脚本按 ECMA-376 最小结构生成；最终请在目标 PowerPoint/WPS 版本中播放确认。
- 外部生成的 `.pptx` 可任意解包/编辑；不要为了套模板而整份重做导致版式丢失。
- 不要用本工具箱处理 Word/Excel/PDF，那些由各自技能负责。
