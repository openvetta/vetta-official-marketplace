"""PPT 创建/编辑辅助库（python-pptx 封装）。

AI 在建稿脚本里 `from ppt_lib import *`；用少量代码完成图片适配、圆角、阴影、文字样式、
形状、连接线、表格、图表与备注。需要超出封装的任何能力时，直接访问返回的 python-pptx
对象（`slide` / `shape` / `text_frame` / `chart`）或修改其 OOXML 元素即可。
"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import os
import re
import tempfile
from pathlib import Path

from lxml import etree

from _ppt_common import PptError, output_file_mode
from PIL import Image
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn as pptx_qn
from pptx.util import Emu, Inches, Pt

__all__ = [
    "Presentation", "Inches", "Pt", "Emu", "RGBColor",
    "MSO_SHAPE", "MSO_ANCHOR", "PP_ALIGN", "XL_CHART_TYPE", "XL_LEGEND_POSITION", "XL_LABEL_POSITION",
    "rgb", "new_deck", "blank_slide", "set_background", "add_text", "add_shape", "add_line",
    "add_image", "add_table", "add_chart", "add_notes", "save", "delete_slide", "move_slide",
]

ALIGN = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT, "justify": PP_ALIGN.JUSTIFY}
VALIGN = {"top": MSO_ANCHOR.TOP, "middle": MSO_ANCHOR.MIDDLE, "bottom": MSO_ANCHOR.BOTTOM}
SHAPES = {
    "rect": "RECTANGLE", "roundRect": "ROUNDED_RECTANGLE", "ellipse": "OVAL",
    "triangle": "ISOSCELES_TRIANGLE", "rtTriangle": "RIGHT_TRIANGLE", "diamond": "DIAMOND",
    "parallelogram": "PARALLELOGRAM", "trapezoid": "TRAPEZOID", "pentagon": "PENTAGON",
    "hexagon": "HEXAGON", "heptagon": "HEPTAGON", "octagon": "OCTAGON", "decagon": "DECAGON",
    "dodecagon": "DODECAGON", "star4": "STAR_4_POINT", "star5": "STAR_5_POINT",
    "star6": "STAR_6_POINT", "star8": "STAR_8_POINT", "star10": "STAR_10_POINT",
    "star12": "STAR_12_POINT", "star16": "STAR_16_POINT", "star24": "STAR_24_POINT",
    "star32": "STAR_32_POINT", "chevron": "CHEVRON", "homePlate": "PENTAGON",
    "rightArrow": "RIGHT_ARROW", "leftArrow": "LEFT_ARROW", "upArrow": "UP_ARROW",
    "downArrow": "DOWN_ARROW", "leftRightArrow": "LEFT_RIGHT_ARROW", "upDownArrow": "UP_DOWN_ARROW",
    "plus": "CROSS", "cloud": "CLOUD", "heart": "HEART", "lightningBolt": "LIGHTNING_BOLT",
    "arc": "ARC", "donut": "DONUT", "frame": "FRAME", "funnel": "FUNNEL",
    "gear6": "GEAR_6", "gear9": "GEAR_9", "cube": "CUBE", "can": "CAN",
    "callout1": "ROUNDED_RECTANGULAR_CALLOUT", "callout2": "OVAL_CALLOUT",
    "mathPlus": "MATH_PLUS", "mathMinus": "MATH_MINUS", "mathEqual": "MATH_EQUAL",
    "mathMultiply": "MATH_MULTIPLY", "mathDivide": "MATH_DIVIDE",
}
CHARTS = {
    "bar": XL_CHART_TYPE.COLUMN_CLUSTERED, "stackedBar": XL_CHART_TYPE.COLUMN_STACKED,
    "line": XL_CHART_TYPE.LINE_MARKERS, "pie": XL_CHART_TYPE.PIE,
    "doughnut": XL_CHART_TYPE.DOUGHNUT, "area": XL_CHART_TYPE.AREA, "radar": XL_CHART_TYPE.RADAR,
}
LEGEND = {"b": XL_LEGEND_POSITION.BOTTOM, "t": XL_LEGEND_POSITION.TOP, "l": XL_LEGEND_POSITION.LEFT, "r": XL_LEGEND_POSITION.RIGHT}


def rgb(value: str) -> RGBColor:
    return RGBColor.from_string(value.strip().lstrip("#").upper())


def _sp_pr(shape):
    return shape._element.spPr


def _set_fill_transparency(shape, percent: int) -> None:
    if not percent:
        return
    solid = _sp_pr(shape).find(pptx_qn("a:solidFill"))
    if solid is None:
        return
    color = solid.find(pptx_qn("a:srgbClr"))
    if color is None:
        return
    for existing in color.findall(pptx_qn("a:alpha")):
        color.remove(existing)
    alpha = etree.SubElement(color, pptx_qn("a:alpha"))
    alpha.set("val", str(int(max(0, min(100, 100 - percent)) * 1000)))


def _set_shadow(shape, shadow: dict | None) -> None:
    if not shadow:
        return
    sp_pr = _sp_pr(shape)
    for existing in sp_pr.findall(pptx_qn("a:effectLst")):
        sp_pr.remove(existing)
    effect = etree.SubElement(sp_pr, pptx_qn("a:effectLst"))
    outer = etree.SubElement(effect, pptx_qn("a:outerShdw"))
    outer.set("blurRad", str(int(float(shadow.get("blur", 6)) * 12700)))
    outer.set("dist", str(int(float(shadow.get("offset", 4)) * 12700)))
    outer.set("dir", str(int(float(shadow.get("angle", 45)) * 60000)))
    outer.set("algn", "tl")
    outer.set("rotWithShape", "0")
    color = etree.SubElement(outer, pptx_qn("a:srgbClr"))
    color.set("val", str(shadow.get("color", "000000")).lstrip("#").upper())
    alpha = etree.SubElement(color, pptx_qn("a:alpha"))
    alpha.set("val", str(int(max(0.0, min(1.0, float(shadow.get("opacity", 0.35)))) * 100000)))


def _validate_hyperlink(url: str) -> str:
    if not re.match(r"^(?:https?://|mailto:)", url, re.IGNORECASE):
        raise PptError(f"超链接只允许 http(s):// 或 mailto:：{url}")
    return url


def _set_hyperlink(shape, url: str | None) -> None:
    if not url:
        return
    shape.click_action.hyperlink.address = _validate_hyperlink(url)


def new_deck(width: float = 13.333, height: float = 7.5):
    prs = Presentation()
    prs.slide_width = Inches(width)
    prs.slide_height = Inches(height)
    return prs


def blank_slide(prs):
    return prs.slides.add_slide(prs.slide_layouts[6])


def _presentation_size(slide) -> tuple[float, float]:
    """返回 (宽, 高) 英寸；内部 API 变动时退回 16:9。"""
    try:
        prs = slide.part.package.presentation_part.presentation
        return Emu(prs.slide_width).inches, Emu(prs.slide_height).inches
    except Exception:  # noqa: BLE001
        return 13.333, 7.5


def set_background(slide, *, color: str | None = None, image: str | None = None, opacity: float = 1.0, fit: str = "cover"):
    if color:
        fill = slide.background.fill
        fill.solid()
        fill.fore_color.rgb = rgb(color)
    if image:
        width, height = _presentation_size(slide)
        pic = add_image(slide, image, 0, 0, width, height, fit=fit, opacity=opacity)
        sp_tree = slide.shapes._spTree
        element = pic._element
        parent = element.getparent()
        if parent is not None:
            parent.remove(element)
        sp_tree.insert(2, element)


def _apply_font(font, *, size=None, name=None, color=None, bold=None, italic=None, underline=None):
    if size is not None:
        font.size = Pt(size)
    if name:
        font.name = name
    if color:
        font.color.rgb = rgb(color)
    if bold is not None:
        font.bold = bold
    if italic is not None:
        font.italic = italic
    if underline is not None:
        font.underline = underline


def add_text(
    slide,
    text: str | None = None,
    *,
    runs: list[dict] | None = None,
    x: float = 0.5, y: float = 0.5, w: float = 6.0, h: float = 1.0,
    font_size: float = 18, font_name: str = "Arial", color: str = "111111",
    bold: bool = False, italic: bool = False, underline: bool = False,
    align: str = "left", valign: str = "top",
    fill: str | None = None, fill_transparency: int = 0,
    line: str | None = None, line_width: float = 1,
    margin: float = 0.05, line_spacing: float | None = None, hyperlink: str | None = None,
):
    """文本框。`text` 用 \\n 分段；`runs` 为单段富文本片段列表（text/bold/italic/underline/color/font_size/font_name/hyperlink）。"""
    shape = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = shape.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = Inches(margin)
    tf.vertical_anchor = VALIGN.get(valign, MSO_ANCHOR.TOP)
    if fill:
        shape.fill.solid()
        shape.fill.fore_color.rgb = rgb(fill)
        _set_fill_transparency(shape, fill_transparency)
    else:
        shape.fill.background()
    if line:
        shape.line.color.rgb = rgb(line)
        shape.line.width = Pt(line_width)
    else:
        shape.line.fill.background()

    paragraphs = text.split("\n") if text is not None else [""]
    for index, paragraph_text in enumerate(paragraphs):
        paragraph = tf.paragraphs[0] if index == 0 else tf.add_paragraph()
        paragraph.alignment = ALIGN.get(align, PP_ALIGN.LEFT)
        if line_spacing:
            paragraph.line_spacing = line_spacing
        if runs is not None and index == 0:
            for item in runs:
                run = paragraph.add_run()
                run.text = str(item.get("text", ""))
                _apply_font(
                    run.font,
                    size=item.get("font_size", font_size),
                    name=item.get("font_name", font_name),
                    color=item.get("color", color),
                    bold=item.get("bold", bold),
                    italic=item.get("italic", italic),
                    underline=item.get("underline", underline),
                )
                run_url = item.get("hyperlink") or hyperlink
                if run_url:
                    run.hyperlink.address = _validate_hyperlink(run_url)
        else:
            run = paragraph.add_run()
            run.text = paragraph_text
            _apply_font(run.font, size=font_size, name=font_name, color=color, bold=bold, italic=italic, underline=underline)
            if hyperlink:
                run.hyperlink.address = _validate_hyperlink(hyperlink)
    return shape


def add_shape(
    slide,
    shape_name: str = "rect",
    *,
    x: float, y: float, w: float, h: float,
    fill: str | None = None, line: str | None = None, line_width: float = 1,
    transparency: int = 0, rotation: float = 0,
    shadow: dict | None = None, hyperlink: str | None = None,
    text: str | None = None, text_color: str | None = None, font_size: float | None = None,
):
    attr = SHAPES.get(shape_name, shape_name)
    if isinstance(attr, str):
        try:
            enum_value = getattr(MSO_SHAPE, attr)
        except AttributeError as error:
            raise PptError(f"未知形状：{shape_name}（可用：{', '.join(sorted(SHAPES))}）") from error
    else:
        enum_value = attr
    shape = slide.shapes.add_shape(enum_value, Inches(x), Inches(y), Inches(w), Inches(h))
    if shape_name == "homePlate":
        geom = _sp_pr(shape).find(pptx_qn("a:prstGeom"))
        if geom is not None:
            geom.set("prst", "homePlate")
    if fill:
        shape.fill.solid()
        shape.fill.fore_color.rgb = rgb(fill)
        _set_fill_transparency(shape, transparency)
    else:
        shape.fill.background()
    if line:
        shape.line.color.rgb = rgb(line)
        shape.line.width = Pt(line_width)
    else:
        shape.line.fill.background()
    if rotation:
        shape.rotation = rotation
    _set_shadow(shape, shadow)
    _set_hyperlink(shape, hyperlink)
    if text:
        tf = shape.text_frame
        tf.clear()
        tf.word_wrap = True
        tf.vertical_anchor = MSO_ANCHOR.MIDDLE
        tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = Inches(0.05)
        paragraph = tf.paragraphs[0]
        paragraph.alignment = PP_ALIGN.CENTER
        run = paragraph.add_run()
        run.text = text
        _apply_font(run.font, size=font_size or 14, color=text_color or "FFFFFF", bold=True)
    return shape


def add_line(
    slide,
    x1: float, y1: float, x2: float, y2: float,
    *, color: str = "111111", width: float = 1.5,
    dash: str | None = None, begin_arrow: str | None = None, end_arrow: str | None = None,
    transparency: int = 0,
):
    connector = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(x1), Inches(y1), Inches(x2), Inches(y2))
    connector.line.color.rgb = rgb(color)
    connector.line.width = Pt(width)
    if transparency:
        solid = _sp_pr(connector).find(pptx_qn("a:ln"))
        if solid is not None:
            clr = solid.find(pptx_qn("a:solidFill"))
            if clr is not None:
                srgb = clr.find(pptx_qn("a:srgbClr"))
                if srgb is not None:
                    alpha = etree.SubElement(srgb, pptx_qn("a:alpha"))
                    alpha.set("val", str(int((100 - transparency) * 1000)))
    ln = _sp_pr(connector).find(pptx_qn("a:ln"))
    if ln is not None:
        if dash:
            prst = etree.SubElement(ln, pptx_qn("a:prstDash"))
            prst.set("val", {"dash": "dash", "dashDot": "dashDot", "lgDash": "lgDash"}.get(dash, "dash"))
        if begin_arrow:
            head = etree.SubElement(ln, pptx_qn("a:headEnd"))
            head.set("type", begin_arrow)
        if end_arrow:
            tail = etree.SubElement(ln, pptx_qn("a:tailEnd"))
            tail.set("type", end_arrow)
    return connector


def _image_size(path: str | Path) -> tuple[float, float]:
    with Image.open(path) as image:
        width, height = image.size
    return width / height if height else 1.0, width, height


def add_image(
    slide,
    path: str | Path,
    x: float, y: float, w: float, h: float,
    *, fit: str = "contain", alt: str | None = None,
    hyperlink: str | None = None, opacity: float = 1.0, rounded: bool = False,
):
    """插入图片并处理 contain/cover 适配。返回 python-pptx Picture 对象。"""
    ratio, px_w, px_h = _image_size(path)
    box_ratio = w / h if h else 1.0
    if fit == "cover":
        pic = slide.shapes.add_picture(str(path), Inches(x), Inches(y), Inches(w), Inches(h))
        if ratio > box_ratio:
            excess = 1 - box_ratio / ratio
            pic.crop_left = excess / 2
            pic.crop_right = excess / 2
        elif ratio < box_ratio:
            excess = 1 - ratio / box_ratio
            pic.crop_top = excess / 2
            pic.crop_bottom = excess / 2
    else:
        if ratio > box_ratio:
            draw_w = w
            draw_h = w / ratio
        else:
            draw_h = h
            draw_w = h * ratio
        left = x + (w - draw_w) / 2
        top = y + (h - draw_h) / 2
        pic = slide.shapes.add_picture(str(path), Inches(left), Inches(top), Inches(draw_w), Inches(draw_h))
    if alt:
        pic._element.nvPicPr.cNvPr.set("descr", alt)
    if hyperlink:
        _set_hyperlink(pic, hyperlink)
    if opacity < 0.999:
        blip = pic._element.blipFill.blip
        alpha = etree.SubElement(blip, pptx_qn("a:alphaModFix"))
        alpha.set("amt", str(int(max(0.0, min(1.0, opacity)) * 100000)))
    if rounded:
        geom = pic._element.spPr.find(pptx_qn("a:prstGeom"))
        if geom is not None:
            geom.set("prst", "roundRect")
    return pic


def add_table(
    slide,
    columns: list[str],
    rows: list[list[str]],
    *,
    x: float, y: float, w: float, h: float,
    font_size: float = 12, header_font_size: float | None = None,
    header_fill: str = "1F3A5F", header_color: str = "FFFFFF",
    body_color: str = "111111", zebra: str | None = None,
    col_widths: list[float] | None = None,
):
    if col_widths and len(col_widths) > len(columns):
        raise PptError(f"col_widths 数量（{len(col_widths)}）不能超过列数（{len(columns)}）")
    for row in rows:
        if len(row) > len(columns):
            raise PptError(f"表格行单元格数（{len(row)}）超过列数（{len(columns)}）")
    shape = slide.shapes.add_table(len(rows) + 1, len(columns), Inches(x), Inches(y), Inches(w), Inches(h))
    table = shape.table
    if col_widths:
        total = sum(col_widths) or 1
        for index, weight in enumerate(col_widths):
            table.columns[index].width = Inches(w * weight / total)
    header_size = header_font_size or font_size
    for col, text in enumerate(columns):
        cell = table.cell(0, col)
        cell.text = str(text)
        cell.fill.solid()
        cell.fill.fore_color.rgb = rgb(header_fill)
        paragraph = cell.text_frame.paragraphs[0]
        for run in paragraph.runs:
            _apply_font(run.font, size=header_size, color=header_color, bold=True)
    for r, row in enumerate(rows, start=1):
        for c, value in enumerate(row):
            cell = table.cell(r, c)
            cell.text = str(value)
            cell.fill.solid()
            cell.fill.fore_color.rgb = rgb(zebra if (zebra and r % 2 == 0) else "FFFFFF")
            for paragraph in cell.text_frame.paragraphs:
                for run in paragraph.runs:
                    _apply_font(run.font, size=font_size, color=body_color)
    return table


def add_chart(
    slide,
    kind: str = "bar",
    *,
    categories: list[str], series: list[dict],
    x: float, y: float, w: float, h: float,
    colors: list[str] | None = None, legend: bool = True, legend_pos: str = "b",
    show_values: bool = False, title: str | None = None,
):
    data = CategoryChartData()
    data.categories = categories
    for item in series:
        data.add_series(item["name"], item["values"])
    chart_type = CHARTS.get(kind, XL_CHART_TYPE.COLUMN_CLUSTERED)
    graphic = slide.shapes.add_chart(chart_type, Inches(x), Inches(y), Inches(w), Inches(h), data)
    chart = graphic.chart
    chart.has_title = bool(title)
    if title:
        chart.chart_title.text_frame.text = title
    chart.has_legend = legend
    if legend:
        chart.legend.position = LEGEND.get(legend_pos, XL_LEGEND_POSITION.BOTTOM)
        chart.legend.include_in_layout = False
    plot = chart.plots[0]
    if show_values:
        plot.has_data_labels = True
        for index in range(len(series)):
            try:
                plot.series[index].data_labels.font.size = Pt(10)
            except Exception:  # noqa: BLE001
                pass
    if colors:
        for index, color in enumerate(colors):
            try:
                if chart_type in (XL_CHART_TYPE.PIE, XL_CHART_TYPE.DOUGHNUT):
                    for point_index, point in enumerate(plot.series[0].points):
                        point.format.fill.solid()
                        point.format.fill.fore_color.rgb = rgb(colors[point_index % len(colors)])
                    break
                target = plot.series[index].format
                if chart_type in (XL_CHART_TYPE.LINE_MARKERS,):
                    target.line.color.rgb = rgb(color)
                else:
                    target.fill.solid()
                    target.fill.fore_color.rgb = rgb(color)
            except Exception:  # noqa: BLE001
                pass
    return chart


def add_notes(slide, text: str) -> None:
    slide.notes_slide.notes_text_frame.text = text


def save(prs, path: str | Path) -> Path:
    target = Path(path).expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=".ppt-save-", suffix=target.suffix or ".pptx", dir=str(target.parent))
    os.close(fd)
    try:
        prs.save(temp_name)
        os.chmod(temp_name, output_file_mode(target))
        os.replace(temp_name, target)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise
    return target


def delete_slide(prs, index: int) -> None:
    """删除第 index 页（0-based）。"""
    slides = prs.slides._sldIdLst
    elements = list(slides)
    if index < 0 or index >= len(elements):
        raise IndexError(f"slide index {index} out of range")
    slide_id = elements[index]
    prs.part.drop_rel(slide_id.rId)
    slides.remove(slide_id)


def move_slide(prs, old_index: int, new_index: int) -> None:
    slides = prs.slides._sldIdLst
    elements = list(slides)
    if old_index < 0 or old_index >= len(elements) or new_index < 0 or new_index >= len(elements):
        raise IndexError("slide index out of range")
    element = elements.pop(old_index)
    slides.remove(element)
    slides.insert(new_index, element)
