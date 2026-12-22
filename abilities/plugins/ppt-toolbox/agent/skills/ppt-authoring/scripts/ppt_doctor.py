#!/usr/bin/env python3
"""环境自检：确认 Python 依赖与可选渲染工具。--install 尝试用 pip 安装缺失依赖。"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse
import json
import os
import shutil
import subprocess

REQUIRED = ("pptx", "lxml", "PIL")
PIP_PACKAGES = {"pptx": "python-pptx", "lxml": "lxml", "PIL": "Pillow"}


def module_version(name: str):
    try:
        module = __import__(name)
        return True, getattr(module, "__version__", "ok")
    except Exception as error:  # noqa: BLE001
        return False, str(error)


def find_soffice() -> str | None:
    candidates = [
        "soffice",
        "libreoffice",
        "/usr/bin/soffice",
        "/usr/local/bin/soffice",
        "/opt/libreoffice/program/soffice",
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    ]
    for candidate in candidates:
        found = shutil.which(candidate) or (candidate if os.path.exists(candidate) else None)
        if found:
            return found
    return None


def find_converter() -> str | None:
    for candidate in (
        "pdftoppm",
        "/opt/homebrew/bin/pdftoppm",
        "/usr/local/bin/pdftoppm",
        "/usr/bin/pdftoppm",
        "mutool",
    ):
        found = shutil.which(candidate)
        if found:
            return found
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--install", action="store_true", help="用 python -m pip 安装缺失的 python 依赖")
    args = parser.parse_args()

    report = {"python": sys.version.split()[0], "modules": {}, "tools": {}}
    missing = []
    for name in REQUIRED:
        ok, detail = module_version(name)
        report["modules"][name] = {"ok": ok, "detail": detail}
        if not ok:
            missing.append(name)

    if args.install and missing:
        packages = [PIP_PACKAGES[name] for name in missing]
        print(f"Installing: {' '.join(packages)}", file=sys.stderr)
        try:
            subprocess.check_call(
                [sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *packages]
            )
        except (subprocess.CalledProcessError, OSError) as error:
            print(f"ERROR: 依赖安装失败：{error}（可手动运行 python3 -m pip install {' '.join(packages)}）", file=sys.stderr)
            return 1
        missing = []
        for name in REQUIRED:
            ok, detail = module_version(name)
            report["modules"][name]["ok"] = ok
            report["modules"][name]["detail"] = detail
            if not ok:
                missing.append(name)

    report["tools"]["soffice"] = find_soffice()
    report["tools"]["pdf_renderer"] = find_converter()
    report["ready"] = len(missing) == 0

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"Python {report['python']}")
        for name, info in report["modules"].items():
            print(f"  {'OK  ' if info['ok'] else 'MISS'} {name}: {info['detail']}")
        print(f"  {'OK  ' if report['tools']['soffice'] else 'MISS'} soffice: {report['tools']['soffice'] or '安装 LibreOffice 后可渲染验收'}")
        print(f"  {'OK  ' if report['tools']['pdf_renderer'] else 'MISS'} pdf_renderer: {report['tools']['pdf_renderer'] or '需要 pdftoppm (poppler) 或 mutool'}")
        if missing:
            packages = " ".join(PIP_PACKAGES[name] for name in missing)
            print(f"\n缺少依赖。安装：python3 -m pip install {packages}")
            print("或运行：python3 \"$SKILL_DIR/scripts/ppt_doctor.py\" --install")
            print("渲染验收为可选；仅创建/编辑只需 python-pptx + lxml。")
        else:
            print("READY")
    return 0 if report["ready"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
