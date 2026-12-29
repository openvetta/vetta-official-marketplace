import { describe, expect, it } from "vitest";
import { detectProvider, isEmailAddress, normalizePassword } from "../domain/mail-providers";
import { addressIn, replyRecipients, replySubject, splitRecipients } from "../domain/recipients";
import en from "../../locales/en.json";
import zh from "../../locales/zh.json";
import { mail } from "./host-double";

describe("recipients", () => {
  it("splits typed lists without breaking quoted names", () => {
    expect(splitRecipients('"Doe, Jane" <jane@a.example>, bob@b.example；c@c.example')).toEqual(['"Doe, Jane" <jane@a.example>', "bob@b.example", "c@c.example"]);
    expect(addressIn("Jane <jane@a.example>")).toBe("jane@a.example");
    expect(addressIn("Jane")).toBeUndefined();
  });

  it("continues with the other side when answering one's own mail", () => {
    const own = mail("a", { from: [{ address: "ME@gmail.com" }], to: [{ address: "wang@client.example" }], cc: [{ address: "me@gmail.com" }, { address: "x@y.example" }] });
    expect(replyRecipients(own, "me@gmail.com", true)).toEqual({ to: ["wang@client.example"], cc: ["x@y.example"] });
  });

  it("prefers Reply-To and does not stack Re:", () => {
    expect(replyRecipients(mail("a", { replyTo: [{ address: "desk@client.example" }] }), "me@gmail.com", false)).toEqual({ to: ["desk@client.example"], cc: [] });
    expect(replySubject("回复：周五")).toBe("回复：周五");
  });
});

describe("providers", () => {
  it("knows each NetEase domain's own servers", () => {
    expect(detectProvider("a@126.com")?.imap.host).toBe("imap.126.com");
    expect(detectProvider("a@163.com")?.smtp.host).toBe("smtp.163.com");
    expect(detectProvider("a@corp.example")).toBeUndefined();
  });

  it("drops the spaces shown in app passwords only where they are decoration", () => {
    expect(normalizePassword(detectProvider("a@gmail.com"), " abcd efgh ")).toBe("abcdefgh");
    expect(normalizePassword(undefined, " my pass ")).toBe("my pass");
    expect(isEmailAddress("a@b")).toBe(false);
  });
});

it("has every text in both languages", () => {
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
});
