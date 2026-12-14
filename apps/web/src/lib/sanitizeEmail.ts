import DOMPurify from "dompurify";

const remoteUrl = /^(https?:)?\/\//i;
const remoteCssUrl = /url\(\s*['"]?\s*(https?:)?\/\//i;
const remoteCssImport = /@import\s*['"]\s*(https?:)?\/\//i;
const remoteCss = (css: string) => remoteCssUrl.test(css) || remoteCssImport.test(css);

export interface SanitizedEmail {
  readonly html: string;
  readonly blockedRemote: number;
}

export const sanitizeEmailHtml = (html: string, allowRemote: boolean): SanitizedEmail => {
  let blockedRemote = 0;
  const purifier = DOMPurify(window);
  purifier.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
    if (allowRemote) return;
    for (const attribute of ["src", "srcset", "background", "poster"]) {
      const value = node.getAttribute(attribute);
      if (
        value !== null &&
        (remoteUrl.test(value.trim()) || (attribute === "srcset" && /https?:\/\//i.test(value)))
      ) {
        node.removeAttribute(attribute);
        node.setAttribute(`data-blocked-${attribute}`, value);
        blockedRemote++;
      }
    }
    const style = node.getAttribute("style");
    if (style !== null && remoteCssUrl.test(style)) {
      node.setAttribute("style", style.replace(/url\([^)]*\)/gi, "none"));
      blockedRemote++;
    }
  });
  purifier.addHook("uponSanitizeElement", (node, data) => {
    if (
      !allowRemote &&
      data.tagName === "style" &&
      node.textContent !== null &&
      remoteCss(node.textContent)
    ) {
      node.textContent = node.textContent
        .replace(/@import[^;]+;/gi, "")
        .replace(/url\([^)]*\)/gi, "none");
      blockedRemote++;
    }
  });
  const clean = purifier.sanitize(html, {
    WHOLE_DOCUMENT: false,
    FORCE_BODY: true,
    FORBID_TAGS: [
      "script",
      "iframe",
      "object",
      "embed",
      "form",
      "input",
      "button",
      "textarea",
      "select",
      "base",
      "meta",
      "link",
    ],
    FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover"],
    ADD_TAGS: ["style"],
    ALLOW_DATA_ATTR: false,
  });
  return { html: clean, blockedRemote };
};

export const contentSecurityPolicy = (allowRemote: boolean) =>
  allowRemote
    ? "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline' https: http:; font-src data: https: http:; media-src https: http:"
    : "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";

export const emailDocument = (body: string, allowRemote: boolean, dark: boolean) => `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(allowRemote)}">
<base target="_blank">
<style>
  html,body{margin:0;padding:0}
  body{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:${dark ? "#e8e6ea" : "#1f1d22"};word-wrap:break-word;overflow-wrap:anywhere;padding:4px 2px}
  img{max-width:100%;height:auto}
  table{max-width:100%}
  pre{white-space:pre-wrap}
  a{color:${dark ? "#e879f9" : "#a21caf"}}
</style></head><body>${body}</body></html>`;
