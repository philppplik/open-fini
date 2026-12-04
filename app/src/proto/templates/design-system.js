// Starter template "Design system starter" (proto/templates/index.js): Kestrel, a fictional design system. The
// "Documentation" page documents the tokens (color in light and dark mode, typography, spacing and radius, elevation)
// and the components (buttons, form controls, cards and content) with live instances of every variant; the
// "Components" page holds the main components. Template components: Doc header and Guideline (kind=do|dont).
// Flow: "Documentation", from the cover's table of contents to each page and back.
import { V, text, para, row, col, grid, inst, button, badge, avatar, divider, icon, placer, screen, below } from "./kit.js";
import { palette } from "./system.js";

export const SYSTEM = { brand: "#7c3aed", neutral: "zinc", font: "Inter", radius: 8 };

const W = 1440;
const PAL = palette(SYSTEM.brand, SYSTEM.neutral);
const TYPE = [
  ["Display", "56 / 108%, Bold", "Ship the system, not the screens"],
  ["Heading/H1", "40 / 115%, Bold", "Every component starts as a token"],
  ["Heading/H2", "30 / 120%, Semibold", "Consistent spacing makes layouts calm"],
  ["Heading/H3", "22 / 130%, Semibold", "Variants cover states, not one-offs"],
  ["Heading/H4", "18 / 140%, Semibold", "Labels name the action they perform"],
  ["Body/Large", "18 / 160%, Regular", "Introductions and lead paragraphs use the large body size."],
  ["Body/Regular", "16 / 155%, Regular", "Most interface copy uses the regular body size for comfortable reading."],
  ["Body/Small", "14 / 150%, Regular", "Secondary text, table cells and help text use the small size."],
  ["Label/Regular", "14 / 140%, Semibold", "Button and field labels"],
  ["Label/Small", "12 / 140%, Semibold", "Badges and compact controls"],
  ["Caption", "12 / 140%, Medium", "Timestamps, footnotes and chart axes"],
  ["Overline", "12 / 140%, Bold, uppercase", "Section labels"],
];
const COLOR_GROUPS = [
  ["Surfaces", ["color/bg", "color/surface", "color/surface-raised", "color/surface-muted", "color/border", "color/border-strong"]],
  ["Text", ["color/text", "color/text-muted", "color/text-subtle", "color/on-brand", "color/brand-text", "color/focus"]],
  ["Brand", ["color/brand", "color/brand-hover", "color/brand-subtle", "color/overlay"]],
  ["Feedback", ["color/success", "color/success-subtle", "color/warning", "color/warning-subtle", "color/danger", "color/danger-subtle"]],
];
const SPACE = [["space/1", 4], ["space/2", 8], ["space/3", 12], ["space/4", 16], ["space/6", 24], ["space/8", 32], ["space/12", 48], ["space/16", 64], ["space/24", 96]];

function components(b, page) {
  const y = below(b.model, page);
  b.component({
    name: "Doc header", w: 1200, h: "hug", x: 0, y, layout: { type: "flex", dir: "column", gap: V("space/3") }, tag: "header",
    children: [
      text("Foundations", "Overline", "color/brand-text", { ref: "section" }),
      text("Color", "Display", "color/text", { ref: "title" }),
      para("Semantic color tokens with a light and a dark mode. Use the token that names the job, never a raw hex value.", "Body/Large", "color/text-muted", { ref: "description", maxW: 760 }),
    ],
  }, { page, props: { section: { type: "text", default: "Foundations" }, title: { type: "text", default: "Color" }, description: { type: "text", default: "Semantic color tokens with a light and a dark mode. Use the token that names the job, never a raw hex value." } }, binds: ["section", "title", "description"].map((p) => ({ prop: p, ref: p })) });

  b.variants("Guideline", ["do", "dont"].map((kind) => ({
    variant: { kind },
    spec: {
      w: 560, h: "hug", radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V(kind === "do" ? "color/success" : "color/danger"), w: 1, align: "inside", sides: [0, 0, 0, 4] },
      layout: { type: "flex", dir: "column", gap: V("space/2"), pad: V("space/5") },
      children: [
        row([icon(kind === "do" ? "check" : "close", { size: 18, color: V(kind === "do" ? "color/success" : "color/danger") }), text(kind === "do" ? "Do" : "Don't", "Label/Regular", kind === "do" ? "color/success" : "color/danger")], { gap: 2 }),
        para(kind === "do" ? "Use one primary button per view for the main action." : "Don't place two primary buttons side by side.", "Body/Small", "color/text", { ref: "text" }),
      ],
    },
  })), { page, x: 0, y: y + 260, props: { text: { type: "text", default: "Use one primary button per view for the main action." } }, binds: [{ prop: "text", ref: "text" }] });
}

