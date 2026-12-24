// The story pages (docs/website.md, "Story pages"): one idea each, told by scrolling. Copy comes from
// site/content/stories/<id>.<lang>.md, pictures from scripts/site-stories.mjs. Everything here is complete without
// JavaScript; site/assets/js/story/<id>.js moves the pictures into a sticky stage when motion is welcome.
import { readFileSync } from "node:fs";
import { html, raw } from "../lib/html.js";
import { mdInline } from "../lib/content.js";
import { icon, label } from "./layout.js";
import { markSvg } from "../../scripts/lib/site-cafe.mjs";

const CAFE = JSON.parse(readFileSync(new URL("../data/cafe.json", import.meta.url), "utf8"));

/** The pages in the order of the story. `path` is the same in both languages. `state`: now, beta or dev. */
export const STORIES = [
  { id: "vision", path: "vision/" },
  { id: "ai", path: "ai/" },
  { id: "voice", path: "voice/" },
  { id: "world", path: "studios/world/", section: "studios" },
  { id: "sound", path: "studios/sound/", section: "studios" },
  { id: "extensions", path: "extensions/" },
];

export const storyCopy = (ctx, id) => ctx.content(`stories/${id}`);

/** A status mark: now, beta or dev. */
export const status = (ctx, state) => html`<span class="st st--${state}">${ctx.t(`st.${state}`)}</span>`;

/** Two-tone headline from the front matter: "plain *emphasis*". */
export const headline = (m) => raw(mdInline(m.headline));

/** Fixed pictures of the café project; `lang` is null for pieces without words. */
const cafe = (ctx, name, lang) => ctx.u.asset(`stories/cafe/${name}${lang ? `.${ctx.lang}` : ""}.webp`);

/** Sections of the content file whose ids are given, in that order. */
const pick = (c, ids) => ids.map((id) => {
  const s = c.sections.find((x) => x.id === id);
  if (!s) throw new Error(`site: story section {${id}} is missing`);
  return s;
});

export function opening(ctx, m, kicker, extra = "") {
  return html`<header class="open wrap">
  ${label(kicker)}
  <h1 class="display open__title">${headline(m)}</h1>
  <p class="lead">${m.lead}</p>
  ${extra}
</header>`;
}

/** "## Title {id state}" sections as a list of what exists and what does not. */
export function states(ctx, c, m) {
  const rows = c.sections.filter((s) => s.id.startsWith("state-"));
  return html`<section class="section wrap" aria-labelledby="states">
  <div class="section__head">${label(ctx.t("story.states"))}
    <h2 class="display h2" id="states">${m.states_title}</h2>
    <p class="section__lead">${m.states_lead}</p>
  </div>
  <dl class="states">${rows.map((s) => html`<div><dt>${s.title}</dt><dd>${status(ctx, s.icon)}</dd><dd>${raw(s.html)}</dd></div>`)}</dl>
</section>`;
}

/** Links to the other story pages: large names, one sentence, no cards. */
export function doors(ctx, current = null) {
  const { u, lang } = ctx;
  return html`<ul class="doors" role="list">${ctx.stories.filter((s) => s.id !== current).map((s) => {
    const m = storyCopy(ctx, s.id).meta;
    return html`<li class="door"><a href="${u.page(lang, s.path)}">
      <span class="door__name display">${m.name}</span>
      <span class="door__text">${m.teaser}</span>
      ${m.state ? status(ctx, m.state) : ""}
    </a></li>`;
  })}</ul>`;
}

export function closing(ctx, id, m) {
  const { t, u, lang } = ctx;
  return html`<section class="section wrap" aria-labelledby="doors">
  <div class="section__head"><h2 class="display h2" id="doors">${m.doors_title ?? t("story.more")}</h2></div>
  ${doors(ctx, id)}
</section>
<section class="section wrap cta" aria-labelledby="cta-title">
  <h2 class="display cta__title" id="cta-title">${m.cta_title}</h2>
  <p class="section__lead">${m.cta_lead}</p>
  <div class="actions">
    <a class="btn btn--primary btn--lg" href="${u.page(lang, "download/")}" data-dl-cta="${t("cta.downloadFor")}">${icon(ctx, "download")}<span>${t("cta.download")}</span></a>
    ${m.docs ? html`<a class="btn btn--lg" href="${ctx.resolve(m.docs, "href") ?? m.docs}">${m.docs_label}</a>` : html`<a class="btn btn--lg" href="${u.page(lang, "studios/")}">${t("cta.studios")}</a>`}
  </div>
</section>`;
}

// ------------------------------------------------------------------------------------------------ the idea

/** Outlines, nodes and handles of the finished mark, from the same path data as the picture: what the node tool shows. */
function nodes(paths) {
  const lines = [];
  const dots = [];
  for (const d of paths) {
    const n = d.match(/-?\d+(\.\d+)?|[MLCZ]/g);
    let at = [0, 0];
    for (let i = 0; i < n.length;) {
      const c = n[i++];
      if (c === "Z") continue;
      const pts = n.slice(i, i + (c === "C" ? 6 : 2)).map(Number);
      i += pts.length;
      const end = pts.slice(-2);
      if (c === "C") lines.push(`M${at}L${pts.slice(0, 2)}M${end}L${pts.slice(2, 4)}`);
      dots.push(end);
      at = end;
    }
  }
  return html`<path class="n-line" d="${paths.join(" ")}"/><path class="n-arm" d="${lines.join("")}"/>${dots.map(([x, y]) => html`<rect class="n-dot" x="${x - 8}" y="${y - 8}" width="16" height="16"/>`)}`;
}
const MARK = [...markSvg().matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);

