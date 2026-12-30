// The form of a catalog entry (docs/templates.md): one description for every template of every studio, so that the
// welcome window, `ofini templates`, the assistant and MCP show the same list. Pure data and checks: no DOM, no app.
//
//   PURPOSES                 [{ id, label }]  what a template is for, in display order
//   KIND_LABELS              { kind: label }  what a template makes ("Document", "Video" …)
//   entryProblems(entry)  →  string[]         what is missing or wrong; [] for a good entry
//
// An entry:
//   id        "<kind>-<template>", unique ("document-letter"); also the name of its picture
//   studio    "vector" | "pixel" | "layout" | "code" | "office" | "scene" | "proto" | "world" | "sound" | "vibe"
//   kind      what comes out of it, a key of KIND_LABELS
//   template  the id inside its studio
//   name, about     English source text, translated when shown; `names`, `abouts` { de: "…" } win where a studio keeps its own
//   for       purposes, at least one, the best first
//   words     words people search with, English and German, lower case, without those of name and about
//   online    true when it loads a library from the web
//   labs      preference that must be on ("labsWorld")
//   size      [width, height, unit, dpi] of a design template
import { N_ } from "../i18n/index.js";

export const PURPOSES = Object.freeze([
  { id: "letters", label: N_("Letters and texts") },
  { id: "money", label: N_("Money") },
  { id: "talks", label: N_("Talks") },
  { id: "plan", label: N_("Planning") },
  { id: "job", label: N_("Portfolio and job") },
  { id: "promote", label: N_("Promotion") },
  { id: "brand", label: N_("Logos and drawings") },
  { id: "print", label: N_("Magazines and cards") },
  { id: "photos", label: N_("Photos and collages") },
  { id: "teach", label: N_("Teaching") },
  { id: "websites", label: N_("Websites") },
  { id: "apps", label: N_("Apps and games") },
  { id: "video", label: N_("Videos") },
  { id: "music", label: N_("Music") },
  { id: "threed", label: N_("3D") },
]);

export const KIND_LABELS = Object.freeze({
  drawing: N_("Drawing"),
  photo: N_("Photo"),
  page: N_("Page"),
  document: N_("Document"),
  sheet: N_("Spreadsheet"),
  slides: N_("Slides"),
  board: N_("Whiteboard"),
  code: N_("Website"),
  proto: N_("App design"),
  scene: N_("Video"),
  sound: N_("Sound"),
  world: N_("3D scene"),
  vibe: N_("Made by Vibe"),
});

const PURPOSE_IDS = new Set(PURPOSES.map((p) => p.id));
const text = (v, max) => typeof v === "string" && v.trim() === v && v.length > 0 && v.length <= max;

export function entryProblems(e) {
  const out = [];
  const need = (ok, what) => ok || out.push(`${e?.id || "?"}: ${what}`);
  need(/^[a-z]+-[a-z0-9]+(-[a-z0-9]+)*$/.test(e?.id || ""), "id must look like kind-template");
  need(!!e?.studio, "studio is missing");
  need(Object.hasOwn(KIND_LABELS, e?.kind || ""), `kind “${e?.kind}” is not known`);
  need(text(e?.name, 60), "name is missing or longer than 60 characters");
  need(text(e?.about, 160), "about is missing or longer than 160 characters");
  need(Array.isArray(e?.for) && e.for.length > 0, "no purpose: give it `for`");
  for (const p of e?.for || []) need(PURPOSE_IDS.has(p), `purpose “${p}” is not known`);
  need(text(e?.words, 300) && e.words === e.words.toLowerCase(), "words for the search are missing (English and German, lower case)");
  if (e?.size) need(e.size.length === 4 && e.size[0] > 0 && e.size[1] > 0 && ["px", "mm", "cm", "in", "pt"].includes(e.size[2]) && e.size[3] > 0, "size must be [width, height, unit, dpi]");
  return out;
}
