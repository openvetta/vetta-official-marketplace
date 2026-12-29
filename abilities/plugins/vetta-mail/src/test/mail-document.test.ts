import { describe, expect, it } from "vitest";
import { buildMailDocument } from "../domain/mail-document";

const open = (html: string, remoteImages = false) => {
  const built = buildMailDocument(html, remoteImages);
  return { ...built, page: new DOMParser().parseFromString(built.source, "text/html") };
};

describe("showing a stranger's HTML", () => {
  it("drops everything that could run, submit, embed or redirect", () => {
    const { page, source } = open(`<html><head><base href="https://evil.example"><meta http-equiv="refresh" content="0;url=https://evil.example"><link rel="stylesheet" href="https://evil.example/a.css"><script>steal()</script></head>
      <body onload="steal()"><img src="x" onerror="steal()"><a href="javascript:steal()">go</a><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input name="password"></form><svg onload="steal()"></svg><p>Hello</p></body></html>`);
    expect(page.querySelectorAll("script, base, link, iframe, form, input, svg, object, meta[http-equiv=refresh]")).toHaveLength(0);
    expect(source).not.toMatch(/steal|javascript:|evil\.example/u);
    expect(page.body.textContent).toContain("Hello");
  });

  it("loads nothing from the internet until asked, and says so", () => {
    const html = '<style>.hero{background:url(https://shop.example/bg.png)}</style><img src="https://shop.example/a.png" srcset="https://shop.example/a2.png 2x" alt="Sale"><img src="data:image/png;base64,AAAA">';
    const closed = open(html);
    expect(closed.blockedImages).toBe(true);
    expect(closed.source).not.toMatch(/<img[^>]+shop\.example/u);
    expect(closed.page.body.textContent).toContain("Sale");
    expect(closed.page.querySelector("meta[http-equiv]")?.getAttribute("content")).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    const opened = open(html, true);
    expect(opened.blockedImages).toBe(false);
    expect(opened.page.querySelector("img[alt=Sale]")?.getAttribute("src")).toBe("https://shop.example/a.png");
  });

  it("removes tracking pixels for good and does not ask about them", () => {
    const html = '<p>Hi</p><img src="https://t.example/open.gif" width="1" height="1"><img src="https://t.example/o2.gif" style="width:0px;height:0px">';
    expect(open(html).blockedImages).toBe(false);
    expect(open(html, true).source).not.toContain("t.example");
  });

  it("puts the policy before the sender's own styles and keeps those", () => {
    const { page } = open("<html><head><style>td{color:red}</style></head><body><table><tr><td>42</td></tr></table></body></html>");
    expect(page.head.firstElementChild?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(page.head.lastElementChild?.textContent).toBe("td{color:red}");
  });

  it("uses Vetta's colours only for mail that brings none", () => {
    expect(open('<div dir="ltr">Friday works.<br><a href="https://a.example">link</a></div>').plain).toBe(true);
    expect(open('<div style="font-size:14px;line-height:1.6">x</div>').plain).toBe(true);
    expect(open('<div style="font-size:14px;color:#333">x</div>').plain).toBe(false);
    expect(open('<table bgcolor="#fff"><tr><td>x</td></tr></table>').plain).toBe(false);
    expect(open("<style>body{background-color:#f5f5f5}</style><p>x</p>").plain).toBe(false);
  });

  it("shows where a link really goes and leaves the text of the mail alone", () => {
    const { page } = open('<a href="https://evil.example/login">https://bank.example</a><p style="min-height:100vh">Use 100vh here</p>');
    expect(page.querySelector("a")?.title).toBe("https://evil.example/login");
    expect(page.querySelector("p")?.getAttribute("style")).toBe("min-height:800px");
    expect(page.querySelector("p")?.textContent).toBe("Use 100vh here");
  });
});
