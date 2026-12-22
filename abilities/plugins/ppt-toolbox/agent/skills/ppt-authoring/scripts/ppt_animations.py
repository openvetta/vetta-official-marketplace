#!/usr/bin/env python3
"""为现有 .pptx 注入/清理幻灯片切换（transition）与基础入场动画（timing XML）。

支持效果：
  transition: fade / push / wipe / dissolve / cut / cover / none
  animation:  fade / appear / wipe-up / none
直接解包 ZIP，仅替换目标 slide XML，保持其它所有部件（图片、媒体、关系等）原样。
"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse
import re
from pathlib import Path
from lxml import etree

from _ppt_common import (
    NS,
    PptError,
    ensure_file,
    parse_xml,
    print_error,
    qn,
    ordered_slide_parts,
    read_zip,
    serialize_xml,
    slide_shape_ids,
    write_zip_atomic,
)

SLIDE_ORDER = ["cSld", "clrMapOvr", "transition", "timing", "extLst"]
TRANSITION_KINDS = ("fade", "push", "wipe", "dissolve", "cut", "cover")
ANIMATION_EFFECTS = ("fade", "appear", "wipe-up")
TRANSITION_FILTERS = {
    "fade": {"presetID": "10", "filter": "fade"},
    "appear": {"presetID": "1", "filter": None},
    "wipe-up": {"presetID": "22", "filter": "wipe(up)"},
}


def parse_slides(spec: str, total: int) -> list[int]:
    if spec.strip().lower() == "all":
        return list(range(1, total + 1))
    selected: set[int] = set()
    for chunk in spec.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        match = re.fullmatch(r"(\d+)(?:-(\d+))?", chunk)
        if not match:
            raise PptError(f"无法解析页范围：{chunk}")
        start = int(match.group(1))
        end = int(match.group(2) or start)
        if start < 1 or end < start or end > total:
            raise PptError(f"页范围 {chunk} 超出 1..{total}")
        selected.update(range(start, end + 1))
    return sorted(selected)


def _insert_slide_child(root: etree._Element, tag: str, element: etree._Element) -> None:
    for existing in root.findall(qn(f"p:{tag}")):
        root.remove(existing)
    rank = SLIDE_ORDER.index(tag)
    insert_at = len(root)
    for index, child in enumerate(root):
        local = etree.QName(child).localname
        if local in SLIDE_ORDER and SLIDE_ORDER.index(local) > rank:
            insert_at = index
            break
    root.insert(insert_at, element)


def build_transition(kind: str, direction: str) -> etree._Element:
    transition = etree.Element(qn("p:transition"), nsmap={"p": NS["p"]})
    transition.set("spd", "med")
    if kind in ("push", "wipe", "cover"):
        child = etree.SubElement(transition, qn(f"p:{kind}"))
        child.set("dir", direction)
    else:
        etree.SubElement(transition, qn(f"p:{kind}"))
    return transition


def _ctn(parent: etree._Element, node_id: int, **attributes: str) -> etree._Element:
    node = etree.SubElement(parent, qn("p:cTn"))
    node.set("id", str(node_id))
    for key, value in attributes.items():
        node.set(key, value)
    return node


def _cond(parent: etree._Element, delay: str) -> etree._Element:
    condition = etree.SubElement(parent, qn("p:cond"))
    condition.set("delay", delay)
    return condition


def _add_set_visibility(child_list: etree._Element, node_id: int, spid: str) -> int:
    set_node = etree.SubElement(child_list, qn("p:set"))
    behavior = etree.SubElement(set_node, qn("p:cBhvr"))
    ctn = _ctn(behavior, node_id, dur="1", fill="hold")
    _cond(etree.SubElement(ctn, qn("p:stCondLst")), "0")
    target = etree.SubElement(behavior, qn("p:tgtEl"))
    etree.SubElement(target, qn("p:spTgt")).set("spid", spid)
    attrs = etree.SubElement(behavior, qn("p:attrNameLst"))
    etree.SubElement(attrs, qn("p:attrName")).text = "style.visibility"
    to_node = etree.SubElement(set_node, qn("p:to"))
    etree.SubElement(to_node, qn("p:strVal")).set("val", "visible")
    return node_id + 1


def _add_anim_effect(child_list: etree._Element, node_id: int, spid: str, effect: str, duration: int) -> int:
    info = TRANSITION_FILTERS[effect]
    if not info["filter"]:
        return node_id
    anim = etree.SubElement(child_list, qn("p:animEffect"))
    anim.set("transition", "in")
    anim.set("filter", info["filter"])
    behavior = etree.SubElement(anim, qn("p:cBhvr"))
    _ctn(behavior, node_id, dur=str(duration))
    target = etree.SubElement(behavior, qn("p:tgtEl"))
    etree.SubElement(target, qn("p:spTgt")).set("spid", spid)
    return node_id + 1


def build_timing(shape_ids: list[str], effect: str, duration_ms: int, delay_ms: int) -> etree._Element:
    timing = etree.Element(qn("p:timing"), nsmap={"p": NS["p"]})
    next_id = 1
    tn_list = etree.SubElement(timing, qn("p:tnLst"))
    root_par = etree.SubElement(tn_list, qn("p:par"))
    root_ctn = _ctn(root_par, next_id, dur="indefinite", restart="never", nodeType="tmRoot")
    next_id += 1
    seq_list = etree.SubElement(etree.SubElement(root_ctn, qn("p:childTnLst")), qn("p:seq"))
    seq_list.set("concurrent", "1")
    seq_list.set("nextAc", "seek")
    main_ctn = _ctn(seq_list, next_id, dur="indefinite", nodeType="mainSeq")
    next_id += 1
    main_children = etree.SubElement(main_ctn, qn("p:childTnLst"))
    preset = TRANSITION_FILTERS[effect]

    for spid in shape_ids:
        outer_par = etree.SubElement(main_children, qn("p:par"))
        outer_ctn = _ctn(outer_par, next_id, fill="hold")
        next_id += 1
        _cond(etree.SubElement(outer_ctn, qn("p:stCondLst")), "indefinite")
        middle_par = etree.SubElement(etree.SubElement(outer_ctn, qn("p:childTnLst")), qn("p:par"))
        middle_ctn = _ctn(middle_par, next_id, fill="hold")
        next_id += 1
        _cond(etree.SubElement(middle_ctn, qn("p:stCondLst")), "0")
        effect_par = etree.SubElement(etree.SubElement(middle_ctn, qn("p:childTnLst")), qn("p:par"))
        effect_ctn = _ctn(
            effect_par,
            next_id,
            presetID=preset["presetID"],
            presetClass="entr",
            presetSubtype="0",
            fill="hold",
            grpId="0",
            nodeType="clickEffect",
        )
        next_id += 1
        _cond(etree.SubElement(effect_ctn, qn("p:stCondLst")), str(delay_ms))
        effect_children = etree.SubElement(effect_ctn, qn("p:childTnLst"))
        next_id = _add_set_visibility(effect_children, next_id, spid)
        next_id = _add_anim_effect(effect_children, next_id, spid, effect, duration_ms)

    for attr_name, event in (("prevCondLst", "onPrev"), ("nextCondLst", "onNext")):
        cond_list = etree.SubElement(seq_list, qn(f"p:{attr_name}"))
        cond = _cond(cond_list, "0")
        cond.set("evt", event)
        target = etree.SubElement(cond, qn("p:tgtEl"))
        etree.SubElement(target, qn("p:sldTgt"))
    return timing


def apply_animations(
    entries: dict[str, bytes],
    slides: list[int],
    *,
    transition: str | None = None,
    direction: str = "l",
    animate: str | None = None,
    duration_ms: int = 500,
    delay_ms: int = 0,
    clear: bool = False,
) -> list[str]:
    changed: list[str] = []
    parts = ordered_slide_parts(entries)
    by_number = {number: name for number, name in enumerate(parts, start=1)}
    for slide_number in slides:
        name = by_number.get(slide_number)
        if name is None:
            raise PptError(f"第 {slide_number} 页不存在（共 {len(parts)} 页）")
        root = parse_xml(entries[name])
        if clear:
            for tag in ("transition", "timing"):
                for existing in root.findall(qn(f"p:{tag}")):
                    root.remove(existing)
            entries[name] = serialize_xml(root)
            changed.append(name)
            continue
        if transition is not None:
            if transition == "none":
                for existing in root.findall(qn("p:transition")):
                    root.remove(existing)
            else:
                _insert_slide_child(root, "transition", build_transition(transition, direction))
        if animate is not None:
            if animate == "none":
                for existing in root.findall(qn("p:timing")):
                    root.remove(existing)
            else:
                shape_ids = slide_shape_ids(root)
                if not shape_ids:
                    raise PptError(f"第 {slide_number} 页没有可动画的形状")
                _insert_slide_child(root, "timing", build_timing(shape_ids, animate, duration_ms, delay_ms))
        entries[name] = serialize_xml(root)
        changed.append(name)
    return changed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help=".pptx 文件")
    parser.add_argument("--slides", default="all", help="页范围：all 或 1,3-5")
    parser.add_argument("--transition", choices=("fade", "push", "wipe", "dissolve", "cut", "cover", "none"))
    parser.add_argument("--direction", choices=("l", "u", "r", "d"), default="l")
    parser.add_argument("--animate", choices=("fade", "appear", "wipe-up", "none"))
    parser.add_argument("--duration", type=int, default=500, help="动画时长 ms（100..10000）")
    parser.add_argument("--delay", type=int, default=0, help="动画延迟 ms（0..10000）")
    parser.add_argument("--clear", action="store_true", help="清除目标页的切换与动画")
    parser.add_argument("--out", help="输出到新 .pptx（缺省原地覆盖输入文件）")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        if not 100 <= args.duration <= 10000:
            raise PptError("--duration 必须在 100..10000 ms")
        if not 0 <= args.delay <= 10000:
            raise PptError("--delay 必须在 0..10000 ms")
        if not (args.transition or args.animate or args.clear):
            raise PptError("至少指定 --transition / --animate / --clear 之一")
        source = ensure_file(args.input)
        if args.out:
            output = Path(args.out).expanduser().resolve()
            if output.suffix.lower() not in (".pptx", ".pptm"):
                raise PptError(f"输出必须以 .pptx / .pptm 结尾：{output}")
            if output == source:
                raise PptError("--out 不能与输入文件相同；原地修改请省略 --out")
        else:
            output = source
        entries = read_zip(source)
        total = len(ordered_slide_parts(entries))
        slides = parse_slides(args.slides, total)
        changed = apply_animations(
            entries,
            slides,
            transition=args.transition,
            direction=args.direction,
            animate=args.animate,
            duration_ms=args.duration,
            delay_ms=args.delay,
            clear=args.clear,
        )
        write_zip_atomic(output, entries)
        if args.json:
            import json

            print(json.dumps({"ok": True, "changed": changed, "output": str(output)}, ensure_ascii=False))
        else:
            print(f"Updated {len(changed)} slide(s) in {output}")
        return 0
    except PptError as error:
        return print_error(error, as_json=args.json)


if __name__ == "__main__":
    raise SystemExit(main())
