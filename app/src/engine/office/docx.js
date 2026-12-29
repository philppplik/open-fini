// Microsoft Word (DOCX, Office Open XML / ECMA-376) reader and writer for the office document model.
// Clean-room implementation from the published ECMA-376 specification. Pure (no DOM).
import { fieldMark, splitFields } from "./merge.js";
import { readZip, text as zipText, writeZip } from "./zip.js";
import { parseXml, child, children, find, findAll, attr, textOf, esc, escAttr } from "./xml.js";
import { createDocument, defaultStyles, defaultPage, normalizeDoc, mergeRuns, tableGrid, resolveStyle, PAGE_SIZES, normColor, safeHref, isText, boxHeight, pairHeaders, paragraphs, paraLength, paraText, runLength, sliceRuns, uid } from "./model.js";
import { refIndex, refText, settleRefs, MISSING } from "./refs.js";
import { sniffImage, IMAGE_EXT, imageSize } from "./media.js";
import { createReport, plural } from "./report.js";
import { marker, splitMarkers, unmarkComments, isoTime, parseTime } from "./comments.js";

const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  wps: "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
};
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const EMU = 12700; // per point

const tw = (pt) => Math.round((pt || 0) * 20);
const fromTw = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v) / 20);
const on = (el) => !!el && !["0", "false", "off", "none"].includes(String(attr(el, "val") ?? "true").toLowerCase());