/** The café, from the inside out: id, studio, state, picture, size, and where it lies in the next one. */
function cafeLayers(ctx) {
  const l = ctx.lang;
  return [
    { id: "wish", aspect: [16, 7], rect: [0.16, 0.76, 0.68, 0.16] },
    { id: "logo", studio: "vector", state: "now", src: cafe(ctx, "logo"), size: [1000, 1000], rect: CAFE.logo },
    { id: "poster", studio: "layout", state: "now", src: cafe(ctx, "poster", l), size: [1000, 1414], rect: CAFE.poster },
    { id: "world", studio: "world", state: "beta", src: cafe(ctx, "world", l), size: [1600, 900], rect: CAFE.world },
    { id: "film", studio: "scene", state: "now", src: cafe(ctx, "film", l), size: [1600, 900], rect: CAFE.film[l] },
    { id: "site", studio: "code", state: "now", src: cafe(ctx, "site", l), size: [1600, 1000], rect: CAFE.site[l] },
    { id: "app", src: cafe(ctx, "app", l), size: [2160, 1350], rect: null },
  ];
}

const studioName = (ctx, id) => (id === "world" ? "World Studio" : ctx.content(`studios/${id}`).meta.title);

export function visionPage(ctx) {
  const { t } = ctx;
  const c = storyCopy(ctx, "vision");
  const m = c.meta;
  const layers = cafeLayers(ctx);
  const steps = pick(c, layers.map((l) => l.id));
  const hands = pick(c, ["draft", "ribbons", "handle", "letters"]);
  const [together] = pick(c, ["together"]);
  return html`<article class="story">
${opening(ctx, m, t("story.label"))}

<section class="scene scene--side zoom" data-zoom aria-label="Café Aurora">
  <div class="scene__stage" aria-hidden="true"><div class="zoom__view"></div><span class="zoom__out">${m.zoom_label} <span data-zoom-out>100 %</span></span></div>
  <ol class="steps" role="list">${layers.map((l, i) => {
    const s = steps[i];
    const [w, h] = l.size ?? l.aspect;
    return html`<li class="step">
      <div class="step__t">
        ${l.studio ? html`<p class="step__top"><span>${studioName(ctx, l.studio)}</span>${status(ctx, l.state)}</p>` : ""}
        <h2 class="step__h">${s.title}</h2>
        <div class="prose">${raw(s.html)}</div>
      </div>
      <figure class="step__fig" data-aspect="${w}/${h}"${l.rect ? raw(` data-rect="${l.rect.join(",")}"`) : ""}>${l.src
        ? html`<img src="${l.src}" width="${w}" height="${h}" alt="" loading="lazy" decoding="async">`
        : html`<div class="wish"><p>${m.wish}</p></div>`}</figure>
    </li>`;
  })}</ol>
</section>
<div class="wrap zoom__note"><p class="note-line">${m.note}</p></div>

<section class="section wrap" aria-labelledby="hand">
  <div class="section__head"><h2 class="display h2" id="hand">${m.hand_title}</h2><p class="section__lead">${m.hand_lead}</p></div>
  <figure class="pair">
    <img src="${cafe(ctx, "logo-draft")}" width="1000" height="1000" alt="${m.draft_alt}" loading="lazy" decoding="async">
    <img src="${cafe(ctx, "logo")}" width="1000" height="1000" alt="${m.final_alt}" loading="lazy" decoding="async">
  </figure>
</section>
<div class="scene scene--side hand" data-hand>
  <div class="scene__stage"><div class="hand__art">
    <img src="${cafe(ctx, "logo-draft")}" width="1000" height="1000" alt="${m.draft_alt}" loading="lazy" decoding="async">
    <div class="hand__new"><img src="${cafe(ctx, "logo")}" width="1000" height="1000" alt="${m.final_alt}" loading="lazy" decoding="async"></div>
    <span class="hand__edge"></span>
    <svg class="hand__marks" viewBox="0 0 1000 1000" aria-hidden="true">
      <g class="m1" transform="translate(150 35) scale(.7)">${nodes(MARK.slice(0, 3))}</g>
      <g class="m2" transform="translate(150 35) scale(.7)">${nodes(MARK.slice(3))}</g>
      <g class="m3"><path class="n-line" d="M90 879H910M90 783H910"/></g>
    </svg>
  </div></div>
  <ol class="steps" role="list">${hands.map((s) => html`<li class="step"><div class="step__t"><h3 class="step__h">${s.title}</h3><div class="prose">${raw(s.html)}</div></div></li>`)}</ol>
</div>

<section class="section wrap" aria-labelledby="ports">
  <div class="section__head">${label(t("story.ports"))}<h2 class="display h2" id="ports">${m.ports_title}</h2><p class="section__lead">${m.ports_lead}</p></div>
  <div class="ports">${pick(c, ["images", "vector", "office", "video", "three"]).map((s) => {
    const [a, b] = s.html.split(/<hr\s*\/?>/).map((x) => x.replace(/<\/?p>/g, "").trim());
    if (!b) throw new Error(`site: {${s.id}} needs two parts divided by ***`);
    return html`<div class="port"><h3>${s.title}</h3><dl><div><dt>${m.ports_in}</dt><dd>${raw(a)}</dd></div><div><dt>${m.ports_out}</dt><dd>${raw(b)}</dd></div></dl></div>`;
  })}</div>
</section>

<section class="section wrap" aria-labelledby="together">
  <div class="section__head">${label(t("story.together"))}<h2 class="display h2" id="together">${m.together_title}</h2></div>
  <div class="prose">${raw(together.html)}</div>
</section>

${states(ctx, c, m)}
${closing(ctx, "vision", m)}
</article>`;
}

/** Page bodies by story id; build.mjs adds one page per entry. */
export const STORY_PAGES = { vision: visionPage };
