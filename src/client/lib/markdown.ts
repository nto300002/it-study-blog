import { Marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const language = (lang || "").trim().toLowerCase();
      const highlighted =
        language && hljs.getLanguage(language)
          ? hljs.highlight(text, { language }).value
          : hljs.highlightAuto(text).value;

      const label = escapeHtml(language || "text");
      const encodedRaw = encodeURIComponent(text);

      return `<div class="code-block-wrapper">
        <div class="code-block-header">
          <span>${label}</span>
          <button type="button" class="code-copy-btn" data-copy-code="${encodedRaw}">COPY</button>
        </div>
        <pre><code class="hljs">${highlighted}</code></pre>
      </div>`;
    },
  },
});

export function renderSafeMarkdown(markdown: string): string {
  const rawHtml = marked.parse(markdown || "", { async: false });
  return DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ["data-copy-code", "target", "rel"],
  });
}
