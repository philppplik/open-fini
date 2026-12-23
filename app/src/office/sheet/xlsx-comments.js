// Cell comments of Excel workbooks. Excel stores a thread twice: as a note (xl/commentsN.xml with a VML shape, what older
// versions and LibreOffice show) and as a threaded comment (xl/threadedComments, with replies and the resolved state).
// Both are written; when reading, the threaded form wins. Pure (no DOM).
//
//   readXlsxComments({ sheet, rels, resolve, txt, people }) → FileComment[]   (engine/office/comments.js)
//   readPeople(names, txt) → Map<id, name>
//   commentsOf(comments, sheet, first) → [{ ref, comment }]   (also used by ods.js)
//   xlsxCommentWriter() → { sheet(n, comments) → { rels, legacy, files, ct } | null, workbook() → { rel, files, ct } | null }
import { parseXml, find, findAll, children, child, attr, textOf, esc, escAttr } from "../../engine/office/xml.js";
import { isoTime, parseTime } from "../../engine/office/comments.js";
import { parseRef } from "../toolkit/selection.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const TC = "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const OREL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MSREL = "http://schemas.microsoft.com/office/2017/10/relationships";

export function readPeople(names, txt) {
  const out = new Map();
  for (const n of names) if (n.startsWith("xl/persons/")) for (const p of findAll(parseXml(txt(n) || ""), "person")) out.set(attr(p, "id"), attr(p, "displayName") || "");
  return out;
}

export function readXlsxComments({ sheet, rels, resolve, txt, people }) {
  const anchor = (ref) => ({ kind: "item", item: `cell:${sheet.id}!${ref}`, quote: `${sheet.name}!${ref}` });
  const refOf = (el) => String(attr(el, "ref") || "").split(":")[0].replace(/\$/g, "").toUpperCase();
  const threads = new Map();
  const cells = new Set();
  const out = [];
  const parts = (type) => [...rels.values()].filter((r) => type.test(r.type)).map((r) => txt(resolve(r.target))).filter(Boolean).map((s) => parseXml(s));
  for (const doc of parts(/\/threadedComment$/))
    for (const el of findAll(doc, "threadedComment")) {
      const msg = { author: people.get(attr(el, "personId")) || "", ts: parseTime(attr(el, "dT"), "Z"), text: textOf(child(el, "text")).trim() };
      const parent = threads.get(attr(el, "parentId"));
      if (parent) (parent.replies ||= []).push(msg);
      else if (parseRef(refOf(el))) {
        const c = { anchor: anchor(refOf(el)), ...msg, ...(["1", "true"].includes(attr(el, "done")) ? { resolved: true } : {}) };
        threads.set(attr(el, "id"), c);
        cells.add(refOf(el));
        out.push(c);
      }
    }
  for (const doc of parts(/\/comments$/)) {
    const authors = children(find(doc, "authors"), "author").map(textOf);
    for (const el of findAll(doc, "comment")) {
      const ref = refOf(el);
      if (cells.has(ref) || !parseRef(ref)) continue;
      const author = authors[Number(attr(el, "authorId"))] || "";
      let text = findAll(child(el, "text"), "t").map(textOf).join("").replace(/\r\n?/g, "\n").trim();
      if (author && text.startsWith(`${author}:`)) text = text.slice(author.length + 1).trim(); // Excel repeats the name in the note
      if (text) out.push({ anchor: anchor(ref), author, ts: 0, text });
    }
  }
  return out;
}

/** The comments of a sheet as [{ ref, comment }]. Comments that belong to no cell go to A1 of the first sheet. */
export function commentsOf(comments, sheet, first) {
  const out = [];
  for (const comment of comments || []) {
    const m = /^cell:(.+)!([A-Z]{1,3}\d+)$/.exec(comment.anchor?.item || "");
    if (m ? m[1] === sheet.id : first) out.push({ ref: m ? m[2] : "A1", comment });
  }
  return out;
}

