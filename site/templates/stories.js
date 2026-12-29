// The story pages (docs/website.md, "Story pages"): one idea each, told by scrolling. Copy comes from
// site/content/stories/<id>.<lang>.md, pictures from scripts/site-stories.mjs. Everything here is complete without
// JavaScript; site/assets/js/story/<id>.js moves the pictures into a sticky stage when motion is welcome.
import { readFileSync } from "node:fs";
import { html, raw } from "../lib/html.js";
import { mdInline } from "../lib/content.js";
import { icon, label } from "./layout.js";
import { INKS, box } from "../assets/js/story/cells.js";
import { markSvg } from "../../scripts/lib/site-cafe.mjs";

const AGENTS = JSON.parse(readFileSync(new URL("../data/agents.json", import.meta.url), "utf8"));
const STATUS = JSON.parse(readFileSync(new URL("../data/status.json", import.meta.url), "utf8"));
const CAFE = JSON.parse(readFileSync(new URL("../data/cafe.json", import.meta.url), "utf8"));

/** The pages in the order of the story. `path` is the same in both languages.
 *  `feature` names the entry of site/data/status.json that the page is about, when it is not simply available. */
export const STORIES = [
  { id: "vision", path: "vision/" },
  { id: "ai", path: "ai/" },
  { id: "voice", path: "voice/", feature: "hands-free" },
  { id: "world", path: "studios/world/", section: "studios", feature: "world" },
  { id: "sound", path: "studios/sound/", section: "studios", feature: "sound" },
  { id: "extensions", path: "extensions/" },
];

/** The copy of a story page, with {beta} and {next} filled in from site/data/status.json. */
export function storyCopy(ctx, id) {
  const c = ctx.content(`stories/${id}`);
  const fill = (s) => (typeof s === "string" ? s.replace(/\{(beta|next)\}/g, (_, k) => STATUS[k]) : s);
  return { ...c, meta: Object.fromEntries(Object.entries(c.meta).map(([k, v]) => [k, fill(v)])), intro: fill(c.intro), sections: c.sections.map((s) => ({ ...s, title: fill(s.title), html: fill(s.html) })) };
}

/** Where a feature stands: now, beta or dev (site/data/status.json). */
export function stateOf(feature) {
  const state = STATUS.features[feature];
  if (!state) throw new Error(`site: "${feature}" is not in site/data/status.json`);
  return state;
}

/** The status mark of a feature. */
export const status = (ctx, feature) => html`<span class="st st--${stateOf(feature)}">${ctx.t(`st.${stateOf(feature)}`, { beta: STATUS.beta })}</span>`;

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

