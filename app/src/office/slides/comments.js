// Comments of PowerPoint and Impress files. Both place a comment at a point of the slide, so a comment on an object is
// written at the object's corner and finds its object again by that point. Pure (no DOM).
//
//   placeOf(deck, anchor) → { slide: index, x, y }          px
//   anchorAt(deck, slideIndex, x, y) → anchor
//   readPptxComments({ deck, slidePaths, relsOf, xml }) → FileComment[]
//   pptxCommentFiles(deck, comments) → { bySlide: Map<index, target>, authors: bool, files, ct }
// PowerPoint's current comment format is read; the classic one is written, because every version opens it. It has no
// resolved state (app.js tells the user).
import { find, findAll, child, children, attr, textOf, esc, escAttr } from "../../engine/office/xml.js";
import { localTime, parseTime } from "../../engine/office/comments.js";
import { slideTitle } from "./model.js";

const EMU = 9525;
const POS = 6; // classic comment positions are 1/576 inch
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const P15 = "http://schemas.microsoft.com/office/powerpoint/2012/main";

export function placeOf(deck, a) {
  const m = /^(?:slide:|obj:)([^/]+)(?:\/(.+))?$/.exec(a?.item || "");
  const slide = Math.max(0, m ? deck.slides.findIndex((s) => s.id === m[1]) : 0);
  const e = m?.[2] ? deck.slides[slide]?.elements.find((x) => x.id === m[2]) : null;
  return e ? { slide, x: e.x, y: e.y } : { slide, x: 0, y: 0 };
}

export function anchorAt(deck, i, x, y) {
  const s = deck.slides[i];
  if (!s) return { kind: "doc" };
  const top = [...s.elements].reverse();
  const e = x || y ? top.find((o) => Math.abs(o.x - x) < 1.5 && Math.abs(o.y - y) < 1.5) || top.find((o) => x > o.x && y > o.y && x < o.x + o.w && y < o.y + o.h) : null;
  const quote = (e?.text || slideTitle(s) || "").replace(/\s+/g, " ").trim().slice(0, 80);
  return { kind: "item", item: e ? `obj:${s.id}/${e.id}` : `slide:${s.id}`, ...(quote ? { quote } : {}) };
}

export function readPptxComments({ deck, slidePaths, relsOf, xml }) {
  const out = [];
  const authors = new Map();
  for (const el of findAll(xml("ppt/commentAuthors.xml"), "cmAuthor")) authors.set(attr(el, "id"), attr(el, "name") || "");
  for (const el of findAll(xml("ppt/authors.xml"), "author")) authors.set(attr(el, "id"), attr(el, "name") || "");
  const body = (el) => findAll(child(el, "txBody"), "p").map((p) => findAll(p, "t").map(textOf).join("")).join("\n").trim();
  slidePaths.forEach((path, i) => {
    const roots = new Map(); // author:idx → comment (classic replies name their parent this way)
    for (const r of Object.values(relsOf(path)).filter((x) => /\/comments$/.test(x.type))) {
      const doc = xml(r.path);
      for (const el of findAll(doc, "cm")) {
        const author = authors.get(attr(el, "authorId")) || "";
        const modern = child(el, "txBody");
        if (modern) {
          const box = shapeBox(xml(path), attr(find(el, "spMk"), "id"));
          const c = { anchor: anchorAt(deck, i, box?.x || 0, box?.y || 0), author, ts: parseTime(attr(el, "created"), "Z"), text: body(el), ...(attr(el, "status") === "resolved" ? { resolved: true } : {}) };
          const replies = findAll(child(el, "replyLst"), "reply").map((x) => ({ author: authors.get(attr(x, "authorId")) || "", ts: parseTime(attr(x, "created"), "Z"), text: body(x) }));
          if (replies.length) c.replies = replies;
          out.push(c);
          continue;
        }
        const msg = { author, ts: parseTime(attr(el, "dt")), text: textOf(child(el, "text")).trim() };
        const up = find(el, "parentCm");
        const parent = up && roots.get(`${attr(up, "authorId")}:${attr(up, "idx")}`);
        if (parent) (parent.replies ||= []).push(msg);
        else {
          const pos = child(el, "pos");
          const c = { anchor: anchorAt(deck, i, (Number(attr(pos, "x")) || 0) / POS, (Number(attr(pos, "y")) || 0) / POS), ...msg };
          roots.set(`${attr(el, "authorId")}:${attr(el, "idx")}`, c);
          out.push(c);
        }
      }
    }
  });
  return out.filter((c) => c.text);
}

/** Position of the shape with this id on a slide part, in px. */
function shapeBox(doc, id) {
  if (!id) return null;
  for (const n of ["sp", "pic", "graphicFrame", "cxnSp"])
    for (const el of findAll(doc, n)) {
      if (attr(find(children(el)[0], "cNvPr"), "id") !== id) continue;
      const off = find(find(el, "xfrm"), "off");
      return off ? { x: Number(attr(off, "x")) / EMU, y: Number(attr(off, "y")) / EMU } : null;
    }
  return null;
}

export function pptxCommentFiles(deck, comments) {
  const bySlide = new Map();
  const authors = new Map(); // name → { id, last }
  const xmlOf = new Map();
  const cm = (m, pos, parent) => {
    const name = m.author || "?";
    if (!authors.has(name)) authors.set(name, { id: authors.size, last: 0 });
    const a = authors.get(name);
    const idx = ++a.last;
    const ext = parent ? `<p:extLst><p:ext uri="{C676402C-5697-4E1C-873F-D02D1690AC5C}"><p15:threadingInfo xmlns:p15="${P15}" timeZoneBias="0"><p15:parentCm authorId="${parent.id}" idx="${parent.idx}"/></p15:threadingInfo></p:ext></p:extLst>` : "";
    return { id: a.id, idx, xml: `<p:cm authorId="${a.id}" dt="${localTime(m.ts)}.000" idx="${idx}"><p:pos x="${pos.x}" y="${pos.y}"/><p:text>${esc(m.text)}</p:text>${ext}</p:cm>` };
  };
  for (const c of comments || []) {
    const at = placeOf(deck, c.anchor);
    const pos = { x: Math.round(at.x * POS), y: Math.round(at.y * POS) };
    const root = cm(c, pos, null);
    xmlOf.set(at.slide, (xmlOf.get(at.slide) || "") + root.xml + (c.replies || []).map((r) => cm(r, pos, root).xml).join(""));
  }
  const files = [];
  const ct = [];
  for (const [i, body] of xmlOf) {
    const n = i + 1;
    bySlide.set(i, `../comments/comment${n}.xml`);
    files.push([`ppt/comments/comment${n}.xml`, `${HEAD}<p:cmLst xmlns:p="${P}">${body}</p:cmLst>`]);
    ct.push([`/ppt/comments/comment${n}.xml`, "application/vnd.openxmlformats-officedocument.presentationml.comments+xml"]);
  }
  if (authors.size) {
    const list = [...authors].map(([name, a]) => `<p:cmAuthor id="${a.id}" name="${escAttr(name)}" initials="${escAttr(name.slice(0, 1))}" lastIdx="${a.last}" clrIdx="${a.id % 8}"/>`).join("");
    files.push(["ppt/commentAuthors.xml", `${HEAD}<p:cmAuthorLst xmlns:p="${P}">${list}</p:cmAuthorLst>`]);
    ct.push(["/ppt/commentAuthors.xml", "application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml"]);
  }
  return { bySlide, authors: authors.size > 0, files, ct };
}