export function xlsxCommentWriter() {
  const people = new Map(); // name → id
  let count = 0;
  const guid = (kind, n) => `{${kind}0000000-0000-4000-8000-${n.toString(16).toUpperCase().padStart(12, "0")}}`;
  const person = (name) => {
    if (!people.has(name)) people.set(name, guid("A", people.size + 1));
    return people.get(name);
  };
  return {
    /** comments: [{ ref, comment }] of sheet number n. Excel has one thread per cell: further threads join it. */
    sheet(n, comments) {
      const cells = new Map();
      for (const { ref, comment } of comments) {
        const msgs = [comment, ...(comment.replies || [])];
        const c = cells.get(ref);
        if (c) (c.msgs.push(...msgs), (c.resolved &&= !!comment.resolved));
        else cells.set(ref, { msgs, resolved: !!comment.resolved });
      }
      if (!cells.size) return null;
      const order = [...cells].map(([ref, c]) => ({ ref, ...c, ...parseRef(ref) })).sort((a, b) => a.r - b.r || a.c - b.c);
      let threaded = "";
      let notes = "";
      let shapes = "";
      const authors = [];
      for (const { ref, msgs, resolved, r, c } of order) {
        const root = guid("C", ++count);
        msgs.forEach((m, k) => {
          const id = k ? guid("C", ++count) : root;
          threaded += `<threadedComment ref="${ref}" dT="${isoTime(m.ts).slice(0, -1)}.00" personId="${person(m.author || "?")}" id="${id}"${k ? ` parentId="${root}"` : resolved ? ' done="1"' : ""}><text>${esc(m.text)}</text></threadedComment>`;
        });
        const text = msgs.map((m) => `${m.author || "?"}:\n${m.text}`).join("\n\n");
        notes += `<comment ref="${ref}" authorId="${authors.push(`tc=${root}`) - 1}" shapeId="0"><text><r><t xml:space="preserve">${esc(text)}</t></r></text></comment>`;
        shapes += `<v:shape id="_x0000_s${1024 * n + authors.length}" type="#_x0000_t202" style="position:absolute;margin-left:60pt;margin-top:2pt;width:160pt;height:80pt;z-index:${authors.length};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${c + 1}, 15, ${r}, 2, ${c + 3}, 31, ${r + 5}, 1</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${r}</x:Row><x:Column>${c}</x:Column></x:ClientData></v:shape>`;
      }
      return {
        legacy: '<legacyDrawing r:id="rIdVml"/>',
        rels: [
          `<Relationship Id="rIdVml" Type="${OREL}/vmlDrawing" Target="../drawings/vmlDrawing${n}.vml"/>`,
          `<Relationship Id="rIdNotes" Type="${OREL}/comments" Target="../comments${n}.xml"/>`,
          `<Relationship Id="rIdThreads" Type="${MSREL}/threadedComment" Target="../threadedComments/threadedComment${n}.xml"/>`,
        ],
        files: [
          [`xl/comments${n}.xml`, `${XML}<comments xmlns="${MAIN}"><authors>${authors.map((a) => `<author>${escAttr(a)}</author>`).join("")}</authors><commentList>${notes}</commentList></comments>`],
          [`xl/threadedComments/threadedComment${n}.xml`, `${XML}<ThreadedComments xmlns="${TC}">${threaded}</ThreadedComments>`],
          [`xl/drawings/vmlDrawing${n}.vml`, `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${n}"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${shapes}</xml>`],
        ],
        ct: [
          `<Override PartName="/xl/comments${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>`,
          `<Override PartName="/xl/threadedComments/threadedComment${n}.xml" ContentType="application/vnd.ms-excel.threadedcomments+xml"/>`,
          `<Override PartName="/xl/drawings/vmlDrawing${n}.vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>`,
        ],
      };
    },
    workbook() {
      if (!people.size) return null;
      const list = [...people].map(([name, id]) => `<person displayName="${escAttr(name)}" id="${id}" userId="${escAttr(name)}" providerId="None"/>`).join("");
      return {
        rel: `<Relationship Id="rIdPeople" Type="${MSREL}/person" Target="persons/person.xml"/>`,
        files: [["xl/persons/person.xml", `${XML}<personList xmlns="${TC}">${list}</personList>`]],
        ct: ['<Override PartName="/xl/persons/person.xml" ContentType="application/vnd.ms-excel.person+xml"/>'],
      };
    },
  };
}
