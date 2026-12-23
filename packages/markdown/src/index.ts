import MarkdownIt, { type RendererRule } from "markdown-it";

const mono = "font-family:Menlo,Consolas,'Courier New',monospace;font-size:90%;background:#f4f4f5";

const styles = {
  blockquote_open:
    "margin:0 0 0 0.8ex;border-left:2px solid #d4d4d8;padding-left:1ex;color:#52525b",
  code_inline: `${mono};padding:1px 4px;border-radius:3px`,
  table_open: "border-collapse:collapse",
  th_open: "border:1px solid #d4d4d8;padding:4px 8px",
  td_open: "border:1px solid #d4d4d8;padding:4px 8px",
} as const;

const preStyle = `${mono};padding:8px 12px;border-radius:4px;white-space:pre-wrap`;

const safeLink = /^(https?:|mailto:)/i;

const renderToken: RendererRule = (tokens, index, options, _env, self) =>
  self.renderToken(tokens, index, options);

const createBase = () => {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
  md.disable("image");
  md.validateLink = (url) => safeLink.test(url.trim());
  return md;
};

const create = () => {
  const md = createBase();

  for (const [name, style] of Object.entries(styles)) {
    const render = md.renderer.rules[name] ?? renderToken;
    md.renderer.rules[name] = (tokens, index, options, env, self) => {
      const token = tokens[index];
      if (token !== undefined) {
        const existing = token.attrGet("style");
        token.attrSet("style", existing === null ? style : `${String(existing)};${style}`);
      }
      return render(tokens, index, options, env, self);
    };
  }

  for (const name of ["fence", "code_block"]) {
    const original = md.renderer.rules[name];
    if (original === undefined) continue;
    md.renderer.rules[name] = (tokens, index, options, env, self) =>
      original(tokens, index, options, env, self).replace(
        /^<pre(?=[\s>])/,
        `<pre style="${preStyle}"`,
      );
  }

  return md;
};

const createPlain = () => {
  const md = createBase();
  md.renderer.rules["link_open"] = (tokens, index, options, env, self) => {
    const token = tokens[index];
    const href = token?.attrGet("href");
    if (token !== undefined && href !== null && href !== undefined) {
      token.attrSet("title", href);
      token.attrSet("target", "_blank");
      token.attrSet("rel", "noopener noreferrer");
    }
    return renderToken(tokens, index, options, env, self);
  };
  return md;
};

const markdown = create();
const plainMarkdown = createPlain();

export const renderMarkdown = (source: string) => markdown.render(source);

export const renderPlainMarkdown = (source: string) => plainMarkdown.render(source);

const bodyStyle =
  "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f1d22";

export const markdownEmailHtml = (source: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div style="${bodyStyle}">${renderMarkdown(source)}</div></body></html>`;
