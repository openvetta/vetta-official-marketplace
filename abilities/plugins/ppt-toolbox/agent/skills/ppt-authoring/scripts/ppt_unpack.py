#!/usr/bin/env python3
"""解包 .pptx 到目录（等价于 unzip，但带路径穿越防护与覆盖控制）。"""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path, PurePosixPath

from _ppt_common import PptError, ensure_file, print_error, read_zip


def _safe_parts(name: str) -> tuple[str, ...]:
    normalized = name.replace("\\", "/")
    path = PurePosixPath(normalized)
    if path.is_absolute() or any(part == ".." for part in path.parts) or normalized.startswith("/"):
        raise PptError(f"拒绝不安全的 zip 路径：{name}")
    parts = tuple(part for part in path.parts if part and part != ".")
    if not parts:
        raise PptError(f"非法 zip 路径：{name}")
    return parts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help=".pptx / .pptm 文件")
    parser.add_argument("output", help="解包目标目录")
    parser.add_argument("--force", action="store_true", help="目标目录已存在时清空重建")
    args = parser.parse_args()
    try:
        source = ensure_file(args.input)
        target = Path(args.output).expanduser().resolve()
        if target.exists():
            if not args.force:
                raise PptError(f"目标已存在：{target}（加 --force 清空重建）")
            if target.is_dir():
                shutil.rmtree(target)
            else:
                target.unlink()
        target.mkdir(parents=True, exist_ok=True)
        entries = read_zip(source)
        total = 0
        for name, data in entries.items():
            parts = _safe_parts(name)
            destination = target.joinpath(*parts)
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
            total += len(data)
        print(f"Unpacked {len(entries)} files ({total} bytes) -> {target}")
        return 0
    except PptError as error:
        return print_error(error)


if __name__ == "__main__":
    raise SystemExit(main())
