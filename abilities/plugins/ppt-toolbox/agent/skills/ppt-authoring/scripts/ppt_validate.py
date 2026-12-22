#!/usr/bin/env python3
"""PPTX 结构校验：ZIP/XML 可解析、关系可达、幻灯片元素顺序与形状/动画 id 一致。"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse
import json
from collections import Counter
from lxml import etree

from _ppt_common import (
    NS,
    PptError,
    ensure_file,
    parse_xml,
    ordered_slide_parts,
    print_error,
    read_zip,
    resolve_target,
    slide_all_shape_ids,
    slide_parts,
)


def _local(element: etree._Element) -> str:
    return etree.QName(element).localname


def validate(entries: dict[str, bytes]) -> dict:
    errors: list[str] = []
    warnings: list[str] = []
    for required in ("[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml"):
        if required not in entries:
            errors.append(f"缺少必需条目：{required}")

    parsed: dict[str, etree._Element] = {}
    for name, data in entries.items():
        if name.endswith(".xml") or name.endswith(".rels"):
            try:
                parsed[name] = parse_xml(data)
            except PptError as error:
                errors.append(f"{name}: {error}")

    for name, root in parsed.items():
        if not name.endswith(".rels"):
            continue
        for rel in root.findall(f"{{{NS['rel']}}}Relationship"):
            if rel.get("TargetMode", "Internal") == "External":
                continue
            target = rel.get("Target")
            if not target:
                errors.append(f"{name}: Relationship 缺少 Target")
                continue
            resolved = resolve_target(name, target)
            if resolved not in entries:
                errors.append(f"{name}: 关系目标不存在：{target} -> {resolved}")

    if "ppt/presentation.xml" in parsed and "ppt/presentation.xml" in entries:
        presentation = parsed["ppt/presentation.xml"]
        rels_root = parsed.get("ppt/_rels/presentation.xml.rels")
        rel_map = {}
        if rels_root is not None:
            for rel in rels_root.findall(f"{{{NS['rel']}}}Relationship"):
                if rel.get("Id"):
                    rel_map[rel.get("Id")] = rel.get("Target", "")
        slide_ids = presentation.findall(f".//{{{NS['p']}}}sldId")
        all_slide_parts = slide_parts(list(entries))
        if len(slide_ids) != len(all_slide_parts):
            warnings.append(
                f"presentation.xml 中有 {len(slide_ids)} 个 sldId，但包内有 {len(all_slide_parts)} 个 slide 部件"
            )
        for sld in slide_ids:
            rid = sld.get(f"{{{NS['r']}}}id")
            if rid and rid not in rel_map:
                errors.append(f"presentation.xml: sldId 引用了不存在的 rId {rid}")

    slide_rank = {"cSld": 0, "clrMapOvr": 1, "transition": 2, "timing": 3, "extLst": 4}
    ordered = ordered_slide_parts(entries)
    ordered_set = set(ordered)
    orphans = [name for _, name in slide_parts(list(entries)) if name not in ordered_set]
    if orphans:
        warnings.append("存在未在 presentation.xml 中引用的幻灯片：" + ", ".join(orphans))
    for name in [*ordered, *orphans]:
        root = parsed.get(name)
        if root is None:
            continue
        if _local(root) != "sld":
            errors.append(f"{name}: 根元素不是 p:sld")
        ranks: list[int] = []
        seen: Counter[str] = Counter()
        for child in root:
            local = _local(child)
            seen[local] += 1
            if local in slide_rank:
                ranks.append(slide_rank[local])
        if ranks != sorted(ranks):
            errors.append(f"{name}: 子元素顺序不符合 cSld/clrMapOvr/transition/timing/extLst 顺序")
        for key in ("transition", "timing", "cSld"):
            if seen[key] > 1:
                errors.append(f"{name}: 出现多个 p:{key}")
        ids = slide_all_shape_ids(root)
        duplicates = [key for key, count in Counter(ids).items() if count > 1]
        if duplicates:
            errors.append(f"{name}: 形状 id 重复：{', '.join(duplicates)}")
        known = set(ids)
        timing = root.find(f"{{{NS['p']}}}timing")
        if timing is not None:
            for target in timing.findall(f".//{{{NS['p']}}}spTgt"):
                spid = target.get("spid")
                if spid and spid not in known:
                    errors.append(f"{name}: 动画引用了不存在的形状 spid={spid}")
            ctn_ids = [node.get("id") for node in timing.findall(f".//{{{NS['p']}}}cTn") if node.get("id")]
            repeated = [key for key, count in Counter(ctn_ids).items() if count > 1]
            if repeated:
                errors.append(f"{name}: timing 中 cTn id 重复：{', '.join(repeated)}")

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "size": sum(len(data) for data in entries.values()),
        "entries": len(entries),
        "slides": len(slide_parts(list(entries))),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help=".pptx 文件")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()
    try:
        source = ensure_file(args.input)
        report = validate(read_zip(source))
    except PptError as error:
        return print_error(error, as_json=args.json)
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    elif not args.quiet:
        for warning in report["warnings"]:
            print(f"WARN: {warning}")
        for error in report["errors"]:
            print(f"ERROR: {error}")
        print(
            f"{'OK' if report['ok'] else 'INVALID'}: {report['slides']} slides, "
            f"{report['entries']} entries, {report['size']} bytes"
        )
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