// Word's 16 highlight colors
const HIGHLIGHT = { yellow: "#ffff00", green: "#00ff00", cyan: "#00ffff", magenta: "#ff00ff", blue: "#0000ff", red: "#ff0000", darkBlue: "#000080", darkCyan: "#008080", darkGreen: "#008000", darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", darkGray: "#808080", lightGray: "#c0c0c0", black: "#000000", white: "#ffffff" };

// =============================================================================================== writer

const STYLE_NAMES = { Normal: "Normal", Title: "Title", Subtitle: "Subtitle", Quote: "Quote", List: "List Paragraph", Code: "Code", Caption: "caption" };
const wordStyleName = (id, s) => (/^Heading[1-9]$/.test(id) ? `heading ${id.slice(7)}` : STYLE_NAMES[id] || s.name || id);
const sid = (id) => String(id).replace(/[^\w-]/g, "") || "Normal";

function rPrXml(m, { style, change = "" } = {}) {
  let x = "";
  if (style) x += `<w:rStyle w:val="${escAttr(style)}"/>`;
  if (m.font) x += `<w:rFonts w:ascii="${escAttr(m.font)}" w:hAnsi="${escAttr(m.font)}" w:eastAsia="${escAttr(m.font)}" w:cs="${escAttr(m.font)}"/>`;
  if (m.b) x += "<w:b/><w:bCs/>";
  if (m.i) x += "<w:i/><w:iCs/>";
  if (m.s) x += "<w:strike/>";
  if (m.color) x += `<w:color w:val="${m.color.slice(1).toUpperCase()}"/>`;
  if (m.size) x += `<w:sz w:val="${Math.round(m.size * 2)}"/><w:szCs w:val="${Math.round(m.size * 2)}"/>`;
  if (m.highlight) {
    const named = Object.entries(HIGHLIGHT).find(([, v]) => v === m.highlight)?.[0];
    x += named ? `<w:highlight w:val="${named}"/>` : `<w:shd w:val="clear" w:color="auto" w:fill="${m.highlight.slice(1).toUpperCase()}"/>`;
  }
  if (m.u) x += '<w:u w:val="single"/>';
  if (m.va) x += `<w:vertAlign w:val="${m.va === "sub" ? "subscript" : "superscript"}"/>`;
  x += change; // w:rPrChange is the last child
  return x ? `<w:rPr>${x}</w:rPr>` : "";
}

function pPrXml(p, { style, numId, level, inner = "", tail = "" } = {}) {
  let x = "";
  if (style && style !== "Normal") x += `<w:pStyle w:val="${escAttr(sid(style))}"/>`;
  const pr = p || {};
  if (pr.keepWithNext) x += "<w:keepNext/>";
  if (pr.pageBreakBefore) x += "<w:pageBreakBefore/>";
  if (numId) x += `<w:numPr><w:ilvl w:val="${level || 0}"/><w:numId w:val="${numId}"/></w:numPr>`;
  x += inner;
  const sp = [];
  if (pr.spaceBefore !== undefined) sp.push(`w:before="${tw(pr.spaceBefore)}"`);
  if (pr.spaceAfter !== undefined) sp.push(`w:after="${tw(pr.spaceAfter)}"`);
  if (pr.lineHeight !== undefined) sp.push(`w:line="${Math.round(pr.lineHeight * 240)}" w:lineRule="auto"`);
  if (sp.length) x += `<w:spacing ${sp.join(" ")}/>`;
  const ind = [];
  if (pr.indentLeft !== undefined) ind.push(`w:left="${tw(pr.indentLeft)}"`);
  if (pr.indentRight !== undefined) ind.push(`w:right="${tw(pr.indentRight)}"`);
  if (pr.indentFirst !== undefined) ind.push(pr.indentFirst < 0 ? `w:hanging="${tw(-pr.indentFirst)}"` : `w:firstLine="${tw(pr.indentFirst)}"`);
  if (ind.length) x += `<w:ind ${ind.join(" ")}/>`;
  if (pr.align) x += `<w:jc w:val="${pr.align === "justify" ? "both" : pr.align}"/>`;
  x += tail; // the paragraph mark's w:rPr and w:pPrChange come last
  return x ? `<w:pPr>${x}</w:pPr>` : "";
}

function textRunsXml(text, m, style, change = "") {
  // tabs become <w:tab/>; everything else is <w:t>
  const parts = text.split("\t");
  let body = "";
  parts.forEach((t, i) => {
    if (i) body += "<w:tab/>";
    if (t) body += `<w:t xml:space="preserve">${esc(t)}</w:t>`;
  });
  return `<w:r>${rPrXml(m, { style, change })}${body}</w:r>`;
}

/**
 * Writes a .docx file.
 * @param {object} input office document model
 * @param {{ svgFallbacks?: Record<string, Uint8Array> }} [o] PNG renderings of SVG media (Word needs a PNG next to an SVG)
 * @returns {Uint8Array}
 */
export function writeDocx(input, o = {}) {
  const doc = normalizeDoc(input);
  const headingLevelOf = (p) => resolveStyle(doc, p.style || "Normal").outline || 0;
  const rels = [];
  const addRel = (type, target, external = false) => {
    const id = `rId${rels.length + 10}`;
    rels.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${escAttr(target)}"${external ? ' TargetMode="External"' : ""}/>`);
    return id;
  };
  const files = [];
  const mediaRel = new Map();
  const exts = new Set();
  let picId = 1;
  const imageXml = (r) => {
    const m = doc.media[r.media];
    if (!m?.bytes) return "";
    let rid = mediaRel.get(r.media);
    if (!rid) {
      const ext = IMAGE_EXT[m.mime] || "png";
      exts.add(ext);
      const name = `media/${r.media}.${ext}`;
      files.push([`word/${name}`, m.bytes]);
      rid = { main: addRel("image", name) };
      if (m.mime === "image/svg+xml") {
        const png = o.svgFallbacks?.[r.media];
        if (png) {
          exts.add("png");
          files.push([`word/media/${r.media}-fallback.png`, png]);
          rid = { main: addRel("image", `media/${r.media}-fallback.png`), svg: rid.main };
        }
      }
      mediaRel.set(r.media, rid);
    }
    const cx = Math.round(r.width * EMU);
    const cy = Math.round(r.height * EMU);
    const id = picId++;
    const descr = r.alt ? ` descr="${escAttr(r.alt)}"` : "";
    const blip = rid.svg
      ? `<a:blip r:embed="${rid.main}"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${rid.svg}"/></a:ext></a:extLst></a:blip>`
      : `<a:blip r:embed="${rid.main}"/>`;
    const graphic = `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${escAttr(r.media)}"${descr}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    const frame = { cx, cy, id, name: `Picture ${id}`, descr, graphic, lock: "<a:graphicFrameLocks noChangeAspect=\"1\"/>" };
    return `<w:r><w:drawing>${r.wrap ? anchorXml({ ...frame, side: r.wrap }) : inlineFrame(frame)}</w:drawing></w:r>`;
  };
  // floating objects: anchored to the paragraph, aligned left or right, text wraps on both sides (wp:wrapSquare)
  const inlineFrame = (f) => `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${f.cx}" cy="${f.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${f.id}" name="${f.name}"${f.descr}/><wp:cNvGraphicFramePr>${f.lock || ""}</wp:cNvGraphicFramePr>${f.graphic}</wp:inline>`;
  const anchorXml = (f) => `<wp:anchor distT="57150" distB="57150" distL="114300" distR="114300" simplePos="0" relativeHeight="${251658240 + f.id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>${f.side === "left" ? "left" : "right"}</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${f.cx}" cy="${f.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="${f.id}" name="${f.name}"${f.descr}/><wp:cNvGraphicFramePr>${f.lock || ""}</wp:cNvGraphicFramePr>${f.graphic}</wp:anchor>`;
  // text boxes: a WordprocessingML shape (wps:wsp with w:txbxContent) and a VML fallback for older readers
  const hex = (c) => c.slice(1).toUpperCase();
  const textboxXml = (box) => {
    const h = boxHeight(box);
    const cx = Math.round(box.width * EMU);
    const cy = Math.round(h * EMU);
    const id = picId++;
    const paras = box.paras.map((p) => `<w:p>${p.align ? `<w:pPr><w:jc w:val="${p.align === "justify" ? "both" : p.align}"/></w:pPr>` : ""}${p.runs.map((x) => textXml(x.text, x)).join("")}</w:p>`).join("") || "<w:p/>";
    const content = `<w:txbxContent>${paras}</w:txbxContent>`;
    const fill = box.fill ? `<a:solidFill><a:srgbClr val="${hex(box.fill)}"/></a:solidFill>` : "<a:noFill/>";
    const ln = box.border ? `<a:ln w="9525"><a:solidFill><a:srgbClr val="${hex(box.border)}"/></a:solidFill></a:ln>` : "<a:ln><a:noFill/></a:ln>";
    const graphic = `<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}${ln}</wps:spPr><wps:txbx>${content}</wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t" anchorCtr="0"><a:spAutoFit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`;
    const frame = { cx, cy, id, name: `Text Box ${id}`, descr: "", graphic };
    const float = box.wrap !== "none";
    const style = `width:${box.width}pt;height:${h}pt${float ? `;position:absolute;mso-position-horizontal:${box.wrap};mso-position-horizontal-relative:text;mso-position-vertical-relative:text;mso-wrap-style:square` : ""}`;
    const vml = `<w:pict><v:shape id="TextBox${id}" style="${style}" ${box.fill ? `fillcolor="${box.fill}"` : `filled="f"`} ${box.border ? `strokecolor="${box.border}"` : `stroked="f"`}><v:textbox inset="7.2pt,3.6pt,7.2pt,3.6pt">${content}</v:textbox>${float ? `<w10:wrap type="square"/>` : ""}</v:shape></w:pict>`;
    return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${float ? anchorXml({ ...frame, side: box.wrap }) : inlineFrame(frame)}</w:drawing></mc:Choice><mc:Fallback>${vml}</mc:Fallback></mc:AlternateContent></w:r>`;
  };

  // lists: one w:num per list id (numbered lists restart per list)
  const numIds = new Map();
  const numFor = (list) => {
    const key = `${list.kind}:${list.id || "default"}`;
    if (!numIds.has(key)) numIds.set(key, { id: numIds.size + 1, kind: list.kind });
    return numIds.get(key).id;
  };

  const footnoteIds = new Map();
  // captions and cross-references (engine/office/refs.js): SEQ fields, and REF / PAGEREF fields to hidden bookmarks.
  // Word stores what a reference shows as the range of its bookmark, so a caption gets one bookmark per use.
  const refs = refIndex(doc);
  const refMarks = new Map(); // bookmark id → Map(part → number)
  let refCount = 0;
  const refPart = (r) => (refs.byId.get(r.to)?.kind === "caption" ? (r.show === "page" ? "label" : r.show) : "full");
  for (const list of [[...paragraphs(doc)].map((x) => x.para), ...Object.values(doc.footnotes)])
    for (const p of list)
      for (const r of p.runs) {
        if (r.type !== "field" || r.field !== "ref" || !refs.byId.has(r.to)) continue;
        if (!refMarks.has(r.to)) refMarks.set(r.to, new Map());
        const parts = refMarks.get(r.to);
        if (!parts.has(refPart(r))) parts.set(refPart(r), ++refCount);
      }
  const refName = (n) => `_Ref${100000000 + n}`;
  const complexField = (instr, text, dirty = false) => `<w:r><w:fldChar w:fldCharType="begin"${dirty ? ' w:dirty="true"' : ""}/></w:r><w:r><w:instrText xml:space="preserve"> ${esc(instr)} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const refXml = (r) => {
    const n = refMarks.get(r.to)?.get(refPart(r));
    const text = refText(r, refs, o.pageOf);
    if (!n) return `<w:r><w:t>${esc(text)}</w:t></w:r>`;
    if (r.show === "page") return complexField(`PAGEREF ${refName(n)} \\h`, text === MISSING ? "1" : text, true);
    return complexField(`REF ${refName(n)}${r.show === "number" && refPart(r) === "full" ? " \\r" : ""} \\h`, text);
  };
  /** The runs of a paragraph others refer to, with its bookmarks as { type: "raw", xml }. */
  const markedRuns = (p) => {
    const parts = p.bm && refMarks.get(p.bm);
    if (!parts) return p.runs;
    const len = paraLength(p);
    const seq = p.runs.findIndex((r) => r.type === "field" && r.field === "seq");
    const at = seq < 0 ? 0 : p.runs.slice(0, seq).reduce((n, r) => n + runLength(r), 0);
    const cuts = [];
    for (const [part, n] of parts) {
      const range = part === "label" ? [0, at + 1] : part === "number" ? [at, at + 1] : part === "text" ? [at + 1 + /^[\s:.\u2013\u2014-]*/.exec(paraText(p).slice(at + 1))[0].length, len] : [0, len];
      cuts.push([range[0], `<w:bookmarkStart w:id="${n}" w:name="${refName(n)}"/>`], [range[1], `<w:bookmarkEnd w:id="${n}"/>`]);
    }
    const out = [];
    let last = 0;
    for (const [pos, xml] of cuts.sort((a, b) => a[0] - b[0])) {
      if (pos > last) out.push(...sliceRuns(p.runs, last, pos));
      out.push({ type: "raw", xml });
      last = Math.max(last, pos);
    }
    return [...out, ...sliceRuns(p.runs, last, Infinity)];
  };
  const fieldXml = (r) => {
    const f = r.field;
    if (f === "seq") return complexField(`SEQ ${/\s/.test(r.seq) ? `"${r.seq}"` : r.seq} \\* ARABIC`, String(refs.byRun.get(r) ?? 1));
    if (f === "ref") return refXml(r);
    const instr = f === "page" ? " PAGE " : f === "pages" ? " NUMPAGES " : ' DATE \\@ "yyyy-MM-dd" ';
    return `<w:fldSimple w:instr="${escAttr(instr)}"><w:r><w:t>${f === "date" ? "" : "1"}</w:t></w:r></w:fldSimple>`;
  };
  // comments: every message of a thread is a comment of its own over the same range (replies name their parent in
  // commentsExtended.xml, like Word writes them)
  const threads = (o.comments || []).map((c) => [c, ...(c.replies || [])]);
  let nextComment = 0;
  const commentIds = threads.map((list) => list.map(() => nextComment++));
  const commentXml = (r) =>
    (commentIds[r.n] || [])
      .map((id) => (r.type === "cstart" ? `<w:commentRangeStart w:id="${id}"/>` : `<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`))
      .join("");
  const inlineXml = (runs) => {
    let x = "";
    let link = null;
    let linkBody = "";
    const flush = () => {
      if (!link) return;
      x += link.startsWith("#") ? `<w:hyperlink w:anchor="${escAttr(link.slice(1))}">${linkBody}</w:hyperlink>` : `<w:hyperlink r:id="${addRel("hyperlink", link, true)}" w:history="1">${linkBody}</w:hyperlink>`;
      link = null;
      linkBody = "";
    };
    for (const r of splitMarkers(runs)) {
      let piece;
      if (r.type === "cstart" || r.type === "cend") piece = commentXml(r);
      else if (isText(r)) piece = revisionXml(r);
      else if (r.type === "break") piece = "<w:r><w:br/></w:r>";
      else if (r.type === "image") piece = imageXml(r);
      else if (r.type === "textbox") piece = textboxXml(r);
      else if (r.type === "field") piece = fieldXml(r);
      else if (r.type === "raw") piece = r.xml;
      else if (r.type === "footnote") {
        if (!footnoteIds.has(r.id)) footnoteIds.set(r.id, footnoteIds.size + 1);
        piece = `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${footnoteIds.get(r.id)}"/></w:r>`;
      } else piece = "";
      const l = isText(r) ? r.link || null : null;
      if (l !== link) flush();
      if (l) {
        link = l;
        linkBody += piece;
      } else x += piece;
    }
    flush();
    return x;
  };
  // tracked changes (engine/office/track.js): w:ins / w:del around the run, deleted text as w:delText, format
  // changes as w:rPrChange, paragraph changes as w:pPrChange and inserted / deleted paragraph marks in the mark's w:rPr
  let revId = 1;
  const revDate = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const rev = (who) => `w:id="${revId++}" w:author="${escAttr(who)}" w:date="${revDate}"`;
  // merge fields (merge.js) become MERGEFIELD; every part of the field carries the formatting, like in Word
  const textXml = (text, m, style, change) =>
    splitFields(text, m.del ? null : doc.mergeFields).map((s) => {
      if (!s.field) return textRunsXml(s.text, m, style, change);
      const run = (body) => `<w:r>${rPrXml(m, { style, change })}${body}</w:r>`;
      const char = (type) => run(`<w:fldChar w:fldCharType="${type}"/>`);
      return `${char("begin")}${run(`<w:instrText xml:space="preserve"> MERGEFIELD ${/\s/.test(s.field) ? `"${esc(s.field)}"` : esc(s.field)} </w:instrText>`)}${char("separate")}${run(`<w:t xml:space="preserve">${esc(s.text)}</w:t>`)}${char("end")}`;
    }).join("");
  const revisionXml = (r) => {
    const change = r.fmt ? `<w:rPrChange ${rev(r.fmt.author)}><w:rPr>${rPrXml(r.fmt.old).replace(/^<w:rPr>|<\/w:rPr>$/g, "")}</w:rPr></w:rPrChange>` : "";
    let run = textXml(r.text, r, r.link ? "Hyperlink" : undefined, change);
    if (!r.ins && !r.del) return run;
    if (r.del) run = run.replace(/<w:t xml:space="preserve">/g, '<w:delText xml:space="preserve">').replace(/<\/w:t>/g, "</w:delText>");
    if (r.del) run = `<w:del ${rev(r.del)}>${run}</w:del>`;
    if (r.ins) run = `<w:ins ${rev(r.ins)}>${run}</w:ins>`;
    return run;
  };
  const paraXml = (p, extraInner = "") => {
    const numId = p.list ? numFor(p.list) : 0;
    let tail = p.pins || p.pdel ? `<w:rPr>${p.pins ? `<w:ins ${rev(p.pins)}/>` : ""}${p.pdel ? `<w:del ${rev(p.pdel)}/>` : ""}</w:rPr>` : "";
    if (p.pchg) {
      const o = p.pchg;
      const old = pPrXml(o.props, { style: o.style, numId: o.list ? numFor(o.list) : 0, level: o.list?.level }).replace(/^<w:pPr>|<\/w:pPr>$/g, "");
      tail += `<w:pPrChange ${rev(o.author)}><w:pPr>${old}</w:pPr></w:pPrChange>`;
    }
    return `<w:p>${pPrXml(p.props, { style: p.style, numId, level: p.list?.level, inner: extraInner, tail })}${inlineXml(markedRuns(p))}</w:p>`;
  };
  const tableXml = (t) => {
    const b = t.borders;
    const bv = b.style === "none" ? 'w:val="nil"' : `w:val="single" w:sz="${Math.max(2, Math.round(b.width * 8))}" w:space="0" w:color="${b.color.slice(1).toUpperCase()}"`;
    const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map((k) => `<w:${k} ${bv}/>`).join("");
    let x = `<w:tbl><w:tblPr><w:tblW w:w="${tw(t.cols.reduce((a, c) => a + c, 0))}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${t.cols.map((c) => `<w:gridCol w:w="${tw(c)}"/>`).join("")}</w:tblGrid>`;
    const grid = tableGrid(t);
    t.rows.forEach((row, r) => {
      x += `<w:tr>${row.header || row.height ? `<w:trPr>${row.height ? `<w:trHeight w:val="${tw(row.height)}" w:hRule="atLeast"/>` : ""}${row.header ? "<w:tblHeader/>" : ""}</w:trPr>` : ""}`;
      for (let c = 0; c < t.cols.length; ) {
        const g = grid[r][c];
        if (!g) {
          x += `<w:tc><w:tcPr><w:tcW w:w="${tw(t.cols[c])}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`;
          c++;
          continue;
        }
        const width = t.cols.slice(g.col, g.col + g.colspan).reduce((a, v) => a + v, 0);
        const span = g.colspan > 1 ? `<w:gridSpan w:val="${g.colspan}"/>` : "";
        if (g.origin) {
          const cell = t.rows[r].cells[g.ci];
          const vm = g.rowspan > 1 ? '<w:vMerge w:val="restart"/>' : "";
          const shd = cell.shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${cell.shading.slice(1).toUpperCase()}"/>` : "";
          const va = cell.vAlign && cell.vAlign !== "top" ? `<w:vAlign w:val="${cell.vAlign === "middle" ? "center" : "bottom"}"/>` : "";
          x += `<w:tc><w:tcPr><w:tcW w:w="${tw(width)}" w:type="dxa"/>${span}${vm}${shd}${va}</w:tcPr>${cell.blocks.map((p) => paraXml(p)).join("") || "<w:p/>"}</w:tc>`;
        } else if (g.r < r) x += `<w:tc><w:tcPr><w:tcW w:w="${tw(width)}" w:type="dxa"/>${span}<w:vMerge/></w:tcPr><w:p/></w:tc>`;
        c += g.colspan;
      }
      x += "</w:tr>";
    });
    return `${x}</w:tbl>`;
  };

  // sections: a sectionBreak block starts a new section, so the section it ends is written into an empty paragraph
  // (Word keeps a section's properties at its end); the body's final sectPr describes the last section.
  const pg = doc.page;
  const colsXml = (n, gap) => `<w:cols w:space="${tw(gap)}"${n > 1 ? ` w:num="${n}"` : ""}/>`;
  let sec = { columns: pg.columns, columnGap: pg.columnGap, start: "page" };
  // header / footer: the first section names them, later sections take them over
  const hdr = (kind, type, blocks) => {
    if (!blocks || (!blocks.length && type === "default")) return "";
    const tag = kind === "header" ? "hdr" : "ftr";
    const part = `${kind}${{ default: 1, first: 2, even: 3 }[type]}.xml`;
    files.push([`word/${part}`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:${tag} ${nsDecl()}>${blocks.map((p) => paraXml(p)).join("") || "<w:p/>"}</w:${tag}>`]);
    hfParts.push([part, kind]);
    return `<w:${kind}Reference w:type="${type}" r:id="${addRel(kind, part)}"/>`;
  };
  const hfParts = [];
  let firstSection = true;
  const sectHead = () => {
    if (!firstSection) return "";
    return ["header", "footer"].map((k) => hdr(k, "even", doc[`${k}Even`]) + hdr(k, "default", doc[k]) + hdr(k, "first", doc[`${k}First`])).join("");
  };
  const sectXml = (s) => {
    const x = `${sectHead()}${sectInner(s)}${firstSection && doc.headerFirst ? "<w:titlePg/>" : ""}`;
    firstSection = false;
    return x;
  };
  const sectInner = (s) => `${s.start === "continuous" ? '<w:type w:val="continuous"/>' : ""}<w:pgSz w:w="${tw(pg.width)}" w:h="${tw(pg.height)}"${pg.orientation === "landscape" ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${tw(pg.margins.top)}" w:right="${tw(pg.margins.right)}" w:bottom="${tw(pg.margins.bottom)}" w:left="${tw(pg.margins.left)}" w:header="${tw(pg.margins.header)}" w:footer="${tw(pg.margins.footer)}" w:gutter="0"/>${colsXml(s.columns, s.columnGap)}`;
  const tocXml = (b) => {
    // a real TOC field (Word refreshes the page numbers) with the current headings as its cached result
    const entries = doc.blocks.flatMap((x, i) => (x.type === "paragraph" && headingLevelOf(x) && headingLevelOf(x) <= b.levels ? [{ i, level: headingLevelOf(x), text: x.runs.filter(isText).map((r) => r.text).join("") }] : []));
    let x = b.title ? `<w:p><w:pPr><w:keepNext/><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">${esc(b.title)}</w:t></w:r></w:p>` : "";
    const begin = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-${b.levels}" \\h \\z \\u</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
    const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
    if (!entries.length) return `${x}<w:p>${begin}<w:r><w:t>No headings yet.</w:t></w:r>${end}</w:p>`;
    entries.forEach((e, k) => {
      x += `<w:p><w:pPr><w:ind w:left="${tw((e.level - 1) * 18)}"/><w:spacing w:after="40"/></w:pPr>${k === 0 ? begin : ""}<w:r><w:t xml:space="preserve">${esc(e.text)}</w:t></w:r>${k === entries.length - 1 ? end : ""}</w:p>`;
    });
    return x;
  };
  let body = "";
  for (const b of doc.blocks) {
    if (b.type === "sectionBreak") {
      body += `<w:p><w:pPr><w:sectPr>${sectXml(sec)}</w:sectPr></w:pPr></w:p>`;
      sec = { columns: b.columns, columnGap: b.columnGap, start: b.start };
    } else if (b.type === "toc") body += tocXml(b);
    else if (b.type === "paragraph") body += paraXml(b);
    else if (b.type === "table") body += tableXml(b);
    else if (b.type === "pageBreak") body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    else if (b.type === "rule") body += '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="808080"/></w:pBdr></w:pPr></w:p>';
  }

  const sect = `<w:sectPr>${sectXml(sec)}<w:docGrid w:linePitch="360"/></w:sectPr>`;

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${nsDecl()}><w:body>${body}${sect}</w:body></w:document>`;

  // footnotes (written after the body so the ids are known; nested references inside footnotes are not supported)
  let footnotes = "";
  if (footnoteIds.size) {
    const items = [...footnoteIds].map(([id, n]) => {
      const blocks = doc.footnotes[id] || [];
      const paras = (blocks.length ? blocks : [{ type: "paragraph", style: "FootnoteText", runs: [] }]).map((p, k) => `<w:p>${pPrXml(p.props, { style: "FootnoteText" })}${k === 0 ? '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>' : ""}${inlineXml(p.runs.filter((r) => r.type !== "footnote"))}</w:p>`).join("");
      return `<w:footnote w:id="${n}">${paras}</w:footnote>`;
    });
    footnotes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:footnotes ${nsDecl()}><w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${items.join("")}</w:footnotes>`;
    files.push(["word/footnotes.xml", footnotes]);
    addRel("footnotes", "footnotes.xml");
  }

  if (nextComment) {
    const pid = (id) => (0x10000000 + id).toString(16).toUpperCase();
    const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
    const W15 = "http://schemas.microsoft.com/office/word/2012/wordml";
    let list = "";
    let ex = "";
    threads.forEach((msgs, t) =>
      msgs.forEach((m, k) => {
        const id = commentIds[t][k];
        const initials = String(m.author || "?").split(/\s+/).map((w) => w[0] || "").join("").slice(0, 3);
        const lines = String(m.text).split("\n");
        const paras = lines.map((x, i) => `<w:p${i === lines.length - 1 ? ` w14:paraId="${pid(id)}"` : ""}><w:r><w:t xml:space="preserve">${esc(x)}</w:t></w:r></w:p>`).join("");
        list += `<w:comment w:id="${id}" w:author="${escAttr(m.author || "")}" w:date="${isoTime(m.ts)}" w:initials="${escAttr(initials)}">${paras}</w:comment>`;
        ex += `<w15:commentEx w15:paraId="${pid(id)}"${k ? ` w15:paraIdParent="${pid(commentIds[t][0])}"` : ""} w15:done="${msgs[0].resolved ? 1 : 0}"/>`;
      }));
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const ns = `xmlns:mc="${NS.mc}" xmlns:w14="${W14}" xmlns:w15="${W15}" mc:Ignorable="w14 w15"`;
    files.push(["word/comments.xml", `${head}<w:comments xmlns:w="${NS.w}" ${ns}>${list}</w:comments>`]);
    files.push(["word/commentsExtended.xml", `${head}<w15:commentsEx ${ns}>${ex}</w15:commentsEx>`]);
    addRel("comments", "comments.xml");
    rels.push('<Relationship Id="rIdCommentsEx" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/>');
  }

  addRel("styles", "styles.xml");
  addRel("settings", "settings.xml");
  if (numIds.size) {
    files.push(["word/numbering.xml", numberingXml(numIds)]);
    addRel("numbering", "numbering.xml");
  }

  const ct = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>',
    ...[...exts].map((e) => `<Default Extension="${e}" ContentType="${Object.entries(IMAGE_EXT).find(([, v]) => v === e)?.[0] || "image/png"}"/>`),
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>',
    numIds.size ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' : "",
    footnotes ? '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>' : "",
    ...hfParts.map(([part, kind]) => `<Override PartName="/word/${part}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`),
    nextComment ? '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml"/>' : "",
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    "</Types>",
  ].join("");
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`;
  const meta = doc.meta;
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title)}</dc:title><dc:subject>${esc(meta.subject)}</dc:subject><dc:creator>${esc(meta.author)}</dc:creator><cp:keywords>${esc(meta.keywords)}</cp:keywords><dc:language>${esc(meta.lang || "en-US")}</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${esc(/^\d{4}-/.test(meta.created) ? meta.created.replace(/\.\d+Z$/, "Z") : now)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>OpenFini</Application></Properties>`;
  const settings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings xmlns:w="${NS.w}"><w:defaultTabStop w:val="720"/>${doc.headerEven ? "<w:evenAndOddHeaders/>" : ""}<w:characterSpacingControl w:val="doNotCompress"/>${footnotes ? '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>' : ""}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

  return writeZip([
    ["[Content_Types].xml", ct],
    ["_rels/.rels", rootRels],
    ["word/document.xml", document],
    ["word/_rels/document.xml.rels", docRels],
    ["word/styles.xml", stylesXml(doc)],
    ["word/settings.xml", settings],
    ...files,
    ["docProps/core.xml", core],
    ["docProps/app.xml", app],
  ]);
}

function nsDecl() {
  return `xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:wp="${NS.wp}" xmlns:a="${NS.a}" xmlns:pic="${NS.pic}" xmlns:mc="${NS.mc}" xmlns:wps="${NS.wps}" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word"`;
}

function stylesXml(doc) {
  const normal = resolveStyle(doc, "Normal");
  const font = normal.run.font || "Calibri";
  const size = Math.round((normal.run.size || 11) * 2);
  let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="${NS.w}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${escAttr(font)}" w:hAnsi="${escAttr(font)}" w:eastAsia="${escAttr(font)}" w:cs="${escAttr(font)}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:lang w:val="${escAttr(doc.meta.lang || "en-US")}" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`;
  x += '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>';
  x += '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>';
  for (const [id, s] of Object.entries(doc.styles)) {
    if (s.type === "character") {
      x += `<w:style w:type="character" w:customStyle="1" w:styleId="${escAttr(sid(id))}"><w:name w:val="${escAttr(s.name || id)}"/>${s.basedOn ? `<w:basedOn w:val="${escAttr(sid(s.basedOn))}"/>` : ""}${rPrXml(s.run || {})}</w:style>`;
      continue;
    }
    const builtin = id in STYLE_NAMES || /^Heading[1-9]$/.test(id);
    const outline = s.outline ? `<w:outlineLvl w:val="${s.outline - 1}"/>` : "";
    x += `<w:style w:type="paragraph"${id === "Normal" ? ' w:default="1"' : ""}${builtin ? "" : ' w:customStyle="1"'} w:styleId="${escAttr(sid(id))}"><w:name w:val="${escAttr(wordStyleName(id, s))}"/>${s.basedOn ? `<w:basedOn w:val="${escAttr(sid(s.basedOn))}"/>` : ""}${s.next ? `<w:next w:val="${escAttr(sid(s.next))}"/>` : ""}${/^Heading/.test(id) ? '<w:uiPriority w:val="9"/>' : ""}<w:qFormat/>${pPrXml(s.para || {}, { inner: outline })}${rPrXml(s.run || {})}</w:style>`;
  }
  x += '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>';
  x += '<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>';
  x += '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>';
  return `${x}</w:styles>`;
}

const BULLETS = ["•", "◦", "▪"];
const NUM_FMT = ["decimal", "lowerLetter", "lowerRoman"];
function numberingXml(numIds) {
  let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="${NS.w}">`;
  for (const [abs, kind] of [[1, "bullet"], [2, "number"]]) {
    x += `<w:abstractNum w:abstractNumId="${abs}"><w:multiLevelType w:val="hybridMultilevel"/>`;
    for (let l = 0; l < 9; l++) {
      const ind = `<w:pPr><w:ind w:left="${720 * (l + 1)}" w:hanging="360"/></w:pPr>`;
      if (kind === "bullet") x += `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[l % 3]}"/><w:lvlJc w:val="left"/>${ind}</w:lvl>`;
      else x += `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${NUM_FMT[l % 3]}"/><w:lvlText w:val="%${l + 1}."/><w:lvlJc w:val="left"/>${ind}</w:lvl>`;
    }
    x += "</w:abstractNum>";
  }
  for (const { id, kind } of numIds.values()) x += `<w:num w:numId="${id}"><w:abstractNumId w:val="${kind === "bullet" ? 1 : 2}"/>${kind === "number" ? '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>' : ""}</w:num>`;
  return `${x}</w:numbering>`;
}

// =============================================================================================== reader

const relPath = (base, target) => {
  if (!target) return "";
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
};

function readRels(entries, part) {
  const dir = part.split("/").slice(0, -1).join("/");
  const name = `${dir ? `${dir}/` : ""}_rels/${part.split("/").pop()}.rels`;
  const xml = zipText(entries, name);
  const map = new Map();
  if (!xml) return map;
  for (const r of findAll(parseXml(xml), "Relationship")) {
    const type = String(r.attrs.Type || "").split("/").pop();
    const external = r.attrs.TargetMode === "External";
    map.set(r.attrs.Id, { type, target: external ? r.attrs.Target : relPath(part, r.attrs.Target), external });
  }
  return map;
}

function rPrToMarks(rPr, ctx) {
  const m = {};
  if (!rPr) return m;
  for (const c of rPr.children) {
    if (typeof c === "string") continue;
    switch (c.local) {
      case "rStyle": {
        // the Hyperlink style only paints links; the link itself carries that meaning
        const cs = attr(c, "val") === "Hyperlink" ? null : ctx.charStyles.get(attr(c, "val"));
        if (cs) Object.assign(m, cs);
        break;
      }
      case "rFonts": {
        const f = attr(c, "ascii") || attr(c, "hAnsi") || attr(c, "cs") || attr(c, "eastAsia");
        const theme = attr(c, "asciiTheme") || attr(c, "hAnsiTheme");
        if (f) m.font = f;
        else if (theme) m.font = /major/i.test(theme) ? ctx.fonts.major : ctx.fonts.minor;
        break;
      }
      case "b":
        m.b = on(c) || undefined;
        break;
      case "i":
        m.i = on(c) || undefined;
        break;
      case "strike":
      case "dstrike":
        m.s = on(c) || undefined;
        break;
      case "u":
        m.u = attr(c, "val") !== "none" || undefined;
        break;
      case "vertAlign": {
        const v = attr(c, "val");
        m.va = v === "superscript" ? "super" : v === "subscript" ? "sub" : undefined;
        break;
      }
      case "color": {
        const v = attr(c, "val");
        if (v && v !== "auto") m.color = normColor(`#${v}`);
        break;
      }
      case "highlight": {
        const v = attr(c, "val");
        if (HIGHLIGHT[v]) m.highlight = HIGHLIGHT[v];
        break;
      }
      case "shd": {
        const v = attr(c, "fill");
        if (v && v !== "auto" && !/^f{6}$/i.test(v)) m.highlight = normColor(`#${v}`);
        break;
      }
      case "sz": {
        const v = Number(attr(c, "val"));
        if (v > 0) m.size = v / 2;
        break;
      }
      case "caps":
      case "smallCaps":
        if (on(c)) ctx.report.flattened("Capitals and small capitals are shown as typed.");
        break;
    }
  }
  for (const k of Object.keys(m)) if (m[k] === undefined) delete m[k];
  return m;
}

function pPrToProps(pPr) {
  const p = {};
  if (!pPr) return p;
  const jc = attr(child(pPr, "jc"), "val");
  if (jc) p.align = jc === "both" || jc === "distribute" ? "justify" : jc === "end" ? "right" : jc === "start" ? "left" : ["left", "center", "right"].includes(jc) ? jc : undefined;
  const sp = child(pPr, "spacing");
  if (sp) {
    const b = fromTw(attr(sp, "before"));
    const a = fromTw(attr(sp, "after"));
    if (b !== undefined) p.spaceBefore = b;
    if (a !== undefined) p.spaceAfter = a;
    const line = Number(attr(sp, "line"));
    const rule = attr(sp, "lineRule") || "auto";
    if (line > 0) p.lineHeight = rule === "auto" ? line / 240 : Math.max(0.5, line / 20 / 12); // exact/atLeast: approximated for 12 pt text
  }
  const ind = child(pPr, "ind");
  if (ind) {
    const l = fromTw(attr(ind, "left") ?? attr(ind, "start"));
    const r = fromTw(attr(ind, "right") ?? attr(ind, "end"));
    const f = fromTw(attr(ind, "firstLine"));
    const h = fromTw(attr(ind, "hanging"));
    if (l !== undefined) p.indentLeft = l;
    if (r !== undefined) p.indentRight = r;
    if (h !== undefined) p.indentFirst = -h;
    else if (f !== undefined) p.indentFirst = f;
  }
  if (child(pPr, "keepNext") && on(child(pPr, "keepNext"))) p.keepWithNext = true;
  if (child(pPr, "pageBreakBefore") && on(child(pPr, "pageBreakBefore"))) p.pageBreakBefore = true;
  for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
  return p;
}

const STYLE_MAP = { normal: "Normal", title: "Title", subtitle: "Subtitle", quote: "Quote", "intense quote": "Quote", "list paragraph": "List", "html preformatted": "Code", "plain text": "Code", caption: "Caption" };

function readStyles(xml, ctx) {
  const styles = defaultStyles();
  const idMap = new Map(); // word style id -> model id
  const charStyles = new Map();
  if (!xml) return { styles, idMap, charStyles };
  const root = parseXml(xml);
  const defaults = find(root, "docDefaults");
  const defRun = rPrToMarks(find(find(defaults, "rPrDefault"), "rPr"), { ...ctx, charStyles });
  const defPara = pPrToProps(find(find(defaults, "pPrDefault"), "pPr"));
  const list = findAll(root, "style");
  // first pass: ids
  for (const s of list) {
    const wid = attr(s, "styleId");
    if (!wid) continue;
    const type = attr(s, "type");
    const name = attr(child(s, "name"), "val") || wid;
    const lname = name.toLowerCase();
    let id;
    const hm = /^heading ([1-9])$/.exec(lname);
    if (hm) id = `Heading${Math.min(6, +hm[1])}`;
    else if (STYLE_MAP[lname]) id = STYLE_MAP[lname];
    else id = wid.replace(/[^\w -]/g, "").slice(0, 60) || `S${idMap.size}`;
    if (type === "paragraph") idMap.set(wid, id);
    else if (type === "character") idMap.set(`c:${wid}`, id);
  }
  // second pass: properties (character styles first so paragraph styles can be resolved later)
  for (const s of list) {
    if (attr(s, "type") !== "character") continue;
    const wid = attr(s, "styleId");
    if (!wid || wid === "DefaultParagraphFont") continue;
    charStyles.set(wid, rPrToMarks(child(s, "rPr"), { ...ctx, charStyles }));
  }
  for (const s of list) {
    if (attr(s, "type") !== "paragraph") continue;
    const wid = attr(s, "styleId");
    const id = idMap.get(wid);
    if (!id) continue;
    const based = attr(child(s, "basedOn"), "val");
    const next = attr(child(s, "next"), "val");
    const pPr = child(s, "pPr");
    const outline = attr(child(pPr, "outlineLvl"), "val");
    const def = styles[id] || {};
    const para = pPrToProps(pPr);
    const run = rPrToMarks(child(s, "rPr"), { ...ctx, charStyles });
    const entry = { ...def, name: attr(child(s, "name"), "val") || id, type: "paragraph", para: { ...(id === "Normal" ? defPara : {}), ...para }, run: { ...(id === "Normal" ? defRun : {}), ...run } };
    if (id === "Normal") entry.run = { font: defRun.font || "Calibri", size: defRun.size || 10, ...entry.run };
    if (based && idMap.get(based) && idMap.get(based) !== id) entry.basedOn = idMap.get(based);
    else if (id !== "Normal") entry.basedOn = def.basedOn;
    if (!entry.basedOn) delete entry.basedOn;
    if (next && idMap.get(next)) entry.next = idMap.get(next);
    if (outline !== undefined && Number(outline) < 9) entry.outline = Number(outline) + 1;
    else if (/^Heading[1-6]$/.test(id)) entry.outline = +id.slice(7);
    if (id === "Normal") delete entry.outline;
    // a list style's numbering is kept on the style for paragraphs that inherit it
    const numPr = child(pPr, "numPr");
    if (numPr) ctx.styleNum.set(id, { numId: attr(child(numPr, "numId"), "val"), ilvl: Number(attr(child(numPr, "ilvl"), "val") || 0) });
    styles[id] = entry;
  }
  if (!styles.Normal.run.font) styles.Normal.run.font = defRun.font || "Calibri";
  return { styles, idMap, charStyles };
}

function readNumbering(xml) {
  const abs = new Map();
  const nums = new Map();
  if (!xml) return nums;
  const root = parseXml(xml);
  for (const a of findAll(root, "abstractNum")) {
    const levels = [];
    for (const l of children(a, "lvl")) levels[Number(attr(l, "ilvl") || 0)] = attr(child(l, "numFmt"), "val") || "decimal";
    abs.set(attr(a, "abstractNumId"), levels);
  }
  for (const n of findAll(root, "num")) nums.set(attr(n, "numId"), abs.get(attr(child(n, "abstractNumId"), "val")) || []);
  return nums;
}

/**
 * Reads a .docx file.
 * @param {Uint8Array} bytes
 * @param {{report?: object, name?: string}} [o]
 * @returns {{ doc: object, report: object }}
 */
export function readDocx(bytes, o = {}) {
  const report = o.report || createReport("Word (DOCX)", o.name);
  const { entries, problems, ok } = readZip(bytes, { want: (n) => !/^(customXml|word\/embeddings|word\/glossary)\//.test(n) });
  for (const p of problems) report.note(p);
  if (!ok) throw new Error(problems[problems.length - 1] || "This is not a valid Word document.");
  const rootRels = readRels(entries, "");
  const mainPart = [...rootRels.values()].find((r) => r.type === "officeDocument")?.target || "word/document.xml";
  const xml = zipText(entries, mainPart);
  if (!xml) {
    if (entries["xl/workbook.xml"] || entries["ppt/presentation.xml"]) throw new Error("This is an Excel or PowerPoint file, not a Word document.");
    throw new Error("This file has no Word document content (word/document.xml is missing).");
  }
  const rels = readRels(entries, mainPart);
  const theme = zipText(entries, [...rels.values()].find((r) => r.type === "theme")?.target || "word/theme/theme1.xml");
  const fonts = { minor: "Calibri", major: "Calibri Light" };
  if (theme) {
    const t = parseXml(theme);
    fonts.minor = attr(child(find(t, "minorFont"), "latin"), "typeface") || fonts.minor;
    fonts.major = attr(child(find(t, "majorFont"), "latin"), "typeface") || fonts.major;
  }
  const ctx = { report, fonts, charStyles: new Map(), styleNum: new Map(), rels, entries, media: {}, footnotes: {}, mediaByTarget: new Map(), counts: { images: 0, tables: 0, links: 0, lists: 0, footnotes: 0 }, part: mainPart, commentsSeen: new Set(), marks: new Map(), mergeFields: new Set() };
  const read = readComments(entries);
  ctx.comments = read.comments;
  ctx.commentIds = read.map;
  const stylesPart = [...rels.values()].find((r) => r.type === "styles")?.target;
  const st = readStyles(stylesPart ? zipText(entries, stylesPart) : null, ctx);
  ctx.charStyles = st.charStyles;
  ctx.idMap = st.idMap;
  const numPart = [...rels.values()].find((r) => r.type === "numbering")?.target;
  ctx.numbering = readNumbering(numPart ? zipText(entries, numPart) : null);
  const model = createDocument();
  model.styles = st.styles;
  ctx.model = model;

  // footnotes and endnotes (endnotes become footnotes)
  for (const kind of ["footnotes", "endnotes"]) {
    const part = [...rels.values()].find((r) => r.type === kind)?.target;
    const fx = part && zipText(entries, part);
    if (!fx) continue;
    const saved = ctx.rels;
    ctx.rels = readRels(entries, part);
    for (const fn of findAll(parseXml(fx), kind === "footnotes" ? "footnote" : "endnote")) {
      const id = attr(fn, "id");
      if (attr(fn, "type") && attr(fn, "type") !== "normal") continue;
      const paras = readBlocks(fn, ctx).filter((b) => b.type === "paragraph");
      const first = paras[0]?.runs[0];
      if (first && typeof first.text === "string") paras[0].runs[0] = { ...first, text: first.text.replace(/^\s+/, "") };
      ctx.footnotes[`${kind === "footnotes" ? "fn" : "en"}${id}`] = paras.map((p) => ({ ...p, style: p.style === "FootnoteText" ? "Normal" : p.style }));
    }
    ctx.rels = saved;
    if (kind === "endnotes" && findAll(parseXml(fx), "endnote").length > 2) report.flattened("Endnotes were converted to footnotes.");
  }

  const docEl = parseXml(xml);
  const body = find(docEl, "body");
  if (!body) throw new Error("The Word document has no body.");
  model.blocks = readBlocks(body, ctx);
  model.footnotes = ctx.footnotes;
  model.media = ctx.media;

  // (headers are read below and hold no cross-references of their own)
  const settle = () => {
    const r = settleRefs(model, ctx.marks);
    if (r.kept) report.kept(`${plural(r.kept, "cross-reference")}.`);
    if (r.flattened) report.flattened("Cross-references to places OpenFini does not number were kept as plain text.");
  };

  // sections: paragraph-level sectPr end a section; each becomes a sectionBreak that starts the NEXT section with
  // that section's columns and start type (design.js ▸ sectionsOf). Page size and margins come from the last section.
  const sects = findAll(body, "sectPr");
  const breaks = model.blocks.filter((b) => b.type === "sectionBreak");
  const seq = [...breaks.map((b) => b._sect), child(body, "sectPr")].filter(Boolean);
  const colsOf = (sp) => {
    const c = child(sp, "cols");
    return { columns: Math.max(1, Math.min(4, Number(attr(c, "num")) || 1)), columnGap: fromTw(attr(c, "space")) ?? 36 };
  };
  breaks.forEach((b, i) => {
    const next = seq[i + 1];
    Object.assign(b, next ? colsOf(next) : { columns: 1 }, { start: attr(child(next, "type"), "val") === "continuous" ? "continuous" : "page" });
    delete b._sect;
  });
  if (breaks.length) report.kept(`${plural(breaks.length + 1, "section")} with their columns; one page size and margins are used for all of them.`);
  const sect = child(body, "sectPr") || sects[sects.length - 1];
  if (sect) {
    const pgSz = child(sect, "pgSz");
    const pgMar = child(sect, "pgMar");
    const page = defaultPage();
    const w = fromTw(attr(pgSz, "w"));
    const h = fromTw(attr(pgSz, "h"));
    if (w && h) {
      page.width = w;
      page.height = h;
      page.orientation = attr(pgSz, "orient") === "landscape" || w > h ? "landscape" : "portrait";
      const pw = Math.min(w, h);
      const ph = Math.max(w, h);
      page.size = Object.keys(PAGE_SIZES).find((k) => Math.abs(PAGE_SIZES[k].width - pw) < 3 && Math.abs(PAGE_SIZES[k].height - ph) < 3) || "custom";
    }
    for (const k of ["top", "right", "bottom", "left", "header", "footer"]) {
      const v = fromTw(attr(pgMar, k));
      if (v !== undefined) page.margins[k] = Math.abs(v);
    }
    const first = colsOf(seq[0] || sect);
    if (first.columns > 1) {
      page.columns = first.columns;
      page.columnGap = first.columnGap;
    }
    model.page = page;
    // a section without its own reference takes over the one of the section before
    const chain = [...seq].reverse();
    const settings = zipText(entries, [...rels.values()].find((r) => r.type === "settings")?.target || "word/settings.xml");
    const wanted = { default: "", ...(on(child(seq[0] || sect, "titlePg")) ? { first: "First" } : {}), ...(settings && on(find(parseXml(settings), "evenAndOddHeaders")) ? { even: "Even" } : {}) };
    for (const kind of ["header", "footer"]) {
      for (const [type, key] of Object.entries(wanted)) {
        const ref = chain.map((s) => children(s, `${kind}Reference`).find((r) => (attr(r, "type") || "default") === type)).find(Boolean);
        const target = ref && rels.get(attr(ref, "id"))?.target;
        const hx = target && zipText(entries, target);
        if (type !== "default") model[kind + key] = [];
        if (!hx) continue;
        ctx.rels = readRels(entries, target);
        model[kind + key] = readBlocks(children(parseXml(hx))[0] || { children: [] }, ctx).filter((b) => b.type === "paragraph").slice(0, 20);
        ctx.rels = rels;
      }
      if (model[kind].length) report.kept(`The ${kind} text${model[kind].some((p) => p.runs.some((r) => r.type === "field")) ? " with page numbers" : ""}.`);
    }
    if (model.headerFirst || model.headerEven) report.kept("Different headers and footers on the first page or on even pages.");
    pairHeaders(model);
  }

  settle();

  // properties
  const core = zipText(entries, "docProps/core.xml");
  if (core) {
    const c = parseXml(core);
    model.meta.title = textOf(find(c, "title")).trim();
    model.meta.author = textOf(find(c, "creator")).trim();
    model.meta.subject = textOf(find(c, "subject")).trim();
    model.meta.keywords = textOf(find(c, "keywords")).trim();
    model.meta.created = textOf(find(c, "created")).trim() || model.meta.created;
  }
  if (Object.keys(entries).some((n) => n.startsWith("word/charts/"))) report.dropped("Charts (their cached text may remain).");
  const c = ctx.counts;
  const paras = model.blocks.filter((b) => b.type === "paragraph").length;
  report.kept(`${plural(paras, "paragraph")}, text formatting and named styles.`);
  if (c.lists) report.kept(`${plural(c.lists, "list paragraph")} (bulleted and numbered, with levels).`);
  if (c.tables) report.kept(`${plural(c.tables, "table")} with merged cells and shading.`);
  if (c.images) report.kept(`${plural(c.images, "image")}${model.blocks.some((b) => b.type === "paragraph" && b.runs.some((r) => r.wrap && r.type === "image")) ? " (floating images with text wrapping)" : ""}.`);
  if (c.boxes) report.kept(`${plural(c.boxes, "text box", "text boxes")} with their formatting.`);
  if (c.links) report.kept(`${plural(c.links, "link")}.`);
  if (Object.keys(ctx.footnotes).length) report.kept(`${plural(Object.keys(ctx.footnotes).length, "footnote")}.`);
  if (model.blocks.some((b) => b.type === "paragraph" && (b.pchg || b.pins || b.pdel || b.runs.some((r) => r.ins || r.del || r.fmt)))) report.kept("Tracked changes (insertions, deletions, format and paragraph changes with their authors; accept or reject them with Document ▸ Review Changes…).");
  if (ctx.mergeFields.size) model.mergeFields = [...ctx.mergeFields];
  const doc = unmarkComments(normalizeDoc(model), ctx.comments);
  if (ctx.comments.length) report.kept(`${plural(ctx.comments.length, "comment")} with replies.`);
  return { doc, report, comments: ctx.comments };
}

/** Word comments: `map` gives every comment id the number of its thread; replies belong to the thread they answer. */
function readComments(entries) {
  const comments = [];
  const map = new Map();
  const xml = zipText(entries, "word/comments.xml");
  if (!xml) return { comments, map };
  const state = new Map(); // paraId → { parent, done }
  const ex = zipText(entries, "word/commentsExtended.xml");
  if (ex) for (const e of findAll(parseXml(ex), "commentEx")) state.set(attr(e, "paraId"), { parent: attr(e, "paraIdParent"), done: ["1", "true"].includes(attr(e, "done")) });
  const byPara = new Map(); // paraId → thread number
  const line = (el) => el.children.map((c) => (typeof c === "string" ? "" : c.local === "t" ? textOf(c) : c.local === "tab" ? "\t" : c.local === "br" ? "\n" : line(c))).join("");
  for (const el of findAll(parseXml(xml), "comment")) {
    const ps = findAll(el, "p");
    const msg = { author: attr(el, "author") || "", ts: parseTime(attr(el, "date")), text: ps.map(line).join("\n").trim() };
    const ids = ps.map((p) => attr(p, "paraId")).filter(Boolean);
    const st = state.get(ids[ids.length - 1]);
    const parent = st?.parent ? byPara.get(st.parent) : undefined;
    let n = parent;
    if (parent !== undefined) (comments[parent].replies ||= []).push(msg);
    else n = comments.push({ anchor: { kind: "doc" }, ...msg, ...(st?.done ? { resolved: true } : {}) }) - 1;
    for (const id of ids) byPara.set(id, n);
    map.set(attr(el, "id"), { n, root: parent === undefined });
  }
  return { comments, map };
}

/** The marker text for a comment range element; empty for replies and for text boxes. */
function commentMark(el, ctx) {
  const c = ctx.commentIds.get(attr(el, "id"));
  if (!c?.root || ctx.inBox) return "";
  if (el.local === "commentRangeStart") {
    ctx.commentsSeen.add(c.n);
    return marker(c.n);
  }
  if (el.local === "commentRangeEnd") return ctx.commentsSeen.has(c.n) ? marker(c.n, true) : "";
  if (ctx.commentsSeen.has(c.n)) return ""; // a reference without a range marks a point
  ctx.commentsSeen.add(c.n);
  return marker(c.n) + marker(c.n, true);
}

/** Reads the block children of a body / cell / footnote / header element. */
function readBlocks(parent, ctx, depth = 0) {
  const out = [];
  for (const el of parent.children) {
    if (typeof el === "string") continue;
    switch (el.local) {
      case "p":
        out.push(...readParagraph(el, ctx));
        break;
      case "tbl":
        if (depth > 0) {
          ctx.report.flattened("Tables inside table cells were converted to paragraphs.");
          for (const tc of findAll(el, "tc")) out.push(...readBlocks(tc, ctx, depth + 1));
        } else {
          const t = readTable(el, ctx);
          if (t) out.push(t);
        }
        break;
      case "sdt":
        out.push(...readBlocks(child(el, "sdtContent") || el, ctx, depth));
        break;
      case "customXml":
      case "ins":
      case "smartTag":
        out.push(...readBlocks(el, ctx, depth));
        break;
      case "del":
        ctx.report.dropped("Tracked deletions (the text that was deleted is not shown).");
        break;
      case "AlternateContent":
        out.push(...readBlocks(child(el, "Choice") || child(el, "Fallback") || el, ctx, depth));
        break;
    }
  }
  return out;
}

function readParagraph(p, ctx) {
  const pPr = child(p, "pPr");
  const wid = attr(child(pPr, "pStyle"), "val");
  const style = (wid && ctx.idMap.get(wid)) || "Normal";
  const props = pPrToProps(pPr);
  const para = { type: "paragraph", style, runs: [] };
  if (Object.keys(props).length) para.props = props;
  // numbering (direct or through the style)
  const numPr = child(pPr, "numPr");
  let numId = attr(child(numPr, "numId"), "val");
  let ilvl = Number(attr(child(numPr, "ilvl"), "val") || 0);
  if (!numPr && ctx.styleNum.has(style)) ({ numId, ilvl } = ctx.styleNum.get(style));
  if (numId && numId !== "0") {
    const fmt = ctx.numbering.get(numId)?.[ilvl] || "decimal";
    if (fmt !== "none") {
      para.list = { kind: fmt === "bullet" ? "bullet" : "number", level: Math.min(8, ilvl), id: `n${numId}` };
      ctx.counts.lists++;
      // the list's own indent is implied; remove a duplicated hanging indent
      if (para.props) {
        delete para.props.indentLeft;
        delete para.props.indentFirst;
      }
    }
  }
  // a bottom border on an empty paragraph is a horizontal rule
  if (find(pPr, "pBdr") && !find(p, "t") && !find(p, "drawing")) return [{ type: "rule" }];

  const blocks = [];
  const state = { field: null, instr: "", link: null, skip: false, ref: null };
  const marks = new Map(); // bookmark id → { name, from, to }
  const push = (r) => para.runs.push(state.rev && isText(r) ? { ...r, ...state.rev } : r);
  const pageBreak = () => {
    blocks.push({ ...para, runs: mergeRuns(para.runs) }, { type: "pageBreak" });
    para.runs = [];
    if (para.props) para.props = { ...para.props };
  };
  const walk = (el, link) => {
    for (const c of el.children) {
      if (typeof c === "string") continue;
      switch (c.local) {
        case "r":
          readRun(c, ctx, link, state, push, pageBreak);
          break;
        case "hyperlink": {
          const rel = ctx.rels.get(attr(c, "id"));
          const anchor = attr(c, "anchor");
          const href = rel?.external ? safeHref(rel.target) : anchor ? `#${anchor}` : null;
          if (href) ctx.counts.links++;
          walk(c, href || link);
          break;
        }
        case "fldSimple": {
          const instr = String(attr(c, "instr") || "").trim();
          const f = fieldKind(instr);
          const own = f ? null : refField(instr);
          const merge = mergeField(instr, ctx);
          if (f) push({ type: "field", field: f });
          else if (merge) push({ text: merge, ...rPrToMarks(child(child(c, "r"), "rPr"), ctx), ...(link ? { link } : {}) });
          else if (own) push(own.field === "ref" ? { ...own, _text: textOf(c) } : own);
          else {
            const h = /^HYPERLINK\s+"([^"]+)"/i.exec(instr);
            walk(c, h ? safeHref(h[1]) || link : link);
          }
          break;
        }
        case "ins":
        case "del": {
          // tracked changes: kept as ins / del marks with the author (accept or reject them in the Review panel)
          const prev = state.rev;
          state.rev = { [c.local]: String(attr(c, "author") || "Unknown").slice(0, 100) };
          walk(c, link);
          state.rev = prev;
          break;
        }
        case "commentRangeStart":
        case "commentRangeEnd": {
          const m = commentMark(c, ctx);
          if (m) para.runs.push({ text: m });
          break;
        }
        case "bookmarkStart":
          if (!/^_(Toc|GoBack)/.test(attr(c, "name") || "")) marks.set(attr(c, "id"), { name: attr(c, "name"), from: paraLength(para) });
          break;
        case "bookmarkEnd": {
          const b = marks.get(attr(c, "id"));
          if (b) b.to = paraLength(para);
          break;
        }
        case "smartTag":
        case "customXml":
        case "sdtContent":
          walk(c, link);
          break;
        case "sdt":
          walk(child(c, "sdtContent") || c, link);
          break;
        case "oMath":
        case "oMathPara":
          push({ text: textOf(c) });
          ctx.report.flattened("Equations were converted to plain text.");
          break;
      }
    }
  };
  walk(p, null);
  if (marks.size && !ctx.inBox) nameMarks(para, marks, ctx);
  para.runs = mergeRuns(para.runs);
  // tracked paragraph mark (inserted by a split, deleted by a join) and paragraph property change
  const mark = child(pPr, "rPr");
  if (child(mark, "ins")) para.pins = String(attr(child(mark, "ins"), "author") || "Unknown").slice(0, 100);
  if (child(mark, "del")) para.pdel = String(attr(child(mark, "del"), "author") || "Unknown").slice(0, 100);
  const pc = child(pPr, "pPrChange");
  if (pc) {
    const old = child(pc, "pPr");
    const oid = attr(child(old, "pStyle"), "val");
    const oprops = pPrToProps(old);
    const onum = child(old, "numPr");
    const oNumId = attr(child(onum, "numId"), "val");
    const fmt = oNumId && oNumId !== "0" ? ctx.numbering.get(oNumId)?.[Number(attr(child(onum, "ilvl"), "val") || 0)] || "decimal" : null;
    para.pchg = { author: String(attr(pc, "author") || "Unknown").slice(0, 100), style: (oid && ctx.idMap.get(oid)) || "Normal", ...(Object.keys(oprops).length ? { props: oprops } : {}), ...(fmt && fmt !== "none" ? { list: { kind: fmt === "bullet" ? "bullet" : "number", level: Math.min(8, Number(attr(child(onum, "ilvl"), "val") || 0)), id: `n${oNumId}` } } : {}) };
  }
  blocks.push(para);
  // a section ends after this paragraph (resolved in readDocx); the usual empty carrier paragraph is dropped
  const sp = child(pPr, "sectPr");
  if (sp) {
    if (!para.runs.length) blocks.pop();
    blocks.push({ type: "sectionBreak", _sect: sp });
    return blocks;
  }
  // a paragraph that only holds a page break becomes just the break
  if (blocks.length > 1) return blocks.filter((b) => b.type !== "paragraph" || b.runs.length);
  return blocks;
}

/** Remembers which part of the paragraph each bookmark covers (settleRefs matches the references to them). */
function nameMarks(para, marks, ctx) {
  const seq = para.runs.findIndex((r) => r.type === "field" && r.field === "seq");
  const at = seq < 0 ? -1 : para.runs.slice(0, seq).reduce((n, r) => n + runLength(r), 0);
  const len = paraLength(para);
  for (const { name, from, to = len } of marks.values()) {
    if (!name || from > len) continue;
    para.bm ||= uid("b");
    const whole = from === 0 && to >= len;
    let part = {};
    if (at < 0) part = whole ? {} : { partial: true };
    else if (from > at) part = { show: "text" };
    else if (to <= at) part = { partial: true };
    else part = { show: to === at + 1 ? (from === at && at > 0 ? "number" : "label") : "full" };
    ctx.marks.set(name, { bm: para.bm, ...part });
  }
}

/** SEQ, REF and PAGEREF instructions as model fields (null: keep the stored text). */
function refField(instr) {
  const m = /^\s*(SEQ|REF|PAGEREF)\s+(?:"([^"]+)"|(\S+))(.*)$/is.exec(instr);
  if (!m) return null;
  const kind = m[1].toUpperCase();
  const name = m[2] || m[3];
  const sw = m[4];
  // counters that restart, repeat, hide or use letters stay text
  if (kind === "SEQ") return /\\[rchsn]\b/i.test(sw) || /\\\*\s*(?!ARABIC|MERGEFORMAT)\w/i.test(sw) ? null : { type: "field", field: "seq", seq: name };
  if (/^_Toc/.test(name) || /\\p\b/i.test(sw)) return null;
  return { type: "field", field: "ref", _name: name, show: kind === "PAGEREF" ? "page" : /\\[rnw]\b/i.test(sw) ? "number" : undefined };
}

/** The name in a MERGEFIELD instruction, noted as a field of the document. */
function mergeField(instr, ctx) {
  const m = /^\s*MERGEFIELD\s+(?:"([^"]+)"|(\S+))/i.exec(instr);
  const name = m && (m[1] || m[2]).replace(/[«»]/g, "").trim();
  if (name) ctx.mergeFields.add(name);
  return name ? fieldMark(name) : null;
}

function fieldKind(instr) {
  const k = instr.trim().split(/\s+/)[0]?.toUpperCase();
  if (k === "PAGE") return "page";
  if (k === "NUMPAGES" || k === "SECTIONPAGES") return "pages";
  if (k === "DATE" || k === "TIME" || k === "CREATEDATE" || k === "SAVEDATE") return "date";
  return null;
}

function readRun(r, ctx, link, state, push, pageBreak) {
  const marks = rPrToMarks(child(r, "rPr"), ctx);
  if (link) marks.link = link;
  // a tracked format change: the formatting before it
  const chg = child(child(r, "rPr"), "rPrChange");
  if (chg && !ctx.inBox) marks.fmt = { author: String(attr(chg, "author") || "Unknown").slice(0, 100), old: rPrToMarks(child(chg, "rPr"), ctx) };
  const add = (text) => {
    if (state.ref && text) {
      state.ref._text = (state.ref._text || "") + text;
      state.ref._marks ||= marks;
    }
    if (state.skip || !text || state.field === "instr") return;
    push({ text, ...marks, ...(!link && state.fieldLink ? { link: state.fieldLink } : {}) });
  };
  for (const c of r.children) {
    if (typeof c === "string") continue;
    switch (c.local) {
      case "t":
      case "delText":
        add(textOf(c));
        break;
      case "tab":
      case "ptab":
        add("\t");
        break;
      case "br":
      case "cr":
        if (attr(c, "type") === "page") pageBreak();
        else {
          if (attr(c, "type") === "column") ctx.report.flattened("Column breaks became line breaks.");
          if (!state.skip) push({ type: "break" });
        }
        break;
      case "noBreakHyphen":
        add("‑");
        break;
      case "sym": {
        const ch = parseInt(attr(c, "char") || "", 16);
        if (ch > 0xf000) ctx.report.flattened("Symbol font characters were replaced by bullets.");
        add(ch > 0xf000 ? "•" : Number.isFinite(ch) ? String.fromCodePoint(ch) : "");
        break;
      }
      case "fldChar": {
        const t = attr(c, "fldCharType");
        if (t === "begin") {
          state.field = "instr";
          state.instr = "";
        } else if (t === "separate") {
          const f = fieldKind(state.instr);
          const h = /^\s*HYPERLINK\s+"([^"]+)"/i.exec(state.instr);
          state.fieldLink = h ? safeHref(h[1]) : null;
          const merge = mergeField(state.instr, ctx);
          state.field = "result";
          if (merge) {
            add(merge);
            state.skip = true;
          } else if (f) {
            push({ type: "field", field: f });
            state.skip = true;
          } else {
            const own = refField(state.instr);
            if (own) {
              push(own);
              state.skip = true;
              if (own.field === "ref") state.ref = own;
            }
          }
        } else if (t === "end") {
          // a field without a stored result
          const merge = state.field === "instr" && mergeField(state.instr, ctx);
          state.field = null;
          if (merge) add(merge);
          state.field = null;
          state.skip = false;
          state.ref = null;
          state.fieldLink = null;
        }
        break;
      }
      case "commentReference": {
        const m = commentMark(c, ctx);
        if (m) push({ text: m });
        break;
      }
      case "instrText":
        if (state.field === "instr") state.instr += textOf(c);
        break;
      case "drawing":
      case "pict":
      case "object":
        readDrawing(c, ctx, push);
        break;
      case "AlternateContent": {
        const choice = child(c, "Choice");
        if (choice && find(choice, "blip")) readDrawing(choice, ctx, push);
        else if (choice && find(choice, "txbxContent")) readDrawing(choice, ctx, push);
        else if (child(c, "Fallback")) readDrawing(child(c, "Fallback"), ctx, push);
        break;
      }
      case "footnoteReference":
      case "endnoteReference": {
        const id = `${c.local === "footnoteReference" ? "fn" : "en"}${attr(c, "id")}`;
        if (ctx.footnotes[id]) push({ type: "footnote", id });
        break;
      }
    }
  }
}

