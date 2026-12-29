import DOMPurify from "dompurify";

export interface MailDocument {
  /** A complete page for the `srcdoc` of a frame that does not allow scripts. */
  source: string;
  /** The mail wants images from the internet and `remoteImages` was off. */
  blockedImages: boolean;
  /** The sender chose no colours, so the mail can take Vetta's instead of sitting on white paper. */
  plain: boolean;
}

const REMOTE = /^\s*(?:https?:)?\/\//iu;
const REMOTE_CSS_URL = /url\(\s*["']?\s*(?:https?:)?\/\//iu;
const SETS_COLOUR = /(?:^|[;{\s"'])(?:background(?:-color|-image)?|color)\s*:/iu;

const PAGE_STYLE = `
html{overflow-x:auto;overflow-y:hidden;color-scheme:light}
html,body{height:auto!important;min-height:0!important;max-height:none!important}
body{margin:0!important;font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:break-word}
img{max-width:100%}
pre{white-space:pre-wrap}
`;
const PAPER_STYLE = "body{padding:24px!important;box-sizing:border-box}";
const PLAIN_STYLE = "html,body{background:transparent}body{color:var(--mail-text,inherit)}a{color:inherit}blockquote{margin:12px 0;padding-left:16px;opacity:.65}";

function isTrackingPixel(image: Element): boolean {
  const size = (name: "width" | "height") => Number.parseFloat(image.getAttribute(name) ?? (image as HTMLElement).style?.getPropertyValue(name) ?? "");
  return size("width") <= 1 || size("height") <= 1;
}

/** An image that is not there: its description, which often is the text of a button, instead of a broken-image mark. */
function replaceWithDescription(image: Element): void {
  image.replaceWith(image.ownerDocument.createTextNode(image.getAttribute("alt") ?? ""));
}

/** `vh` would measure the frame, whose height follows the content: the two would push each other up without end. */
function fixViewportUnits(css: string): string {
  return css.replace(/(\d+(?:\.\d+)?)[sdl]?vh\b/giu, (_match, value: string) => `${Number(value) * 8}px`);
}

/**
 * Turns a stranger's HTML into a page that can only be looked at. Three layers, each enough on its own
 * for scripts: the sanitizer drops them, the page's policy forbids them, and the frame does not run any.
 */
export function buildMailDocument(html: string, remoteImages: boolean): MailDocument {
  const page = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["form", "input", "button", "select", "textarea", "video", "audio", "source", "dialog"],
    ALLOW_DATA_ATTR: false
  }) as HTMLElement;
  const document = page.ownerDocument;
  let blockedImages = false;

  for (const image of page.querySelectorAll("img")) {
    const source = image.getAttribute("src") ?? "";
    const remote = REMOTE.test(source) || image.hasAttribute("srcset");
    if (remote && isTrackingPixel(image)) image.remove();
    else if (remote && !remoteImages) {
      blockedImages = true;
      replaceWithDescription(image);
    } else if (/^\s*cid:/iu.test(source)) replaceWithDescription(image);
  }
  for (const element of page.querySelectorAll("[background]")) if (REMOTE.test(element.getAttribute("background")!) && !remoteImages) blockedImages = true;

  let plain = page.querySelector("[bgcolor],[background],[color],[text]") === null;
  const styles = [...page.querySelectorAll("style")];
  for (const element of [...styles, ...page.querySelectorAll("[style]")]) {
    const css = element.tagName === "STYLE" ? element.textContent ?? "" : element.getAttribute("style")!;
    if (SETS_COLOUR.test(css)) plain = false;
    if (REMOTE_CSS_URL.test(css) && !remoteImages) blockedImages = true;
    const fixed = fixViewportUnits(css);
    if (fixed === css) continue;
    if (element.tagName === "STYLE") element.textContent = fixed;
    else element.setAttribute("style", fixed);
  }
  // Addresses are shown on hover, because the text of a link can name a different one.
  for (const link of page.querySelectorAll("a[href]")) link.setAttribute("title", link.getAttribute("href")!);

  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${remoteImages ? " https: http:" : ""}`;
  const referrer = document.createElement("meta");
  referrer.name = "referrer";
  referrer.content = "no-referrer";
  const style = document.createElement("style");
  style.textContent = PAGE_STYLE + (plain ? PLAIN_STYLE : PAPER_STYLE);
  page.querySelector("head")!.prepend(policy, referrer, style);
  return { source: `<!doctype html>${page.outerHTML}`, blockedImages, plain };
}
