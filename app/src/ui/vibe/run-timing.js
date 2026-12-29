// Where the time of a request went, and a way out when a service makes us wait (docs/vibe-studio.md ▸ "Where the time goes").
//   duration(ms) → "41 s" | "2 min 5 s"
//   timingText(status) → { head, parts: [{ ms, text }] } | null          status: session.runStatus. Pure
//   timingLine(status, usage) → HTMLElement | null                       one line under a finished answer; opens the details
//   otherModels(app, vs, session, anchor)                                the menu "Another model" during a wait and after it
import { h } from "../../core/util.js";
import { t, formatNumber } from "../../i18n/index.js";
import { showContextMenu } from "../menus.js";
import { vibeStore } from "../../vibe/store.js";
import { isFree, sameModel, speedOf } from "../../vibe/service-limits.js";

const SHOW = 1000; // ms: shorter parts only make the list longer
export const duration = (ms) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? t("{n} s", { n: s }) : s % 60 ? t("{m} min {s} s", { m: Math.floor(s / 60), s: s % 60 }) : t("{m} min", { m: s / 60 });
};

export function timingText(status) {
  const x = status?.spent;
  const steps = status?.progress.steps;
  if (!x || !steps || x.total < SHOW) return null;
  const parts = [
    { ms: x.wait, text: x.limited ? t("waiting, because the AI service limits the requests") : t("waiting for the AI service to be available") },
    { ms: x.first, text: t("until the model began to answer") },
    { ms: x.rest, text: t("while the model wrote") },
    { ms: x.own, text: t("for the work in OpenFini") },
  ].filter((p) => p.ms >= SHOW).sort((a, b) => b.ms - a.ms);
  return { head: `${t("{n, plural, one {# step} other {# steps}}", { n: steps })}, ${duration(x.total)}`, parts };
}

export function timingLine(status, usage) {
  const x = timingText(status);
  const tokens = usage?.input || usage?.output ? t("{input} tokens in · {output} out", { input: formatNumber(usage.input || 0), output: formatNumber(usage.output || 0) }) : "";
  if (!x) return tokens ? h("div.of-vusage", tokens) : null;
  const say = (p) => t("{time} {what}", { time: duration(p.ms), what: p.text });
  const head = x.parts.length ? t("{head}: {part}", { head: x.head, part: say(x.parts[0]) }) : x.head;
  const more = [...x.parts.slice(1).map(say), tokens].filter(Boolean);
  if (!more.length) return h("div.of-vusage", head);
  return h("div.of-vusage", h("details", h("summary", head), h("ul", more.map((m) => h("li", m)))));
}

/**
 * Others that could go on, at most four: the same model at another service, and free models of this one, first those that
 * answered on this device. A limit per minute or day counts for all free models of a service, so then only others help.
 */
async function choices(session) {
  const s = session.settings();
  const { limit } = session.runStatus;
  const now = { providerId: s.activeProvider ?? null, model: s.model };
  const out = [];
  const lists = await Promise.all(vibeStore.providers.map(async (p) => {
    try {
      const prov = await session.providerFor(p.id);
      return { p, models: await Promise.race([prov.listModels(), new Promise((r) => setTimeout(r, 4000, []))]) };
    } catch {
      return { p, models: [] };
    }
  }));
  for (const { p, models } of lists) {
    for (const m of models || []) {
      if (m.embedding || m.tools === false || (p.id === now.providerId && m.id === now.model)) continue;
      const free = isFree(m.id) || (m.pricing && !m.pricing.promptPerM && !m.pricing.completionPerM);
      const speed = speedOf(p.id, m.id);
      const fits = speed ? !speed.limited : m.tools === true && !(m.contextWindow < 32000);
      const same = p.id !== now.providerId && sameModel(m.id, now.model);
      if (same || (p.id === now.providerId && free && fits && limit !== "minute" && limit !== "day")) out.push({ providerId: p.id, provider: p.label, model: m.id, name: m.name || m.id, free, speed, same });
    }
  }
  return out.sort((a, b) => !!b.free - !!a.free || (a.speed?.seconds ?? 1e6) - (b.speed?.seconds ?? 1e6)).slice(0, 4);
}

export async function otherModels(app, vs, session, anchor) {
  anchor.disabled = true;
  const list = await choices(session).catch(() => []);
  anchor.disabled = false;
  const go = (c) => session.switchModel(c).catch((err) => app.toast?.(err.message, "error"));
  if (!list.length || !anchor.isConnected) return pick(vs, session, anchor);
  const r = anchor.getBoundingClientRect();
  showContextMenu(app, r.left, r.bottom, [
    ...list.map((c) => {
      const facts = [c.free ? t("free") : t("may cost money"), c.speed ? t("lately {n} s per answer", { n: c.speed.seconds }) : t("not used here yet")].join(", ");
      return { label: `${c.same ? t("{model} at {service}", { model: c.name, service: c.provider }) : c.name} (${facts})`, run: () => go(c) };
    }),
    "-",
    { label: t("Choose another model…"), run: () => pick(vs, session, anchor) },
  ], { label: t("Another model") });
}

/** The full list. The picker stores its choice for new chats; this chat may have a model of its own, so it is told as well. */
function pick(vs, session, anchor) {
  const at = anchor.isConnected && anchor.getClientRects().length ? anchor : document.querySelector(".of-composer");
  if (at) vs.openModelPicker(at, { onPick: () => {
    const s = vibeStore.settings;
    session.switchModel({ providerId: s.activeProvider, model: s.model }).catch(() => {});
  } });
}