function readDrawing(el, ctx, push) {
  const blip = find(el, "blip");
  const imagedata = find(el, "imagedata");
  const rid = blip ? attr(blip, "embed") || attr(blip, "link") : imagedata ? attr(imagedata, "id") : null;
  if (!rid) {
    if (find(el, "chart")) ctx.report.dropped("Charts.");
    else if (find(el, "txbxContent")) {
      const box = readTextBox(el, ctx);
      if (box) push(box);
      else {
        // a text box inside a text box: its text
        const txt = findAll(find(el, "txbxContent"), "t").map(textOf).join("");
        if (txt) push({ text: ` ${txt} ` });
        ctx.report.flattened("Text boxes inside text boxes were converted to inline text.");
      }
    } else ctx.report.dropped("Shapes, SmartArt and embedded objects.");
    return;
  }
  // Word 2016+ SVG: prefer the SVG extension over the PNG fallback
  const svgBlip = find(el, "svgBlip");
  const rel = ctx.rels.get((svgBlip && attr(svgBlip, "embed")) || rid);
  if (!rel || rel.external) {
    ctx.report.dropped("Linked (external) images.");
    return;
  }
  const bytes = ctx.entries[rel.target];
  const mime = bytes && sniffImage(bytes, rel.target);
  if (!mime) {
    ctx.report.dropped(`An image in a format Office Studio cannot show (${rel.target.split(".").pop().toUpperCase()}, for example EMF or WMF).`);
    return;
  }
  let id = ctx.mediaByTarget.get(rel.target);
  if (!id) {
    id = `img${Object.keys(ctx.media).length + 1}`;
    const size = imageSize(bytes, mime);
    ctx.media[id] = { id, mime, name: rel.target.split("/").pop(), bytes, ...(size ? { w: size.w, h: size.h } : {}) };
    ctx.mediaByTarget.set(rel.target, id);
  }
  const ext = find(el, "extent");
  let width = Number(attr(ext, "cx")) / EMU;
  let height = Number(attr(ext, "cy")) / EMU;
  if (!(width > 0 && height > 0)) {
    // VML: style="width:100pt;height:50pt"
    const shape = find(el, "shape");
    const style = String(attr(shape, "style") || "");
    width = parseFloat(/width:\s*([\d.]+)pt/.exec(style)?.[1]) || (ctx.media[id].w || 200) * 0.75;
    height = parseFloat(/height:\s*([\d.]+)pt/.exec(style)?.[1]) || (ctx.media[id].h || 150) * 0.75;
  }
  const anchor = find(el, "anchor");
  const vstyle = String(attr(find(el, "shape"), "style") || "");
  const wrap = anchor ? floatSide(anchor) : /position:\s*absolute/.test(vstyle) ? (/mso-position-horizontal:\s*left/.test(vstyle) ? "left" : "right") : null;
  if (anchor && !wrap) ctx.report.flattened("Images in front of or behind the text, or with text above and below only, were placed inline.");
  const docPr = find(el, "docPr");
  const alt = attr(docPr, "descr") || attr(docPr, "title") || "";
  ctx.counts.images++;
  push({ type: "image", media: id, width, height, ...(alt ? { alt } : {}), ...(wrap ? { wrap } : {}) });
}