const docHeader = (section, title, description) => inst("Doc header", { w: "fill", props: { section, title, description } });
const contentsLink = () => row([icon("arrowLeft", { size: 18, color: V("color/brand-text") }), text("Contents", "Label/Regular", "color/brand-text")], { name: "Contents link", ref: "contents", gap: 2, tag: "a" });
const docSection = (title, body, children, o = {}) => col([col([text(title, "Heading/H3", "color/text"), ...(body ? [para(body, "Body/Regular", "color/text-muted", { maxW: 760 })] : [])], { name: "Section header", w: "fill", gap: 2 }), ...children], { name: `${title} section`, tag: "section", w: "fill", gap: 6, ...o });
const doc = (place, name, children) => screen(place, name, W, "hug", [contentsLink(), ...children], { layout: { type: "flex", dir: "column", gap: V("space/16"), pad: [V("space/16"), V("space/24"), V("space/24"), V("space/24")] } });
const guidelines = (good, bad) => grid(2, [inst("Guideline", { variant: { kind: "do" }, props: { text: good } }), inst("Guideline", { variant: { kind: "dont" }, props: { text: bad } })], { name: "Guidelines", w: "fill", gap: 6 });

// --------------------------------------------------------------------------------------------------- pages

const PAGES = [
  ["color", "Color", "Semantic tokens for surfaces, text, brand and feedback, in light mode."],
  ["dark", "Color (dark mode)", "The same tokens with the Dark mode of the Color collection."],
  ["type", "Typography", "Twelve text styles from Display to Overline."],
  ["space", "Spacing and radius", "A 4 px scale for gaps and padding, and five corner radii."],
  ["elevation", "Elevation", "Three shadow levels for raised surfaces."],
  ["buttons", "Buttons", "Four variants in two sizes, with hover states."],
  ["forms", "Form controls", "Inputs, checkboxes, switches and tabs."],
  ["content", "Cards and content", "Cards, badges, avatars, list items and stats."],
];

