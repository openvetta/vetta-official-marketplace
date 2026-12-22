#!/usr/bin/env python3
"""读取 .pptx：大纲、单页详情、备注、图片/图表数量与动画/切换标记。"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse
import json
from lxml import etree

from _ppt_common import (
    NS,
    PptError,
    ensure_file,
    parse_xml,
    print_error,
    read_zip,
    rels_of,
    ordered_slide_parts,
    resolve_target,
)


def _text_of(node: etree._Element) -> str:
    return "".join(t.text or "" for t in node.findall(f".//{{{NS['a']}}}t")).strip()


def _slide_summary(entries: dict[str, bytes], name: str, root: etree._Element) -> dict:
    paragraph_lines: list[str] = []
    table_count = 0
    picture_count = len(root.findall(f".//{{{NS['p']}}}pic"))
    graphic_frames = root.findall(f".//{{{NS['p']}}}graphicFrame")
    sp_tree = root.find(f"{{{NS['p']}}}cSld/{{{NS['p']}}}spTree")
    if sp_tree is not None:
        for child in sp_tree:
            local = etree.QName(child).localname
            if local == "sp":
                for paragraph in child.findall(f".//{{{NS['a']}}}p"):
                    line = _text_of(paragraph).replace("\n", " ").strip()
                    if line:
                        paragraph_lines.append(line)
            elif local == "graphicFrame":
                if child.find(f".//{{{NS['a']}}}tbl") is not None:
                    table_count += 1
    notes_root = None
    for rel_type, target in rels_of(entries, name).values():
        if rel_type.endswith("/notesSlide"):
            target_name = resolve_target(name, target)
            if target_name in entries:
                notes_root = parse_xml(entries[target_name])
            break
    notes = _text_of(notes_root) if notes_root is not None else ""
    transition = None
    transition_node = root.find(f"{{{NS['p']}}}transition")
    if transition_node is not None and len(transition_node):
        transition = etree.QName(transition_node[0]).localname
    timing = root.find(f"{{{NS['p']}}}timing")
    animation_targets = (
        len({target.get("spid") for target in timing.findall(f".//{{{NS['p']}}}spTgt") if target.get("spid")})
        if timing is not None
        else 0
    )
    return {
        "texts": paragraph_lines,
        "title": paragraph_lines[0] if paragraph_lines else "",
        "tables": table_count,
        "charts": max(0, len(graphic_frames) - table_count),
        "pictures": picture_count,
        "notes": notes,
        "transition": transition,
        "animationTargets": animation_targets,
    }


def read_deck(path) -> dict:
    entries = read_zip(path)
    slides = []
    for index, name in enumerate(ordered_slide_parts(entries), start=1):
        root = parse_xml(entries[name])
        summary = _slide_summary(entries, name, root)
        summary["slide"] = index
        summary["part"] = name
        slides.append(summary)
    return {"slides": slides}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help=".pptx 文件")
    parser.add_argument("--slide", type=int, help="只看第 N 页（1-based）详情")
    parser.add_argument("--outline", action="store_true", help="只输出每页标题/摘要（默认）")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        source = ensure_file(args.input)
        deck = read_deck(source)
    except PptError as error:
        return print_error(error, as_json=args.json)

    if args.slide is not None:
        selected = [item for item in deck["slides"] if item["slide"] == args.slide]
        if not selected:
            return print_error(
                PptError(f"找不到第 {args.slide} 页（共 {len(deck['slides'])} 页）"),
                as_json=args.json,
            )
        if args.json:
            print(json.dumps(selected[0], ensure_ascii=False, indent=2))
        else:
            item = selected[0]
            print(f"# Slide {item['slide']} ({item['part']})")
            print("\n".join(item["texts"]) or "(no text)")
            if item["notes"]:
                print(f"Notes: {item['notes']}")
            flags = []
            if item["pictures"]:
                flags.append(f"{item['pictures']} pictures")
            if item["tables"]:
                flags.append(f"{item['tables']} tables")
            if item["transition"]:
                flags.append(f"transition={item['transition']}")
            if item["animationTargets"]:
                flags.append(f"animations={item['animationTargets']}")
            if flags:
                print(" / ".join(flags))
        return 0

    if args.json:
        print(json.dumps(deck, ensure_ascii=False, indent=2))
    else:
        print(f"{len(deck['slides'])} slides")
        for item in deck["slides"]:
            title = item["title"] or "(empty)"
            extras = []
            if item["notes"]:
                extras.append("notes")
            if item["pictures"]:
                extras.append(f"{item['pictures']}p")
            if item["tables"]:
                extras.append(f"{item['tables']}tbl")
            if item.get("charts"):
                extras.append(f"{item['charts']}chart")
            if item["transition"]:
                extras.append(f"t:{item['transition']}")
            if item["animationTargets"]:
                extras.append(f"anim:{item['animationTargets']}")
            suffix = f"  [{', '.join(extras)}]" if extras else ""
            print(f"{item['slide']:>2}. {title[:100]}{suffix}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
