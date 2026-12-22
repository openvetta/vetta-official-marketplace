"""PPTX 工具链共用工具：路径、ZIP 读写、XML 解析与关系解析。

只依赖 Python 标准库 + lxml。脚本之间共享这里，避免各写一套 ZIP/命名空间逻辑。
"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import os
import re
import tempfile
import zipfile
from pathlib import Path

from lxml import etree

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
    "ct": "http://schemas.openxmlformats.org/package/2006/content-types",
    "p14": "http://schemas.microsoft.com/office/powerpoint/2010/main",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
}

XML_PARSER = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True)
MAX_ZIP_ENTRIES = 20000
MAX_ZIP_BYTES = 512 * 1024 * 1024


class PptError(Exception):
    """面向用户的、可读的工具链错误。"""


def qn(qualified: str) -> str:
    prefix, local = qualified.split(":", 1)
    return f"{{{NS[prefix]}}}{local}"


def parse_xml(data: bytes) -> etree._Element:
    try:
        return etree.fromstring(data, parser=XML_PARSER)
    except etree.XMLSyntaxError as error:
        raise PptError(f"XML 解析失败：{error}") from error


def serialize_xml(root: etree._Element) -> bytes:
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def ensure_file(path: str | os.PathLike[str], suffixes: tuple[str, ...] = (".pptx", ".pptm")) -> Path:
    resolved = Path(path).expanduser().resolve()
    if not resolved.is_file():
        raise PptError(f"文件不存在：{resolved}")
    if resolved.suffix.lower() not in suffixes:
        raise PptError(f"只支持 {', '.join(suffixes)} 文件：{resolved.name}")
    return resolved


def read_zip(path: Path) -> dict[str, bytes]:
    try:
        with zipfile.ZipFile(path, "r") as archive:
            infos = archive.infolist()
            if len(infos) > MAX_ZIP_ENTRIES:
                raise PptError(f"ZIP 条目数超过上限（{MAX_ZIP_ENTRIES}）：{path}")
            total = 0
            for info in infos:
                if info.flag_bits & 0x1:
                    raise PptError(f"不支持加密的 ZIP 条目：{info.filename}")
                total += info.file_size
                if total > MAX_ZIP_BYTES:
                    raise PptError(f"ZIP 解压后体积超过上限（{MAX_ZIP_BYTES // (1024 * 1024)} MB）：{path}")
            bad = archive.testzip()
            if bad is not None:
                raise PptError(f"ZIP 校验失败：损坏的条目 {bad}")
            return {info.filename: archive.read(info.filename) for info in infos}
    except zipfile.BadZipFile as error:
        raise PptError(f"不是合法的 ZIP/PPTX 包：{path}") from error


def output_file_mode(path: Path) -> int:
    """已有文件保留原权限；新文件按当前 umask 取 0666 的默认权限。"""
    try:
        return path.stat().st_mode & 0o7777
    except OSError:
        mask = os.umask(0)
        os.umask(mask)
        return 0o666 & ~mask


def write_zip_atomic(path: Path, entries: dict[str, bytes]) -> None:
    """原子写回 zip；保持 [Content_Types].xml 在首位，便于 Office 尽早识别。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    ordered = sorted(entries.items(), key=lambda item: (item[0] != "[Content_Types].xml", item[0]))
    fd, temp_name = tempfile.mkstemp(prefix=".ppt-", suffix=".pptx", dir=str(path.parent))
    os.close(fd)
    try:
        with zipfile.ZipFile(temp_name, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for name, data in ordered:
                info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data, compresslevel=6)
        os.chmod(temp_name, output_file_mode(path))
        os.replace(temp_name, path)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


def slide_parts(names: list[str]) -> list[tuple[int, str]]:
    parts: list[tuple[int, str]] = []
    for name in names:
        match = re.fullmatch(r"ppt/slides/slide(\d+)\.xml", name)
        if match:
            parts.append((int(match.group(1)), name))
    return sorted(parts)


def slide_rels_name(slide_name: str) -> str:
    directory, filename = slide_name.rsplit("/", 1)
    return f"{directory}/_rels/{filename}.rels"