const cover = (place) =>
  screen(place, "Cover", W, "hug", [
    row([
      { type: "frame", name: "Logo mark", w: 48, h: 48, radius: V("radius/lg"), fill: V("color/brand"), layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [icon("grid", { size: 26, color: V("color/on-brand") })] },
      text("Kestrel", "Heading/H3", "color/text"),
      badge("Version 1.0", "brand"),
    ], { name: "Brand", gap: 4 }),
    col([
      text("A design system for calm, fast interfaces", "Display", "color/text", { w: "fill", maxW: 960 }),
      para("Kestrel gives product teams one set of tokens and components for web and mobile. Everything on these pages is live: change a variable or a main component and every example updates.", "Body/Large", "color/text-muted", { maxW: 760 }),
    ], { name: "Intro", w: "fill", gap: 5 }),
    col([
      text("Contents", "Overline", "color/text-muted"),
      grid(2, PAGES.map(([id, title, sub], i) => row([
        text(String(i + 1).padStart(2, "0"), "Heading/H4", "color/brand-text"),
        col([text(title, "Heading/H4", "color/text"), text(sub, "Body/Small", "color/text-muted", { w: "fill" })], { w: "fill", gap: 1 }),
        icon("chevronRight", { size: 20, color: V("color/text-muted") }),
      ], { name: `Contents ${title}`, ref: `toc-${id}`, tag: "a", gap: 4, pad: 5, radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" } })), { name: "Contents list", w: "fill", gap: 4 }),
    ], { name: "Contents", w: "fill", gap: 4 }),
    row([text("Maintained by the Kestrel design team. Last updated March 2027.", "Body/Small", "color/text-muted")], { name: "Footer", w: "fill", pad: [6, 0, 0, 0], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [1, 0, 0, 0] } }),
  ], { layout: { type: "flex", dir: "column", gap: V("space/16"), pad: [V("space/20"), V("space/24"), V("space/20"), V("space/24")] }, fill: V("color/surface") });

const swatch = (name, mode) =>
  col([
    { type: "frame", name: "Swatch", w: "fill", h: 88, radius: V("radius/md"), fill: V(name), stroke: { color: V("color/border"), w: 1, align: "inside" } },
    text(name, "Label/Small", "color/text"),
    text(PAL[mode][name].toUpperCase(), "Caption", "color/text-muted"),
  ], { name, gap: 2 });

const colorPage = (place, name, mode) =>
  doc(place, name, [
    docHeader("Foundations", mode === "dark" ? "Color in dark mode" : "Color", mode === "dark" ? "The same semantic tokens, resolved with the Dark mode of the Color collection. Layers bound to tokens switch automatically." : "Semantic color tokens with a light and a dark mode. Use the token that names the job, never a raw hex value."),
    ...COLOR_GROUPS.map(([group, names]) => docSection(group, null, [grid(6, names.map((n) => swatch(n, mode)), { name: "Swatches", w: "fill", gap: 6, rowGap: 6 })])),
    guidelines("Use color/text-muted for secondary text on any surface.", "Don't use color/text-subtle for text people need to read."),
  ]);

const typePage = (place) =>
  doc(place, "Typography", [
    docHeader("Foundations", "Typography", "Text styles set font, size, weight, line height and tracking together. Apply a style instead of setting these one by one."),
    col(TYPE.map(([style, spec, sample]) => row([
      col([text(style, "Label/Regular", "color/text"), text(spec, "Caption", "color/text-muted")], { name: "Spec", w: 240, gap: 1 }),
      text(sample, style, "color/text", { w: "fill" }),
    ], { name: style, w: "fill", gap: 8, pad: [6, 0], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } })), { name: "Type scale", w: "fill" }),
  ]);

const spacePage = (place) =>
  doc(place, "Spacing and radius", [
    docHeader("Foundations", "Spacing and radius", "Gaps and padding come from a 4 px scale. Auto layout frames bind to these variables, so a density change is one edit."),
    docSection("Spacing scale", null, [
      col(SPACE.map(([name, px]) => row([text(name, "Label/Regular", "color/text", { w: 120 }), text(`${px} px`, "Body/Small", "color/text-muted", { w: 80 }), { type: "rect", name: "Bar", w: V(name), h: 16, radius: 2, fill: V("color/brand") }], { name, w: "fill", gap: 6, pad: [2, 0] })), { name: "Scale", w: "fill", gap: 2 }),
    ]),
    docSection("Corner radius", null, [
      row(["radius/sm", "radius/md", "radius/lg", "radius/xl", "radius/full"].map((r) => col([{ type: "frame", name: "Sample", w: 96, h: 96, radius: V(r), fill: V("color/brand-subtle"), stroke: { color: V("color/brand"), w: 1.5, align: "inside" } }, text(r, "Label/Small", "color/text")], { name: r, gap: 3, align: "center" })), { name: "Radii", gap: 12, align: "start" }),
    ]),
    guidelines("Bind gaps and padding to space tokens.", "Don't type 13 px or 18 px; pick the nearest step."),
  ]);

const elevationPage = (place) =>
  doc(place, "Elevation", [
    docHeader("Foundations", "Elevation", "Shadows show that a surface sits above the page. Use the lowest level that separates the layers."),
    grid(4, [["None", null, "Flat content on the page"], ["Elevation/1", "Elevation/1", "Cards and list groups"], ["Elevation/2", "Elevation/2", "Dropdowns and popovers"], ["Elevation/3", "Elevation/3", "Dialogs and sheets"]].map(([label, st, use]) =>
      col([text(label, "Heading/H4", "color/text"), para(use, "Body/Small")], { name: label, gap: 2, h: 180, justify: "end", pad: 6, radius: V("radius/lg"), fill: V("color/surface-raised"), ...(st ? { style: { effect: st } } : { stroke: { color: V("color/border"), w: 1, align: "inside" } }) })), { name: "Levels", w: "fill", gap: 10, pad: [8, 8], radius: V("radius/xl"), fill: V("color/surface") }),
  ]);

const buttonsPage = (place) =>
  doc(place, "Buttons", [
    docHeader("Components", "Buttons", "Buttons start actions. The variant says how important the action is; the size follows the density of the surrounding layout."),
    docSection("Variants and sizes", "Hover states are variants too, so prototypes switch to them on hover.", [
      col([
        grid(5, ["Variant", "Medium", "Medium, hover", "Small", "Small, hover"].map((h) => text(h, "Label/Small", "color/text-muted")), { name: "Header", w: "fill", gap: 6, pad: [3, 0], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } }),
        ...["primary", "secondary", "ghost", "danger"].map((v) => grid(5, [
          text(v[0].toUpperCase() + v.slice(1), "Label/Regular", "color/text"),
          ...[["md", "default"], ["md", "hover"], ["sm", "default"], ["sm", "hover"]].map(([size, state]) => row([inst("Button", { variant: { variant: v, size, state }, props: { label: v === "danger" ? "Delete project" : "Save changes" } })], { name: "Cell" })),
        ], { name: v, w: "fill", gap: 6, pad: [4, 0], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } })),
      ], { name: "Button matrix", w: "fill" }),
    ]),
    docSection("In context", null, [row([button("Cancel", "secondary"), button("Publish changes")], { name: "Dialog actions", gap: 3, pad: 6, radius: V("radius/lg"), fill: V("color/surface") })]),
    guidelines("Use one primary button per view for the main action.", "Don't place two primary buttons side by side."),
  ]);

