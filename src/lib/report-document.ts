import DOMPurify from "dompurify";

// Keep the same restrictions in the exported file as in the preview.
// Never insert a user's HTML into the editor DOM or serve the original as text/html.
const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; " +
  "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; script-src 'none'";

export function reportDocument(html: string): string {
  if (typeof window === "undefined" || !DOMPurify.isSupported) return "";
  const root = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true, RETURN_DOM: true, USE_PROFILES: { html: true, svg: true, svgFilters: true },
    FORBID_TAGS: ["meta", "base", "link", "iframe", "object", "embed", "script", "form", "textarea", "video", "audio", "source", "picture", "template"],
    FORBID_ATTR: ["action", "formaction", "target", "ping", "srcset", "download", "autofocus", "contenteditable", "srcdoc"],
  });
  if (!root) return "";
  for (const node of root.querySelectorAll("[href], [src], [*|href], input")) {
    for (const attr of Array.from(node.attributes)) {
      if (attr.localName === "href" && !attr.value.startsWith("#")) node.removeAttributeNode(attr);
      if (attr.localName === "src" && !/^data:image\//i.test(attr.value)) node.removeAttributeNode(attr);
    }
    if (node.localName === "input" && !["checkbox", "radio"].includes(node.getAttribute("type") || "")) node.remove();
  }
  const head = root.querySelector("head");
  const body = root.querySelector("body");
  if (!body) return "";
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    '<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>html{font:15px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}img,svg{max-width:100%}body{color:#1d2939;background:white}</style>' +
    (head?.innerHTML ?? "") + "</head>" + body.outerHTML + "</html>";
}
