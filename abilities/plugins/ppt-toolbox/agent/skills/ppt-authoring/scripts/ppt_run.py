#!/usr/bin/env python3
"""运行一个使用 ppt_lib 的构建/编辑脚本：自动把本 scripts 目录加入 sys.path。"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import runpy
import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) < 2:
        print("用法：python3 ppt_run.py <script.py> [args...]", file=sys.stderr)
        return 2
    script = sys.argv[1]
    scripts_dir = str(Path(__file__).resolve().parent)
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    sys.argv = [script, *sys.argv[2:]]
    try:
        runpy.run_path(script, run_name="__main__")
        return 0
    except SystemExit as exit_error:
        return int(exit_error.code or 0)


if __name__ == "__main__":
    raise SystemExit(main())
