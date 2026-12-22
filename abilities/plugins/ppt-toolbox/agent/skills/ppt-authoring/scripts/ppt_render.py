#!/usr/bin/env python3
"""用 LibreOffice + poppler/mutool 把 .pptx 渲染成逐页 PNG，供 AI/人工做视觉验收。"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import argparse
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from _ppt_common import PptError, ensure_file, print_error
from ppt_doctor import find_converter, find_soffice


def parse_slides(spec: str | None, total: int) -> list[int] | None:
    if not spec or spec.strip().lower() == "all":
        return None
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


def _run(command: list[str], timeout: int = 240) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired as error:
        raise PptError(f"命令执行超时（{timeout}s）：{Path(command[0]).name}") from error


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help=".pptx 文件")
    parser.add_argument("--out", help="输出目录（缺省 ./render/<文件名词干>）")
    parser.add_argument("--dpi", type=int, default=120)
    parser.add_argument("--slides", help="只渲染部分页，如 1,3-5；缺省全部")
    parser.add_argument("--keep-pdf", action="store_true", help="同时保留转换后的 PDF")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        source = ensure_file(args.input)
        soffice = find_soffice()
        if not soffice:
            raise PptError("未找到 LibreOffice（soffice）；请安装后重试，或跳过渲染验收")
        converter = find_converter()
        if not converter:
            raise PptError("未找到 pdftoppm (poppler) 或 mutool；请安装后重试")
        out_dir = Path(args.out).expanduser().resolve() if args.out else Path.cwd() / "render" / source.stem
        out_dir.mkdir(parents=True, exist_ok=True)
        for stale in out_dir.glob("slide-*.png"):
            stale.unlink()
        with tempfile.TemporaryDirectory(prefix="ppt-render-") as temp:
            temp_path = Path(temp)
            completed = _run(
                [soffice, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", temp, str(source)]
            )
            pdf = temp_path / f"{source.stem}.pdf"
            if completed.returncode != 0 or not pdf.is_file():
                raise PptError(f"LibreOffice 转 PDF 失败：{completed.stderr.strip() or completed.stdout.strip()}")
            prefix = temp_path / "page"
            if Path(converter).name.startswith("pdftoppm"):
                completed = _run([converter, "-png", "-r", str(args.dpi), str(pdf), str(prefix)])
            else:
                completed = _run([converter, "draw", "-o", f"{prefix}-%d.png", "-r", str(args.dpi), str(pdf)])
            if completed.returncode != 0:
                raise PptError(f"PDF 转图片失败：{completed.stderr.strip() or completed.stdout.strip()}")
            pages = []
            for image in sorted(
                temp_path.glob("page-*.png"),
                key=lambda p: int(re.search(r"(\d+)\.png$", p.name).group(1)) if re.search(r"(\d+)\.png$", p.name) else 0,
            ):
                number = int(re.search(r"(\d+)\.png$", image.name).group(1))
                pages.append((number, image))
            if not pages:
                raise PptError("渲染结果为空：未生成 PNG")
            selected = parse_slides(args.slides, len(pages))
            outputs = []
            for number, image in pages:
                if selected is not None and number not in selected:
                    continue
                destination = out_dir / f"slide-{number:02d}.png"
                shutil.copyfile(image, destination)
                outputs.append(str(destination))
            if args.keep_pdf:
                shutil.copyfile(pdf, out_dir / f"{source.stem}.pdf")
        result = {"ok": True, "out": str(out_dir), "pages": len(pages), "images": outputs}
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print(f"Rendered {len(outputs)} PNG page(s) -> {out_dir}")
            for path in outputs:
                print(path)
        return 0
    except PptError as error:
        return print_error(error, as_json=args.json)


if __name__ == "__main__":
    raise SystemExit(main())