const formsPage = (place) =>
  doc(place, "Form controls", [
    docHeader("Components", "Form controls", "Fields show their label above, help text below and an error message in place of the help text."),
    docSection("Input states", null, [
      grid(4, [
        ["default", "Full name", "Avery Collins", "As it appears on your ID."],
        ["focus", "Email address", "avery@studio.test", "We never share your email."],
        ["error", "Password", "kestrel", "Use at least 12 characters."],
        ["disabled", "Workspace ID", "ks-20417", "Contact an admin to change it."],
      ].map(([state, label, value, help]) => col([text(state, "Overline", "color/text-muted"), inst("Input", { variant: { state }, w: "fill", props: { label, value, help } })], { name: state, gap: 3 })), { name: "States", w: "fill", gap: 8 }),
    ]),
    grid(3, [
      docSection("Checkbox", null, [col([inst("Checkbox", { variant: { checked: "true" }, props: { label: "Email me about product updates" } }), inst("Checkbox", { variant: { checked: "false" }, props: { label: "Share usage data" } })], { gap: 3 })]),
      docSection("Switch", null, [row([inst("Switch", { variant: { on: "true" } }), text("On", "Body/Small", "color/text-muted"), inst("Switch", { variant: { on: "false" } }), text("Off", "Body/Small", "color/text-muted")], { gap: 3 })]),
      docSection("Tabs", null, [row([inst("Tab", { variant: { state: "active" }, props: { label: "Details" } }), inst("Tab", { variant: { state: "inactive" }, props: { label: "Activity" } }), inst("Tab", { variant: { state: "inactive" }, props: { label: "Files" } })], { gap: 1, pad: 1, radius: V("radius/lg"), fill: V("color/surface-muted") })]),
    ], { name: "Controls", w: "fill", gap: 10 }),
    guidelines("Write help text that prevents the error.", "Don't use placeholder text as the only label."),
  ]);

const contentPage = (place) =>
  doc(place, "Cards and content", [
    docHeader("Components", "Cards and content", "Building blocks for content: cards group related information, badges show status, avatars stand for people."),
    docSection("Cards", null, [grid(3, [
      inst("Card", { props: { title: "Quarterly planning", body: "Draft goals for the next quarter and share them with your team before Friday." } }),
      inst("Card", { props: { title: "Design review", body: "Walk through the new checkout flow with engineering and support." } }),
      inst("Card", { props: { title: "Research digest", body: "Five interviews this week. Most people asked for saved filters." } }),
    ], { name: "Card grid", w: "fill", gap: 6 })]),
    grid(2, [
      docSection("Badges", null, [row([["neutral", "Draft"], ["brand", "New"], ["success", "Published"], ["warning", "Needs review"], ["danger", "Overdue"]].map(([tone, l]) => badge(l, tone)), { gap: 3 })]),
      docSection("Avatars", null, [row([avatar("AC", "sm"), avatar("JR"), avatar("MN", "lg")], { gap: 4 })]),
      docSection("List items", null, [col([inst("List item", { w: "fill", props: { title: "Brand guidelines", meta: "Updated 2 days ago" } }), inst("List item", { w: "fill", props: { title: "Icon library", meta: "148 icons" } }), inst("List item", { w: "fill", props: { title: "Motion principles", meta: "Draft" } })], { w: "fill", radius: V("radius/lg"), clip: true, stroke: { color: V("color/border"), w: 1, align: "inside" } })]),
      docSection("Stats", null, [row([inst("Stat", { w: "fill", props: { label: "Components", value: "42", delta: "+6 this release" } }), inst("Stat", { w: "fill", props: { label: "Adoption", value: "87%", delta: "+12 pts this quarter" } })], { w: "fill", gap: 4 })]),
    ], { name: "Content", w: "fill", gap: 10, rowGap: 12 }),
  ]);

export function build(b, { system }) {
  const page = b.renamePage(b.firstPage, "Documentation", { bg: "#e4e4e7" });
  components(b, system.page);
  const place = placer();
  const C = b.create([cover(place)], { page });
  const builders = { color: (p) => colorPage(p, "Color", "light"), dark: (p) => colorPage(p, "Color (dark mode)", "dark"), type: typePage, space: spacePage, elevation: elevationPage, buttons: buttonsPage, forms: formsPage, content: contentPage };
  const docs = {};
  for (const [id] of PAGES) docs[id] = b.create([builders[id](place)], { page });
  const { id: coll, modes } = system.colorCollection;
  b.mode(docs.dark.root, coll, modes.Dark);
  const tr = { type: "dissolve", dur: 200, ease: "ease-out" };
  for (const [id] of PAGES) {
    b.connect(C.refs[`toc-${id}`], docs[id].root, { type: "push", dir: "left", dur: 300, ease: "ease-out" });
    b.connect(docs[id].refs.contents, C.root, tr);
  }
  b.flow(C.root, "Documentation");
}