def resolve_target(source_part: str, target: str) -> str:
    """把 rels 中的相对 Target 解析为包内条目名；source_part 可以是 parts 或 .rels 路径。"""
    source = source_part
    if source.endswith(".rels") and ("/_rels/" in source or source.startswith("_rels/")):
        directory = source[: source.rfind("_rels/")].rstrip("/")
        base_parts = [p for p in directory.split("/") if p] if directory else []
    else:
        directory = source.rsplit("/", 1)[0] if "/" in source else ""
        base_parts = [p for p in directory.split("/") if p]
    if target.startswith("/"):
        stack: list[str] = []
        target = target.lstrip("/")
    else:
        stack = list(base_parts)
    for segment in target.split("/"):
        if segment in ("", "."):
            continue
        if segment == "..":
            if stack:
                stack.pop()
            continue
        stack.append(segment)
    return "/".join(stack)


def rels_of(entries: dict[str, bytes], part_name: str) -> dict[str, tuple[str, str]]:
    """返回 part 的关系表：rId -> (type, target)。缺失 rels 返回空表。"""
    directory, filename = part_name.rsplit("/", 1)
    rels_name = f"{directory}/_rels/{filename}.rels"
    data = entries.get(rels_name)
    if not data:
        return {}
    root = parse_xml(data)
    result: dict[str, tuple[str, str]] = {}
    for rel in root.findall(qn("rel:Relationship")):
        rid = rel.get("Id")
        if rid:
            result[rid] = (rel.get("Type", ""), rel.get("Target", ""))
    return result


def ordered_slide_parts(entries: dict[str, bytes]) -> list[str]:
    """按 presentation.xml 的 sldIdLst + 关系解析真实放映顺序的 slide 部件名。"""
    presentation = entries.get("ppt/presentation.xml")
    if presentation is None:
        return [name for _, name in slide_parts(list(entries))]
    root = parse_xml(presentation)
    rels = rels_of(entries, "ppt/presentation.xml")
    ordered: list[str] = []
    seen: set[str] = set()
    sld_list = root.find(qn("p:sldIdLst"))
    if sld_list is not None:
        for sld in sld_list.findall(qn("p:sldId")):
            rid = sld.get(qn("r:id"))
            if not rid or rid not in rels:
                continue
            resolved = resolve_target("ppt/presentation.xml", rels[rid][1])
            if resolved in entries and resolved not in seen:
                ordered.append(resolved)
                seen.add(resolved)
    if not ordered:
        return [name for _, name in slide_parts(list(entries))]
    return ordered


def slide_shape_ids(slide_root: etree._Element) -> list[str]:
    """按文档顺序取幻灯片顶层形状的 cNvPr/@id（供动画注入选择目标）。"""
    ids: list[str] = []
    sp_tree = slide_root.find(f"{qn('p:cSld')}/{qn('p:spTree')}")
    if sp_tree is None:
        return ids
    for child in sp_tree:
        local = etree.QName(child).localname
        if local not in {"sp", "pic", "graphicFrame", "grpSp", "cxnSp"}:
            continue
        c_nv_pr = child.find(".//" + qn("p:cNvPr"))
        if c_nv_pr is None:
            continue
        value = c_nv_pr.get("id")
        if value and value.isdigit():
            ids.append(value)
    return ids


def slide_all_shape_ids(slide_root: etree._Element) -> list[str]:
    """取幻灯片内所有形状（含组合内子形状）的 cNvPr/@id，用于校验动画目标。"""
    ids: list[str] = []
    sp_tree = slide_root.find(f"{qn('p:cSld')}/{qn('p:spTree')}")
    if sp_tree is None:
        return ids
    for child in sp_tree:
        local = etree.QName(child).localname
        if local not in {"sp", "pic", "graphicFrame", "grpSp", "cxnSp"}:
            continue
        for c_nv_pr in child.iter(qn("p:cNvPr")):
            value = c_nv_pr.get("id")
            if value and value.isdigit():
                ids.append(value)
    return ids


def print_error(error: Exception, *, as_json: bool = False) -> int:
    if as_json:
        import json

        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
    else:
        print(f"ERROR: {error}", file=os.sys.stderr)
    return 1
