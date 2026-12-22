"""Regression tests for the ppt-authoring Python toolchain."""
from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[2] / "agent" / "skills" / "ppt-authoring" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import _ppt_common  # noqa: E402
import ppt_animations  # noqa: E402
import ppt_lib  # noqa: E402
import ppt_reader  # noqa: E402
import ppt_unpack  # noqa: E402
import ppt_validate  # noqa: E402

SAMPLE_SLIDE = b"""<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<p:cSld><p:spTree>
<p:nvGrpSpPr/><p:grpSpPr/>
<p:grpSp><p:nvGrpSpPr><p:cNvPr id="2" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
  <p:sp><p:nvSpPr><p:cNvPr id="5" name="inner"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>
</p:grpSp>
<p:sp><p:nvSpPr><p:cNvPr id="7" name="top"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>
</p:spTree></p:cSld></p:sld>"""


def make_deck(path: Path) -> None:
    prs = ppt_lib.new_deck()
    first = ppt_lib.blank_slide(prs)
    ppt_lib.add_text(first, "First", x=1, y=1, w=5, h=1)
    second = ppt_lib.blank_slide(prs)
    ppt_lib.add_text(second, "Second", x=1, y=1, w=5, h=1)
    ppt_lib.save(prs, path)


def run_script(name: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPTS / name), *args],
        capture_output=True,
        text=True,
        check=False,
    )


class CommonTests(unittest.TestCase):
    def test_resolve_target_handles_root_and_nested_rels(self) -> None:
        self.assertEqual(_ppt_common.resolve_target("_rels/.rels", "ppt/presentation.xml"), "ppt/presentation.xml")
        self.assertEqual(
            _ppt_common.resolve_target("ppt/slides/_rels/slide1.xml.rels", "../media/image1.png"),
            "ppt/media/image1.png",
        )
        self.assertEqual(
            _ppt_common.resolve_target("ppt/presentation.xml", "slides/slide2.xml"),
            "ppt/slides/slide2.xml",
        )

    def test_ordered_slide_parts_follows_presentation_order(self) -> None:
        entries = {
            "ppt/presentation.xml": (
                b'<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
                b'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                b'<p:sldIdLst><p:sldId id="257" r:id="rId2"/><p:sldId id="256" r:id="rId1"/></p:sldIdLst>'
                b"</p:presentation>"
            ),
            "ppt/_rels/presentation.xml.rels": (
                b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                b'<Relationship Id="rId1" Type="t" Target="slides/slide1.xml"/>'
                b'<Relationship Id="rId2" Type="t" Target="slides/slide2.xml"/>'
                b"</Relationships>"
            ),
            "ppt/slides/slide1.xml": SAMPLE_SLIDE,
            "ppt/slides/slide2.xml": SAMPLE_SLIDE,
        }
        self.assertEqual(
            _ppt_common.ordered_slide_parts(entries),
            ["ppt/slides/slide2.xml", "ppt/slides/slide1.xml"],
        )

    def test_shape_ids_include_nested_group_shapes_for_validation(self) -> None:
        root = _ppt_common.parse_xml(SAMPLE_SLIDE)
        self.assertEqual(_ppt_common.slide_shape_ids(root), ["2", "7"])
        self.assertEqual(_ppt_common.slide_all_shape_ids(root), ["2", "5", "7"])


class UnpackTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="ppt-test-"))

    def tearDown(self) -> None:
        shutil.rmtree(self.temp, ignore_errors=True)

    def test_safe_parts_rejects_traversal_and_windows_drive_paths(self) -> None:
        for bad in ("../evil.txt", "/etc/passwd", "C:/evil.txt", "a\\..\\b", "a:b.txt"):
            with self.assertRaises(_ppt_common.PptError, msg=bad):
                ppt_unpack._safe_parts(bad)
        self.assertEqual(ppt_unpack._safe_parts("ppt/slides/slide1.xml"), ("ppt", "slides", "slide1.xml"))

    def test_unpack_handles_directory_entries(self) -> None:
        archive = self.temp / "dirs.pptx"
        with zipfile.ZipFile(archive, "w") as handle:
            handle.writestr("[Content_Types].xml", b"<Types/>")
            handle.writestr("ppt/", b"")
            handle.writestr("ppt/presentation.xml", b"<p:presentation/>")
        target = self.temp / "out"
        result = run_script("ppt_unpack.py", str(archive), str(target))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((target / "ppt" / "presentation.xml").is_file())
        self.assertTrue((target / "ppt").is_dir())

    def test_force_keeps_existing_directory_when_input_is_invalid(self) -> None:
        target = self.temp / "work"
        target.mkdir()
        (target / "[Content_Types].xml").write_text("<Types/>")
        (target / "keep.txt").write_text("important")
        bad = self.temp / "bad.pptx"
        bad.write_text("not a zip")
        result = run_script("ppt_unpack.py", str(bad), str(target), "--force")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((target / "keep.txt").read_text(), "important")

    def test_unpack_rejects_windows_drive_entry(self) -> None:
        archive = self.temp / "win.pptx"
        with zipfile.ZipFile(archive, "w") as handle:
            handle.writestr("[Content_Types].xml", b"<Types/>")
            handle.writestr("C:/evil.txt", b"x")
        target = self.temp / "out"
        result = run_script("ppt_unpack.py", str(archive), str(target))
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.temp / "C:").exists())


class ToolchainTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="ppt-test-"))
        self.deck = self.temp / "deck.pptx"
        make_deck(self.deck)

    def tearDown(self) -> None:
        shutil.rmtree(self.temp, ignore_errors=True)

    def test_reader_json_slide_out_of_range_is_json_error(self) -> None:
        result = run_script("ppt_reader.py", str(self.deck), "--slide", "99", "--json")
        self.assertNotEqual(result.returncode, 0)
        payload = json.loads(result.stdout)
        self.assertFalse(payload["ok"])
        self.assertIn("99", payload["error"])

    def test_animations_out_keeps_input_unchanged(self) -> None:
        original = self.deck.read_bytes()
        output = self.temp / "animated.pptx"
        result = run_script(
            "ppt_animations.py", str(self.deck), "--transition", "fade", "--animate", "fade", "--out", str(output)
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.deck.read_bytes(), original)
        self.assertTrue(output.is_file())
        report = ppt_validate.validate(_ppt_common.read_zip(output))
        self.assertTrue(report["ok"], report["errors"])
        deck = ppt_reader.read_deck(output)
        self.assertEqual(deck["slides"][0]["transition"], "fade")
        self.assertGreaterEqual(deck["slides"][0]["animationTargets"], 1)

    def test_validate_accepts_animation_targeting_grouped_shape(self) -> None:
        root = _ppt_common.parse_xml(SAMPLE_SLIDE)
        root.insert(1, ppt_animations.build_timing(["5"], "fade", 500, 0))
        entries = {
            "[Content_Types].xml": b"<Types/>",
            "_rels/.rels": (
                b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'
            ),
            "ppt/presentation.xml": (
                b'<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
                b'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                b'<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>'
            ),
            "ppt/_rels/presentation.xml.rels": (
                b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                b'<Relationship Id="rId1" Type="t" Target="slides/slide1.xml"/>'
                b"</Relationships>"
            ),
            "ppt/slides/slide1.xml": _ppt_common.serialize_xml(root),
        }
        report = ppt_validate.validate(entries)
        self.assertTrue(report["ok"], report["errors"])

    def test_pack_roundtrip_preserves_mode(self) -> None:
        target = self.temp / "unpacked"
        self.assertEqual(run_script("ppt_unpack.py", str(self.deck), str(target)).returncode, 0)
        out = self.temp / "packed.pptx"
        if os.name != "nt":
            out.write_bytes(b"")
            out.chmod(0o644)
        result = run_script("ppt_pack.py", str(target), str(out))
        self.assertEqual(result.returncode, 0, result.stderr)
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(out.stat().st_mode), 0o644)
        self.assertTrue(ppt_validate.validate(_ppt_common.read_zip(out))["ok"])


class PptLibTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="ppt-test-"))

    def tearDown(self) -> None:
        shutil.rmtree(self.temp, ignore_errors=True)

    def test_hyperlink_rejects_unsafe_scheme(self) -> None:
        prs = ppt_lib.new_deck()
        slide = ppt_lib.blank_slide(prs)
        with self.assertRaises(_ppt_common.PptError):
            ppt_lib.add_text(slide, "click", hyperlink="javascript:alert(1)")
        with self.assertRaises(_ppt_common.PptError):
            ppt_lib.add_text(slide, x=1, y=1, w=3, h=1, runs=[{"text": "x", "hyperlink": "file:///etc/passwd"}])

    def test_hyperlink_written_once_for_runs(self) -> None:
        prs = ppt_lib.new_deck()
        slide = ppt_lib.blank_slide(prs)
        ppt_lib.add_text(slide, "click", x=1, y=1, w=3, h=1, hyperlink="https://example.com")
        xml = slide._element.xml
        self.assertEqual(xml.count("hlinkClick"), 1)

    def test_home_plate_uses_homeplate_geometry(self) -> None:
        prs = ppt_lib.new_deck()
        slide = ppt_lib.blank_slide(prs)
        shape = ppt_lib.add_shape(slide, "homePlate", x=1, y=1, w=2, h=1, fill="FF0000")
        geom = shape._element.spPr.find(ppt_lib.pptx_qn("a:prstGeom"))
        self.assertIsNotNone(geom)
        self.assertEqual(geom.get("prst"), "homePlate")
        with self.assertRaises(_ppt_common.PptError):
            ppt_lib.add_shape(slide, "notAShape", x=1, y=1, w=1, h=1)

    def test_table_rejects_extra_columns_and_row_cells(self) -> None:
        prs = ppt_lib.new_deck()
        slide = ppt_lib.blank_slide(prs)
        with self.assertRaises(_ppt_common.PptError):
            ppt_lib.add_table(slide, ["a", "b"], [["1", "2"]], x=1, y=1, w=4, h=2, col_widths=[1, 1, 1])
        with self.assertRaises(_ppt_common.PptError):
            ppt_lib.add_table(slide, ["a", "b"], [["1", "2", "3"]], x=1, y=1, w=4, h=2)

    def test_save_preserves_existing_mode(self) -> None:
        if os.name == "nt":
            self.skipTest("POSIX permissions only")
        target = self.temp / "deck.pptx"
        target.write_bytes(b"")
        target.chmod(0o644)
        prs = ppt_lib.new_deck()
        ppt_lib.blank_slide(prs)
        ppt_lib.save(prs, target)
        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o644)


if __name__ == "__main__":
    unittest.main()