/** The first screen. `art` is what already moves there: every story page shows its subject before the first scroll. */
export function opening(ctx, m, kicker, extra = "", art = "") {
  return html`<header class="open wrap${art ? " open--art" : ""}">
  <div class="open__text">
  ${label(kicker)}
  <h1 class="display open__title">${headline(m)}</h1>
  <p class="lead">${m.lead}</p>
  ${extra}
  </div>
  ${art}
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
      ${s.feature ? status(ctx, s.feature) : ""}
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
    { id: "logo", studio: "vector", state: "studios", src: cafe(ctx, "logo"), size: [1000, 1000], rect: CAFE.logo },
    { id: "poster", studio: "layout", state: "studios", src: cafe(ctx, "poster", l), size: [1000, 1414], rect: CAFE.poster },
    { id: "world", studio: "world", state: "world", src: cafe(ctx, "world", l), size: [1600, 900], rect: CAFE.world },
    { id: "film", studio: "scene", state: "studios", src: cafe(ctx, "film", l), size: [1600, 900], rect: CAFE.film[l] },
    { id: "site", studio: "code", state: "studios", src: cafe(ctx, "site", l), size: [1600, 1000], rect: CAFE.site[l] },
    { id: "app", src: cafe(ctx, "app", l), size: [2160, 1350], rect: null },
  ];
}

/** Widths of the home page's copies, which phones use here too. */
const SMALL = { poster: 420, world: 900, film: 640, site: 760 };

const studioName = (ctx, id) => (id === "world" ? "World Studio" : ctx.content(`studios/${id}`).meta.title);

/** A sentence that types itself: one span per letter, so CSS alone can time it. Always decoration, never the only copy. */
const typed = (text) => html`<p class="typed">${text.split(" ").map((word, w, all) => {
  const before = all.slice(0, w).join(" ").length + (w ? 1 : 0);
  return html`<span class="typed__w">${[...word].map((c, i) => html`<span style="--i:${before + i}">${c}</span>`)}</span> `;
})}<span class="typed__caret"></span></p>`;

/** The first screen of the idea: the sentence, and the cup that grows out of it. */
const dawn = (m) => html`<div class="dawn__art" aria-hidden="true">
  ${typed(m.wish)}
  <svg class="dawn__cup" viewBox="150 -150 760 1050">
    <defs><linearGradient id="steam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ffb27c"/><stop offset=".42" stop-color="#7fe3c8"/><stop offset="1" stop-color="#9d8cf8"/></linearGradient></defs>
    <path class="dawn__thread" pathLength="1" d="M480 -148 C590 -110 400 -60 520 40"/>
    <g class="dawn__fill">${MARK.map((d, i) => html`<path d="${d}" fill="${i < 3 ? "url(#steam)" : i < 5 ? "var(--cup)" : "#f2785c"}"/>`)}</g>
    ${MARK.map((d, i) => html`<path class="dawn__line" pathLength="1" style="--k:${i}" d="${d}"/>`)}
    <g class="dawn__nodes">${nodes(MARK)}</g>
  </svg>
</div>`;

// ------------------------------------------------------------------------------------------------ home

/** The home page's first screen: one sentence, and what was made from it, dealt out from underneath like cards. */
export function deal(ctx, m) {
  const img = (name, w, h, lang, eager) => html`<img class="deal__i deal__i--${name}" src="${ctx.u.asset(`stories/home/${name}${lang ? `.${ctx.lang}` : ""}.webp`)}" width="${w}" height="${h}" alt="" decoding="async"${raw(eager ? ' fetchpriority="high"' : "")}>`;
  return html`<div class="deal" role="img" aria-label="${m.pieces_alt}">
    ${img("world", 900, 506, true, true)}${img("site", 760, 475, true)}${img("film", 640, 360, true)}${img("poster", 420, 594, true)}${img("logo", 360, 360, false)}
    <p class="deal__wish" aria-hidden="true">${m.wish}</p>
  </div>`;
}

/** Drawings for the three ways to work: a sentence, the same mark with its nodes, and two pointers on it. */
export function wayArt(ctx, id, m) {
  if (id === "words") return html`<div class="way__art" aria-hidden="true">${typed(m.wish)}</div>`;
  const pointer = (cls, x, y) => html`<path class="${cls}" transform="translate(${x} ${y}) scale(4)" d="M0 0 L0 17 L4.6 13.2 L7.6 20 L10.8 18.6 L7.8 12 L13.6 11.6 Z"/>`;
  return html`<div class="way__art" aria-hidden="true"><svg viewBox="170 0 740 880">
    ${MARK.map((d, i) => html`<path d="${d}" fill="${i < 3 ? "var(--steam)" : i < 5 ? "var(--cup)" : "#f2785c"}"/>`)}
    ${id === "hands" ? html`<g>${nodes(MARK.slice(0, 3))}</g>${pointer("way__me", 542, 184)}` : html`<g>${nodes(MARK.slice(3, 4))}</g>${pointer("way__you", 818, 650)}${pointer("way__me", 330, 640)}`}
  </svg></div>`;
}

export function visionPage(ctx) {
  const { t } = ctx;
  const c = storyCopy(ctx, "vision");
  const m = c.meta;
  const layers = cafeLayers(ctx);
  const steps = pick(c, layers.map((l) => l.id));
  const hands = pick(c, ["draft", "ribbons", "handle", "letters"]);
  const [together] = pick(c, ["together"]);
  return html`<article class="story">
<div class="dawn" data-dawn>${opening(ctx, m, t("story.label"), "", dawn(m))}</div>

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
        ? html`<img src="${l.src}"${raw(SMALL[l.id] ? ` srcset="${ctx.u.asset(`stories/home/${l.id}.${ctx.lang}.webp`)} ${SMALL[l.id]}w, ${l.src} ${w}w" sizes="(max-width: 859px) 50vw, 1600px"` : "")} width="${w}" height="${h}" alt="" loading="lazy" decoding="async">`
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

// ------------------------------------------------------------------------------------------------ AI your way

/** What the terminal printed (scripts/lib/site-agents.mjs), without layer ids and the closing remark. */
function terminal(lang, which) {
  const lines = AGENTS[lang][which].split("\n").filter((l) => !l.startsWith("~")).map((l) => l.replace(/ \(n\w{8}\)/, "").replace(/ ~$/, ""));
  const keep = which === "lint" ? [lines[0], lines[1]] : [lines[0], lines[1], lines[lines.length - 1]];
  return `$ ofini proto lint ${which === "fix" ? "--fix --in-place " : ""}cafe.ofini\n${keep.join("\n")}`;
}

export function aiPage(ctx) {
  const { t, u, lang } = ctx;
  const c = storyCopy(ctx, "ai");
  const m = c.meta;
  const steps = pick(c, ["assistant", "agent", "lint", "fix", "local", "undo"]);
  const state = [1, 2, 2, 3, 4, 3];
  const img = (n, eager) => html`<img src="${u.asset(`stories/ai/state-${n}.${lang}.webp`)}" width="780" height="1360" alt="" decoding="async"${raw(eager ? ` fetchpriority="${n === 1 ? "high" : "low"}"` : ' loading="lazy"')}>`;
  const who = { assistant: t("ai.assistant"), agent: t("ai.agent"), lint: t("ai.terminal"), fix: t("ai.terminal"), local: t("ai.local") };
  const quote = (s) => /<blockquote>\s*<p>([\s\S]*?)<\/p>/.exec(s.html)?.[1] ?? "";
  const ask = (s) => (s.id === "lint" || s.id === "fix" ? html`<pre class="ask ask--term" translate="no"><code>${terminal(lang, s.id)}</code></pre>` : quote(s) ? html`<p class="ask ask--say">${raw(quote(s))}</p>` : "");
  const list = (ids, title, lead, id) => html`<section class="section wrap" aria-labelledby="${id}">
  <div class="section__head"><h2 class="display h2" id="${id}">${title}</h2><p class="section__lead">${lead}</p></div>
  <dl class="states">${pick(c, ids).map((s) => html`<div><dt>${raw(mdInline(s.title))}</dt><dd>${status(ctx, s.icon)}</dd><dd>${raw(s.html)}</dd></div>`)}</dl>
</section>`;
  const art = html`<div class="asks" aria-hidden="true">
    <ul class="asks__who">${["assistant", "agent", "fix", "local"].map((id, i) => html`<li style="--n:${i}"><span class="asks__name">${who[id]}</span><span class="asks__line"></span></li>`)}</ul>
    <div class="phone">${[1, 2, 3, 4].map((n) => html`<span class="phone__s" style="--n:${n - 1}">${img(n, true)}</span>`)}</div>
  </div>`;
  return html`<article class="story">
<div class="dots">${opening(ctx, m, m.title, "", art)}</div>
<section class="scene scene--side relay" data-relay aria-label="${m.title}">
  <div class="scene__stage" aria-hidden="true">
    <div class="relay__view"></div>
    <div class="relay__log"><p class="label">${m.history}</p><ol role="list">${[["assistant", 1], ["agent", 2], ["fix", 3], ["local", 4]].map(([id]) => html`<li><b>${who[id]}</b> ${t(`ai.step.${id}`)}</li>`)}</ol></div>
  </div>
  <ol class="steps" role="list">${steps.map((s, i) => html`<li class="step">
    <div class="step__t">
      <p class="step__top"><span>${who[s.id] ?? t("ai.you")}</span>${status(ctx, s.icon)}</p>
      <h2 class="step__h">${s.title}</h2>
      <div class="prose">${raw(s.html)}</div>
    </div>
    <figure class="step__fig relay__f"><div class="relay__ask">${ask(s)}</div><div class="phone">${img(state[i])}</div></figure>
  </li>`)}</ol>
</section>
<div class="wrap zoom__note"><p class="note-line">${m.note}</p></div>
${list(["way-assistant", "way-cli", "way-mcp", "way-all"], m.doors_ai_title, m.doors_ai_lead, "ways")}
<section class="section wrap" aria-labelledby="rules">
  <div class="section__head"><h2 class="display h2" id="rules">${m.rules_title}</h2></div>
  <div class="ways">${pick(c, ["rule-ask", "rule-undo", "rule-log"]).map((s) => html`<div class="way"><h3 class="way__h">${s.title}</h3><div class="prose prose--sm">${raw(s.html)}</div></div>`)}</div>
</section>
${list(["model-cloud", "model-own", "model-local", "model-none"], m.models_title, m.models_lead, "models")}
<section class="section wrap" aria-labelledby="setup">
  <div class="section__head"><h2 class="display h2" id="setup">${m.setup_title}</h2><p class="section__lead">${m.setup_note}</p></div>
  <pre class="ask ask--term setup" translate="no" tabindex="0"><code>claude mcp add openfini -- ofini mcp</code></pre>
</section>
${closing(ctx, "ai", m)}
</article>`;
}

// ------------------------------------------------------------------------------------------------ voice

/** The sentence a step quotes, as plain text. */
const quoted = (s) => (/<blockquote>\s*<p>([\s\S]*?)<\/p>/.exec(s.html)?.[1] ?? "")
  .split("<").map((part, i) => (i ? part.slice(part.indexOf(">") + 1) : part)).join("").replaceAll(">", "");

/** A drawn page of the café. `at` says how far each spoken change has come (0..1); voice.js moves the same parts. */
function sayDoc(ctx, m, at = {}) {
  const v = (k) => at[k] ?? 0;
  return html`<svg class="say__doc" viewBox="0 0 900 560" aria-hidden="true">
    <rect width="900" height="560" rx="14" fill="#f8ecda"/>
    <g data-p="logo" transform="translate(56 34) scale(${1 + 0.75 * v("logo")})"><g transform="scale(.1)">${MARK.map((d, i) => html`<path d="${d}" fill="${i < 3 ? "#5fcfb4" : i < 5 ? "#141a3a" : "#f2785c"}"/>`)}</g></g>
    <g data-p="head" transform="translate(60 296) scale(${1 + 0.36 * v("head")})"><text class="say__h" x="0" y="0">${m.name_line}</text></g>
    <g data-p="button"><rect x="60" y="430" width="200" height="60" rx="30" fill="#f2785c"/><rect data-p="blue" x="60" y="430" width="200" height="60" rx="30" fill="#2f6bff" opacity="${v("blue")}"/><text class="say__b" x="160" y="467" text-anchor="middle" fill="${v("blue") > 0.5 ? "#ffffff" : "#141a3a"}">${m.button}</text></g>
    <g data-p="photo" transform="translate(${-125 * v("left")} 0)"><image href="${ctx.u.asset(`stories/home/world.${ctx.lang}.webp`)}" x="530" y="150" width="330" height="340" preserveAspectRatio="xMidYMid slice"/><rect data-p="frame" x="527" y="147" width="336" height="346" fill="none" stroke="#6a53e8" stroke-width="4" stroke-dasharray="10 7" opacity="${v("ask")}"/></g>
  </svg>`;
}

export function voicePage(ctx) {
  const { t, u, lang } = ctx;
  const c = storyCopy(ctx, "voice");
  const m = c.meta;
  const steps = pick(c, ["start", "bigger", "no", "blue", "left", "delete", "stop"]);
  const after = [{}, { head: 1 }, { logo: 1 }, { logo: 1, blue: 1 }, { logo: 1, blue: 1, left: 1 }, { logo: 1, blue: 1, left: 1, ask: 1 }, { logo: 1, blue: 1, left: 1 }];
  const say = steps.map(quoted);
  const art = html`<div class="say say--open" data-say-open="${JSON.stringify(say.slice(1, 4))}" aria-hidden="true"><canvas class="say__wave"></canvas>${sayDoc(ctx, m, after[3])}</div>`;
  const rows = (ids) => html`<dl class="states states--two">${pick(c, ids).map((s) => html`<div><dt>${s.title}</dt><dd>${raw(s.html)}</dd></div>`)}</dl>`;
  return html`<article class="story">
<div class="dots">${opening(ctx, m, m.name, html`<p class="when">${status(ctx, "hands-free")}<span>${m.when}</span></p>`, art)}</div>
<section class="scene scene--side voice" data-say="${JSON.stringify(say)}" aria-label="${m.title}">
  <div class="scene__stage" aria-hidden="true"><div class="say"><canvas class="say__wave"></canvas>${sayDoc(ctx, m)}<p class="say__ask">${m.ask}</p></div></div>
  <ol class="steps" role="list">${steps.map((s, i) => html`<li class="step">
    <div class="step__t"><h2 class="step__h">${s.title}</h2><div class="prose">${raw(s.html)}</div></div>
    <figure class="step__fig say__still">${sayDoc(ctx, m, after[i])}</figure>
  </li>`)}</ol>
</section>
<div class="wrap zoom__note"><p class="note-line">${m.note}</p></div>
<section class="section wrap" aria-labelledby="well">
  <div class="section__head"><h2 class="display h2" id="well">${m.well_title}</h2><p class="section__lead">${m.well_lead}</p></div>
  <div class="sixty" aria-hidden="true">${Array.from({ length: 60 }, (_, i) => html`<i class="${i < 52 ? "is-right" : "is-on"}" style="--i:${i}"></i>`)}</div>
  <dl class="tally"><div><dt>${m.well_1}</dt><dd>52</dd></div><div><dt>${m.well_2}</dt><dd>8</dd></div><div><dt>${m.well_3}</dt><dd>0</dd></div></dl>
  <p class="note-line">${m.well_note}</p>
</section>
<section class="section wrap" aria-labelledby="where">
  <div class="section__head"><h2 class="display h2" id="where">${m.where_title}</h2><p class="section__lead">${m.where_lead}</p></div>
  ${rows(["where-text", "where-action", "where-local"])}
</section>
${states(ctx, c, m)}
${closing(ctx, "voice", m)}
</article>`;
}

// ------------------------------------------------------------------------------------------------ world

const TURN = JSON.parse(readFileSync(new URL("../data/turn.json", import.meta.url), "utf8"));
const two = (n) => String(n).padStart(2, "0");

/** A short film: plays by itself, once, when it comes into view and motion is welcome (scroll.js); always has controls. */
/** A small film. Its still lies under it as a lazy picture, because a poster would load with the page. */
const film = (ctx, src, poster, w, h, label) => html`<div class="film"><img src="${ctx.u.asset(poster)}" width="1600" height="900" alt="" loading="lazy" decoding="async"><video src="${ctx.u.asset(src)}" poster="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" width="${w}" height="${h}" muted playsinline controls preload="none" data-film aria-label="${label}"></video></div>`;

export function worldPage(ctx) {
  const { u, lang } = ctx;
  const c = storyCopy(ctx, "world");
  const m = c.meta;
  const still = { wireframe: 14, solid: 33, material: 56, rendered: 78, turn: 95 };
  const steps = pick(c, Object.keys(still));
  const src = (look, i, small) => u.asset(`stories/world/${small ? "s/" : ""}${look}-${two(i)}.webp`);
  const win = (theme) => html`<img class="shot__img shot__img--${theme}" src="${u.asset(`stories/app/world-${theme}.webp`)}" width="2160" height="1350" alt="${m.window_alt}" loading="lazy" decoding="async">`;
  return html`<article class="story">
<div class="dots">${opening(ctx, m, m.name, html`<p class="when">${status(ctx, "world")}<span>${m.when}</span></p>`, html`<div class="isle isle--open" aria-hidden="true"><img src="${src("wireframe", 0)}" srcset="${src("wireframe", 0, true)} 480w, ${src("wireframe", 0)} 960w" sizes="(min-width: 860px) 50vw, 60vw" width="960" height="540" alt="" fetchpriority="high"><canvas></canvas></div>`)}</div>
<section class="scene scene--full turn" data-turn="${JSON.stringify({ frames: TURN.frames, looks: TURN.looks, base: u.asset("stories/world/") })}" aria-label="Aurora Isle">
  <div class="scene__stage isle" aria-hidden="true"><canvas></canvas></div>
  <ol class="steps" role="list">${steps.map((s) => {
    const look = s.id === "turn" ? "rendered" : s.id;
    return html`<li class="step">
    <div class="step__t"><h2 class="step__h">${s.title}</h2><div class="prose">${raw(s.html)}</div></div>
    <figure class="step__fig"><img src="${src(look, still[s.id])}" width="960" height="540" alt="" loading="lazy" decoding="async"></figure>
  </li>`;
  })}</ol>
</section>
<div class="wrap zoom__note"><p class="note-line">${m.note}</p></div>
<section class="section wrap" aria-labelledby="window">
  <div class="section__head"><h2 class="display h2" id="window">${m.window_title}</h2><p class="section__lead">${m.window_lead}</p></div>
  <span class="shot">${win("dark")}${win("light")}</span>
</section>
<section class="section wrap" aria-labelledby="film">
  <div class="section__head"><h2 class="display h2" id="film">${m.film_title}</h2><p class="section__lead">${m.film_lead}</p></div>
  ${film(ctx, `stories/cafe/film.${lang}.mp4`, `stories/cafe/film.${lang}.webp`, 960, 540, m.film_alt)}
</section>
${states(ctx, c, m)}
${closing(ctx, "world", m)}
</article>`;
}

// ------------------------------------------------------------------------------------------------ sound

/** One arrangement of the 64 boxes as a picture (the page's script draws the same ones on a canvas). */
export function cells(name) {
  return html`<svg class="cells__still" viewBox="0 0 1000 560" aria-hidden="true">${Array.from({ length: 64 }, (_, i) => {
    const [x, y, w, h, on, alpha] = box(name, i);
    if (alpha < 0.05) return "";
    const ink = INKS[name === "pads" ? (i * 7) % 4 : name === "speech" ? 3 : i >> 4];
    return html`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(10, w / 3, h / 3)}" fill="${on ? ink : "none"}" fill-opacity="${on * 0.85}"${raw(on === 1 ? "" : ' stroke="var(--dim)" stroke-opacity=".4" stroke-width="2"')}/>`;
  })}</svg>`;
}

export function soundPage(ctx) {
  const c = storyCopy(ctx, "sound");
  const m = c.meta;
  const steps = pick(c, ["pads", "steps", "notes", "speech", "song"]);
  return html`<article class="story">
<div class="dots">${opening(ctx, m, m.name, html`<p class="when">${status(ctx, "sound")}<span>${m.when}</span></p>`, html`<div class="cells cells--open" aria-hidden="true"><canvas></canvas>${cells("steps")}</div>`)}</div>
<section class="scene scene--side beat" data-cells aria-label="${m.title}">
  <div class="scene__stage cells"><canvas aria-hidden="true"></canvas>
    <p class="cells__bar"><button class="btn cells__play" type="button" data-play="${m.play}" data-stop="${m.stop}"><span>${m.play}</span></button> <span>${m.play_hint}</span></p></div>
  <ol class="steps" role="list">${steps.map((s) => html`<li class="step">
    <div class="step__t"><h2 class="step__h">${s.title}</h2><div class="prose">${raw(s.html)}</div></div>
    <figure class="step__fig">${cells(s.id)}</figure>
  </li>`)}</ol>
</section>
<div class="wrap zoom__note"><p class="note-line">${m.note}</p></div>
<section class="section wrap" aria-labelledby="starts">
  <div class="section__head"><h2 class="display h2" id="starts">${m.starts_title}</h2><p class="section__lead">${m.starts_lead}</p></div>
  <div class="ways ways--four">${pick(c, ["start-song", "start-beat", "start-speech", "start-effect"]).map((s) => html`<div class="way"><h3 class="way__h">${s.title}</h3><div class="prose prose--sm">${raw(s.html)}</div></div>`)}</div>
</section>
${states(ctx, c, m)}
${closing(ctx, "sound", m)}
</article>`;
}

// ------------------------------------------------------------------------------------------------ extensions

const PANELS = ["palette-pro", "batch-export", "data-filler", "a11y-checker"];
/** Drawings for the tools that are not released: what each one makes. */
const NEXT = {
  "next-qr": () => Array.from({ length: 27 }, (_, i) => html`<rect x="${14 + i * 6.4}" y="20" width="${[2, 4.6, 3.2][(i * 7 + (i >> 2)) % 3]}" height="${i % 13 === 0 ? 104 : 92}"/>`),
  "next-box": () => html`<path class="ln" d="M70 14H130V48H70ZM70 48H130V92H70ZM70 92H130V126H70ZM30 48H70V92H30ZM130 48H170V92H130Z"/><path class="ln ln--dash" d="M70 48H130M70 92H130M70 48V92M130 48V92"/>`,
  "next-gear": () => {
    const pts = [];
    for (let i = 0; i < 14; i++) for (const [a, r] of [[-0.3, 44], [-0.17, 58], [0.17, 58], [0.3, 44]]) { const t = ((i + a) / 14) * 2 * Math.PI; pts.push(`${(100 + r * Math.cos(t)).toFixed(1)} ${(70 + r * Math.sin(t)).toFixed(1)}`); }
    return html`<path class="ln" d="M${pts.join("L")}Z"/><circle class="ln" cx="100" cy="70" r="14"/>`;
  },
  "next-pattern": () => Array.from({ length: 28 }, (_, i) => html`<path class="ln" d="M${16 + (i % 7) * 24} ${38 + Math.floor(i / 7) * 28}a12 12 0 0 1 24 0"/>`),
  "next-cards": () => html`${Array.from({ length: 6 }, (_, i) => html`<rect class="ln" x="${40 + (i % 2) * 62}" y="${20 + (i >> 1) * 36}" width="58" height="32"/>`)}<path class="ln" d="M40 8V15M98 8V15M102 8V15M160 8V15M28 20H35M28 52H35M28 56H35M28 88H35M28 92H35M28 124H35"/>`,
  "next-calendar": () => Array.from({ length: 35 }, (_, i) => html`<rect class="${i === 18 ? "" : "ln"}" x="${32 + (i % 7) * 20}" y="${22 + Math.floor(i / 7) * 20}" width="16" height="16"/>`),
};

export function extensionsPage(ctx) {
  const { u } = ctx;
  const c = storyCopy(ctx, "extensions");
  const m = c.meta;
  const pic = (name, cls, w, h, lazy = true) => ["dark", "light"].map((theme) => html`<img class="shot__img shot__img--${theme} ${cls}" src="${u.asset(`stories/ext/${name}-${theme}.webp`)}" width="${w}" height="${h}" alt="" decoding="async"${raw(` loading="lazy"${lazy === "low" ? ' fetchpriority="low"' : ""}`)}>`);
  // phones take the small copy, for the first screen and for the scene; without a hint both would wait for the layout
  const win = (cls, first) => ["dark", "light"].map((theme) => html`<img class="shot__img shot__img--${theme} ${cls}" src="${u.asset(`stories/ext/before-${theme}.webp`)}" srcset="${u.asset(`stories/ext/before-${theme}-small.webp`)} 1080w, ${u.asset(`stories/ext/before-${theme}.webp`)} 2160w" sizes="(max-width: 859px) 100vw, 1500px" width="2160" height="1350" alt="" decoding="async"${raw(first ? "" : ' loading="lazy"')}>`);
  const manifest = `{
  "id": "me.hello",
  "name": "Hello",
  "version": "1.0.0",
  "engines": { "openfini": ">=1.0.0" },
  "main": "main.js",
  "permissions": ["document.write", "ui"],
  "contributes": {
    "commands": [{ "id": "hello", "title": "Say hello" }]
  }
}`;
  return html`<article class="story">
<div class="dots">${opening(ctx, m, m.name, "", html`<div class="plug" aria-hidden="true">${win("plug__win", true)}<div class="plug__dock">${pic("palette-pro", "plug__p", 606, 764, "low")}</div></div>`)}</div>
<section class="scene scene--side dock" data-dock aria-label="${m.title}">
  <div class="scene__stage" aria-hidden="true"><div class="dock__win">${win("", false)}<div class="dock__slot">${PANELS.map((p) => html`<div class="dock__p">${pic(p, "", 606, 764)}</div>`)}</div></div></div>
  <ol class="steps" role="list">${pick(c, PANELS).map((s) => html`<li class="step">
    <div class="step__t"><p class="step__top">${status(ctx, s.icon)}</p><h2 class="step__h">${s.title}</h2><div class="prose">${raw(s.html)}</div></div>
    <figure class="step__fig dock__still">${pic(s.id, "", 606, 764)}</figure>
  </li>`)}</ol>
</section>
<div class="wrap zoom__note"><p class="note-line">${m.note}</p></div>
<section class="section wrap split" aria-labelledby="rights">
  <div class="section__head"><h2 class="display h2" id="rights">${m.rights_title}</h2><p class="section__lead">${m.rights_lead}</p></div>
  <div class="rights"><p class="label">${m.rights_from}</p><dl>${pick(c, ["right-read", "right-write", "right-files", "right-ui"]).map((s, i) => html`<div style="--i:${i}"><dt>${s.title}</dt><dd>${raw(s.html)}</dd><span class="rights__sw" aria-hidden="true"></span></div>`)}</dl></div>
</section>
<section class="section wrap" aria-labelledby="next">
  <div class="section__head"><h2 class="display h2" id="next">${m.next_title}</h2><p class="section__lead">${m.next_lead}</p><p>${status(ctx, "more-extensions")}</p></div>
  <ul class="tools" role="list">${Object.entries(NEXT).map(([id, draw]) => { const [s] = pick(c, [id]); return html`<li class="tool"><svg viewBox="0 0 200 140" aria-hidden="true">${draw()}</svg><h3 class="way__h">${s.title}</h3><div class="prose prose--sm">${raw(s.html)}</div></li>`; })}</ul>
  <p class="note-line">${m.next_note}</p>
</section>
<section class="section wrap split" aria-labelledby="own">
  <div class="section__head"><h2 class="display h2" id="own">${m.own_title}</h2><p class="section__lead">${m.own_lead}</p></div>
  <figure class="own"><figcaption class="label">${m.own_file}</figcaption><pre class="ask ask--term" translate="no" tabindex="0"><code>${manifest}</code></pre></figure>
</section>
${states(ctx, c, m)}
${closing(ctx, "extensions", m)}
</article>`;
}

/** Page bodies by story id; build.mjs adds one page per entry. */
export const STORY_PAGES = { vision: visionPage, ai: aiPage, voice: voicePage, world: worldPage, sound: soundPage, extensions: extensionsPage };