/** The side a floating object sits on when text wraps around it ("left" | "right"), or null (no side wrapping). */
function floatSide(anchor) {
  if (find(anchor, "wrapNone") || find(anchor, "wrapTopAndBottom")) return null;
  const ph = child(anchor, "positionH");
  const align = textOf(child(ph, "align")).trim();
  if (align) return align === "left" || align === "inside" ? "left" : "right";
  const off = Number(textOf(child(ph, "posOffset")));
  return Number.isFinite(off) && off < 1440000 ? "left" : "right";
}

/** A text box (DrawingML wps:wsp or VML v:textbox) as a textbox run: formatted paragraphs, width, side and colors. */
function readTextBox(el, ctx) {
  if (ctx.inBox) return null;
  const content = find(el, "txbxContent");
  ctx.inBox = true;
  const blocks = readBlocks(content, ctx).filter((b) => b.type === "paragraph");
  ctx.inBox = false;
  const paras = blocks.map((p) => ({ runs: p.runs.filter(isText).map(({ link: _l, ins: _i, del: _d, fmt: _f, ...m }) => m), ...(p.props?.align ? { align: p.props.align } : {}) }));
  const shape = el.local === "shape" ? el : find(el, "shape");
  const style = String(attr(shape, "style") || "");
  let width = Number(attr(find(el, "extent"), "cx")) / EMU;
  if (!(width > 0)) width = parseFloat(/width:\s*([\d.]+)pt/.exec(style)?.[1]) || 180;
  const anchor = find(el, "anchor");
  const wrap = anchor ? floatSide(anchor) || "none" : /position:\s*absolute/.test(style) ? (/mso-position-horizontal:\s*left/.test(style) ? "left" : "right") : "none";
  const box = { type: "textbox", paras, width, wrap };
  const spPr = find(el, "spPr");
  const color = (node) => (node ? normColor(`#${attr(child(node, "srgbClr"), "val") || ""}`) : undefined);
  if (spPr) {
    const fill = color(child(spPr, "solidFill"));
    const ln = child(spPr, "ln");
    const border = ln && !child(ln, "noFill") ? color(child(ln, "solidFill")) : undefined;
    if (fill) box.fill = fill;
    if (border) box.border = border;
  } else if (shape) {
    if (attr(shape, "filled") !== "f" && normColor(attr(shape, "fillcolor"))) box.fill = normColor(attr(shape, "fillcolor"));
    if (attr(shape, "stroked") !== "f") box.border = normColor(attr(shape, "strokecolor")) || "#000000";
  }
  ctx.counts.boxes = (ctx.counts.boxes || 0) + 1;
  return box;
}

