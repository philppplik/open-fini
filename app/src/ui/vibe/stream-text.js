// Text of the assistant while it is written: calm, without jumps, and cheap for long answers.
//   const s = createStream(el, { instant, onGrow })     `instant()`: no gradual reveal (reduced motion)
//   s.push(delta) / s.finish() / s.text
// Finished blocks are rendered once and stay; only the last one is drawn again, at most once per frame.
import { h } from "../../core/util.js";
import { renderMarkdown } from "./markdown.js";

const FENCE = /^[ \t]*```/gm;

/** Up to where `text` cannot change its look any more: after a blank line, outside of code, before a plain paragraph or heading. */
export function stableEnd(text, from = 0) {
  let at = text.length;
  while ((at = text.lastIndexOf("\n\n", at - 1)) > from) {
    const rest = text.slice(at + 2);
    if (/^(#{1,5} |[\p{L}\p{N}“"„(])/u.test(rest) && !/^\d+[.)]/.test(rest) && (text.slice(from, at).match(FENCE) || []).length % 2 === 0) return at + 2;
  }
  return from;
}

/** Closes what is still being written, so that no stray ** or ` flashes up. */
export function closeOpen(text) {
  if ((text.match(FENCE) || []).length % 2) return text;
  const line = text.slice(text.lastIndexOf("\n") + 1);
  if ((line.match(/`/g) || []).length % 2) return line.endsWith("`") ? text.slice(0, -1) : `${text}\``;
  if ((line.match(/\*\*/g) || []).length % 2) return line.endsWith("**") ? text.slice(0, -2) : `${text.replace(/\*$/, "")}**`;
  return text.replace(/\[([^\]\n]{0,500})\]\([^)\s]*$/, "$1");
}

export function createStream(el, { instant = () => false, onGrow = () => {} } = {}) {
  let text = "";
  let shown = 0;
  let stable = 0; // characters whose nodes are final
  let kept = 0; // number of those nodes
  let timer = 0;
  let root = h("div.of-md");
  el.append(root);

  function draw() {
    const now = text.slice(0, shown);
    const end = stableEnd(now, stable);
    while (root.childNodes.length > kept) root.lastChild.remove();
    if (end > stable) {
      root.append(...renderMarkdown(now.slice(stable, end)).childNodes);
      stable = end;
      kept = root.childNodes.length;
    }
    root.append(...renderMarkdown(closeOpen(now.slice(stable))).childNodes);
    onGrow();
  }
  function step() {
    timer = 0;
    const left = text.length - shown;
    if (!left) return;
    shown = instant() || document.hidden ? text.length : Math.min(text.length, shown + Math.max(2, Math.ceil(left / 7)));
    if (/[\uD800-\uDBFF]/.test(text[shown - 1])) shown = Math.min(text.length, shown + 1);
    draw();
    if (shown < text.length) next();
  }
  // a hidden window gets no frames, but its text must go on
  const next = () => (timer ||= document.hidden ? setTimeout(step, 100) : requestAnimationFrame(step));

  return {
    get text() {
      return text;
    },
    push(delta) {
      text += delta;
      next();
    },
    finish() {
      cancelAnimationFrame(timer);
      clearTimeout(timer);
      timer = 0;
      if (!root) return;
      root.replaceWith((root = renderMarkdown(text)));
      root = null;
      onGrow();
    },
  };
}
