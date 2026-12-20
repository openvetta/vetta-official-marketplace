# Troubleshooting

| 现象 | 处理 |
| --- | --- |
| `No module named ppip/pptx/lxml/PIL` | `python3 "$SKILL_DIR/scripts/ppt_doctor.py" --install`，或手动 `python3 -m pip install python-pptx lxml Pillow` |
| `未找到 LibreOffice` / `pdftoppm` / `mutool` | 装 LibreOffice 与 poppler；渲染只是验收步骤，缺了也能创建/编辑，但交付时必须说明未渲染 |
| `ERROR: 文件不存在` / `只支持 .pptx` | 传绝对或相对 cwd 的 `.pptx`；路径里有中文/空格时用引号 |
| `不是合法的 ZIP/PPTX 包` | 文件损坏或被加密；不要尝试修复，告知用户 |
| `PDF 转图片失败` / `LibreOffice 转 PDF 失败` | 重试一次；必要时给 soffice 指定临时配置目录 `-env:UserInstallation=file:///tmp/lo-ppt`（可手工运行 soffice）；关闭已打开的同名 PPTX |
| `目录中存在符号链接`（pack） | 解包目录里不要有符号链接；移除后再打包 |
| `页范围超出 1..N` | `--slides` 用 1-based，`all` 或 `1,3-5` |
| 图片被拉伸 | 用 `add_image(..., fit="cover"|"contain")`；不要手动传不匹配的 w/h 给 `add_picture` |
| 动画在 PowerPoint 里不播 | 确认 `ppt_validate.py` 通过，动画目标形状存在；WPS/Keynote 对部分效果支持不同，必要时换 `fade`/`appear` |
| 编辑后版式/图片消失 | 改已有文件优先用 `ppt_unpack → 改 XML → ppt_pack`，避免整份重建；保留原备份 |
| 中文显示成方框 | 在 run 上显式设置中文字体（`font_name="Microsoft YaHei"` 等）；渲染环境缺字体时用 Noto 替代 |
