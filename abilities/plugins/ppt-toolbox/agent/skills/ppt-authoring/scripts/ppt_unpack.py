#!/usr/bin/env python3
"""解包 .pptx 到目录（等价于 unzip，但带路径穿越防护与覆盖控制）。"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse
import os
import shutil
import tempfile
from pathlib import Path, PurePosixPath

from _ppt_common import PptError, ensure_file, print_error, read_zip

WINDOWS_INVALID_CHARS = set('<>:"|?*')


def _safe_parts(name: str) -> tuple[str, ...]:
    normalized = name.replace("\\", "/")
    path = PurePosixPath(normalized)
    if path.is_absolute() or any(part == ".." for part in path.parts) or normalized.startswith("/"):
        raise PptError(f"拒绝不安全的 zip 路径：{name}")
    parts = tuple(part for part in path.parts if part and part != ".")
    if not parts:
        raise PptError(f"非法 zip 路径：{name}")
    for part in parts:
        if "\x00" in part or any(char in WINDOWS_INVALID_CHARS for char in part):
            raise PptError(f"拒绝不安全的 zip 路径：{name}")
    return parts


def _is_directory_entry(name: str) -> bool:
    return name.replace("\\", "/").endswith("/")


def _is_protected(target: Path) -> bool:
    home = Path.home().resolve()
    cwd = Path.cwd().resolve()
    root = Path(target.anchor).resolve()
    if target in {root, home, cwd}:
        return True
    return target in cwd.parents or target in home.parents


def _looks_like_unpacked_pptx(path: Path) -> bool:
    return (path / "[Content_Types].xml").is_file() or (path / "ppt" / "presentation.xml").is_file()


def _guard_force_target(target: Path) -> None:
    if not target.exists():
        return
    if not target.is_dir():
        raise PptError(f"目标是文件，拒绝覆盖：{target}")
    if _is_protected(target):
        raise PptError(f"拒绝清空受保护目录：{target}")
    if any(target.iterdir()) and not _looks_like_unpacked_pptx(target):
        raise PptError(
            f"目标目录非空且不像已解包的 PPTX（缺少 [Content_Types].xml），拒绝清空：{target}"
        )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help=".pptx / .pptm 文件")
    parser.add_argument("output", help="解包目标目录")
    parser.add_argument("--force", action="store_true", help="目标目录已存在且像解包的 PPTX 时清空重建")
    args = parser.parse_args()
    target: Path | None = None
    staging: Path | None = None
    backup: Path | None = None
    try:
        source = ensure_file(args.input)
        requested = Path(args.output).expanduser()
        if requested.is_symlink():
            raise PptError(f"目标目录不能是符号链接：{requested}")
        target = requested.resolve()
        if target.exists():
            if not args.force:
                raise PptError(f"目标已存在：{target}（加 --force 仅清空像解包 PPTX 的目录）")
            _guard_force_target(target)
        entries = read_zip(source)
        planned: list[tuple[tuple[str, ...], bytes]] = []
        for name, data in entries.items():
            if _is_directory_entry(name):
                continue
            planned.append((_safe_parts(name), data))
        target.parent.mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix=".ppt-unpack-", dir=str(target.parent)))
        total = 0
        for parts, data in planned:
            destination = staging.joinpath(*parts)
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
            total += len(data)
        if target.exists():
            backup = Path(tempfile.mkdtemp(prefix=".ppt-unpack-old-", dir=str(target.parent)))
            backup.rmdir()
            os.replace(target, backup)
        try:
            os.replace(staging, target)
        except OSError:
            if target is not None and backup is not None and backup.exists() and not target.exists():
                os.replace(backup, target)
                backup = None
            raise
        staging = None
        if backup is not None:
            shutil.rmtree(backup, ignore_errors=True)
            backup = None
        print(f"Unpacked {len(planned)} files ({total} bytes) -> {target}")
        return 0
    except PptError as error:
        return print_error(error)
    except OSError as error:
        return print_error(PptError(f"解包失败：{error}"))
    finally:
        if staging is not None:
            shutil.rmtree(staging, ignore_errors=True)
        if target is not None and backup is not None and backup.exists() and not target.exists():
            os.replace(backup, target)


if __name__ == "__main__":
    raise SystemExit(main())