function readTable(tbl, ctx) {
  ctx.counts.tables++;
  const cols = children(child(tbl, "tblGrid"), "gridCol").map((g) => fromTw(attr(g, "w")) || 72);
  const tblPr = child(tbl, "tblPr");
  const tb = child(tblPr, "tblBorders");
  const top = child(tb, "top") || child(tb, "insideH");
  let borders = { style: "single", width: 0.5, color: "#808080" };
  if (tb && top && ["nil", "none"].includes(attr(top, "val"))) borders = { style: "none", width: 0.5, color: "#808080" };
  else if (top) borders = { style: "single", width: Math.max(0.25, Number(attr(top, "sz") || 4) / 8), color: normColor(`#${attr(top, "color") || "808080"}`) || "#808080" };
  else if (!child(tblPr, "tblStyle")) borders = { style: "none", width: 0.5, color: "#808080" };
  const rows = [];
  const active = []; // grid column -> origin cell of a vertical merge
  for (const tr of children(tbl, "tr")) {
    const row = { cells: [] };
    if (find(child(tr, "trPr"), "tblHeader")) row.header = true;
    const height = fromTw(attr(child(child(tr, "trPr"), "trHeight"), "val"));
    if (height > 0) row.height = height;
    let col = Number(attr(child(child(tr, "trPr"), "gridBefore"), "val") || 0);
    const tcs = [];
    for (const c of tr.children) {
      if (typeof c === "string") continue;
      if (c.local === "tc") tcs.push(c);
      else if (c.local === "sdt") tcs.push(...findAll(c, "tc"));
    }
    for (const tc of tcs) {
      const tcPr = child(tc, "tcPr");
      const span = Math.max(1, Number(attr(child(tcPr, "gridSpan"), "val") || 1));
      const vm = child(tcPr, "vMerge");
      const vmVal = vm ? attr(vm, "val") || "continue" : null;
      if (vmVal === "continue" && active[col]) {
        active[col].rowspan = (active[col].rowspan || 1) + 1;
        col += span;
        continue;
      }
      const cell = { blocks: readBlocks(tc, ctx, 1).filter((b) => b.type === "paragraph") };
      if (!cell.blocks.length) cell.blocks.push({ type: "paragraph", style: "Normal", runs: [] });
      if (span > 1) cell.colspan = span;
      const fill = attr(child(tcPr, "shd"), "fill");
      if (fill && fill !== "auto") cell.shading = normColor(`#${fill}`);
      const va = attr(child(tcPr, "vAlign"), "val");
      if (va === "center") cell.vAlign = "middle";
      else if (va === "bottom") cell.vAlign = "bottom";
      for (let k = 0; k < span; k++) active[col + k] = vmVal === "restart" ? cell : null;
      if (vmVal === "restart") active[col] = cell;
      row.cells.push(cell);
      col += span;
    }
    rows.push(row);
  }
  if (!rows.length) return null;
  const ncols = Math.max(cols.length, ...rows.map((r) => r.cells.reduce((n, c) => n + (c.colspan || 1), 0)));
  while (cols.length < ncols) cols.push(72);
  return { type: "table", cols, rows, borders };
}
