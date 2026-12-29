import { expect, it } from "vitest";
import en from "../../locales/en.json";
import zh from "../../locales/zh.json";
import { kindOf, localName } from "../domain/file-kinds";
import { columnName, toCsv } from "../shared/formatters/csv";

it("names columns and quotes cells as spreadsheets do", () => {
  expect([1, 26, 27, 52, 100, 703].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "CV", "AAA"]);
  expect(toCsv([['say "hi"', "a\nb", "plain"]])).toBe('"say ""hi""","a\nb",plain');
});

it("makes names that cannot leave the folder", () => {
  expect(localName("../../etc/passwd", undefined)).toBe("_.._etc_passwd");
  expect(localName("..", "pdf")).toBe("file.pdf");
  expect(localName("Report.PDF", "pdf")).toBe("Report.PDF");
});

it("tells text from files that need a program", () => {
  expect(["text/csv", "application/json", "image/svg+xml", "text/rtf", "application/pdf", "application/vnd.google-apps.form"].map(kindOf)).toEqual(["text", "text", "text", "binary", "binary", "unsupported"]);
});

it("has every text in both languages", () => {
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
});
