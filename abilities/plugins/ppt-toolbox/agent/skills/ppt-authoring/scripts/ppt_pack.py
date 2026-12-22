#!/usr/bin/env python3
"""把解包/编辑后的目录重新打包为 .pptx（原子写出、确定性条目顺序）。"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse
import os
import tempfile
import zipfile
from pathlib import Path

from _ppt_common import PptError, output_file_mode, print_error

REQUIRED = ("[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml")
SKIP_FILES = {".DS_Store", "Thumbs.db", "desktop.ini"}
SKIP_DIRS = {"__pycache__", ".git"}


def _collect(root: Path, output: Path) -> list[Path]:
    files: list[Path] = []
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root)
        if any(part in SKIP_DIRS for part in relative.parts):
            continue
        if path.is_symlink():
            raise PptError(f"目录中存在符号链接：{relative.as_posix()}")
        if path.is_dir():
            continue
        if path.name in SKIP_FILES or path.name.startswith("~$"):
            continue
        if path.resolve() == output:
            continue
        files.append(path)
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help="解包后的目录")
    parser.add_argument("output", nargs="?", help="输出 .pptx 路径（缺省为同目录 <目录名>.pptx）")
    args = parser.parse_args()
    try:
        root = Path(args.input).expanduser().resolve()
        if not root.is_dir():
            raise PptError(f"目录不存在：{root}")
        for required in REQUIRED:
            if not (root / required).is_file():
                raise PptError(f"不是可打包的 PPTX 目录，缺少：{required}")
        output = Path(args.output).expanduser().resolve() if args.output else root.parent / f"{root.name}.pptx"
        if output.suffix.lower() not in (".pptx", ".pptm"):
            raise PptError(f"输出必须以 .pptx / .pptm 结尾：{output}")
        files = _collect(root, output)
        output.parent.mkdir(parents=True, exist_ok=True)
        fd, temp_name = tempfile.mkstemp(prefix=".ppt-pack-", suffix=".pptx", dir=str(output.parent))
        os.close(fd)
        try:
            with zipfile.ZipFile(temp_name, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
                for path in files:
                    relative = path.relative_to(root).as_posix()
                    info = zipfile.ZipInfo(relative, date_time=(1980, 1, 1, 0, 0, 0))
                    info.compress_type = zipfile.ZIP_DEFLATED
                    info.external_attr = 0o100644 << 16
                    archive.writestr(info, path.read_bytes(), compresslevel=6)
            os.chmod(temp_name, output_file_mode(output))
            os.replace(temp_name, output)
        except BaseException:
            try:
                os.unlink(temp_name)
            except OSError:
                pass
            raise
        print(f"Packed {len(files)} files -> {output} ({output.stat().st_size} bytes)")
        return 0
    except PptError as error:
        return print_error(error)
    except OSError as error:
        return print_error(PptError(f"打包失败：{error}"))


if __name__ == "__main__":
    raise SystemExit(main())
