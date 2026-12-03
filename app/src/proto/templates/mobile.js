// Starter template "Mobile app" (proto/templates/index.js): Leafline, a fictional plant care app for iPhone-sized
// screens (390 × 844). Onboarding (welcome, plant picker, account), the main app (home, plant detail, settings) and a
// dark version of the main app (the Color collection's Dark mode set on the frames). Components: Task row
// (done=false|true) and Plant card. Flows: "Onboarding", "Main app" and "Main app (dark)", with push and slide
// transitions; back buttons go back.
import { V, text, para, row, col, grid, image, inst, button, badge, avatar, divider, iconTile, icon, placer, below } from "./kit.js";

export const SYSTEM = { brand: "#15803d", neutral: "stone", font: "Inter", radius: 12 };

const PW = 390;
const PH = 844;
const GREENS = [["#bbf7d0", "#15803d"], ["#d9f99d", "#4d7c0f"], ["#a7f3d0", "#047857"], ["#fef3c7", "#b45309"], ["#e7e5e4", "#57534e"], ["#ccfbf1", "#0f766e"]];
const PLANTS = [
  ["Monstera", "Living room", "Water today", "warning", 0],
  ["Snake plant", "Bedroom", "Healthy", "success", 1],
  ["Calathea", "Bathroom", "Mist today", "warning", 2],
  ["Pothos", "Kitchen shelf", "Healthy", "success", 3],
  ["Fiddle-leaf fig", "Studio", "Needs light", "danger", 4],
  ["Rubber plant", "Hallway", "Healthy", "success", 5],
];

const statusBar = () =>
  row([
    text("9:41", "Label/Regular", "color/text"),
    row([
      row([4, 7, 10, 13].map((h) => ({ type: "rect", name: "Signal bar", w: 3, h, radius: 1, fill: V("color/text") })), { name: "Signal", gap: { px: 2 }, align: "end" }),
      { type: "frame", name: "Battery", w: 25, h: 12, radius: 3, stroke: { color: V("color/text"), w: 1, align: "inside" }, layout: { type: "flex", dir: "row", pad: 2 }, children: [{ type: "rect", name: "Level", w: 16, h: "fill", radius: 1, fill: V("color/text") }] },
    ], { name: "Indicators", gap: 2 }),
  ], { name: "Status bar", w: "fill", h: 47, justify: "between", pad: [0, 8] });

const iconButton = (name, ref, label) => ({ type: "frame", name: "Icon button", ref, w: 40, h: 40, radius: V("radius/full"), fill: V("color/surface-muted"), tag: "button", a11y: { label }, layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [icon(name, { size: 20 })] });

const topBar = (title, { back = true, trailing = null } = {}) =>
  row([
    back ? iconButton("arrowLeft", "back", "Back") : { type: "frame", name: "Spacer", w: 40, h: 40 },
    text(title, "Heading/H4", "color/text"),
    trailing || { type: "frame", name: "Spacer", w: 40, h: 40 },
  ], { name: "Top bar", w: "fill", h: 56, justify: "between", pad: [0, 4] });

function tabBar(active) {
  const item = (id, ic, label) =>
    col([icon(ic, { size: 24, color: V(active === id ? "color/brand" : "color/text-muted") }), text(label, "Label/Small", active === id ? "color/brand" : "color/text-muted")], { name: `Tab ${label}`, ref: `tab-${id}`, w: "fill", gap: 1, align: "center", tag: "button" });
  return row([item("home", "home", "Today"), item("plants", "grid", "Plants"), item("calendar", "calendar", "Schedule"), item("settings", "settings", "Settings")], {
    name: "Tab bar", tag: "nav", w: "fill", pad: [2, 2, 8, 2], align: "start", fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside", sides: [1, 0, 0, 0] },
  });
}

/** A phone screen: status bar, an optional fixed top, a scrolling body and an optional fixed bottom. */
const phone = (name, { top = [], body, bottom = [], pad = [2, 5, 6, 5], gap = 6 }) => ({
  type: "frame", name, w: PW, h: PH, clip: true, fill: V("color/bg"), layout: { type: "flex", dir: "column" },
  children: [statusBar(), ...top, col(body, { name: "Content", w: "fill", h: "fill", scroll: "y", clip: true, pad, gap }), ...bottom],
});

// --------------------------------------------------------------------------------------------------- components

function components(b, page) {
  const y = below(b.model, page);
  b.variants("Task row", ["false", "true"].map((done) => ({
    variant: { done },
    spec: {
      w: 350, h: "hug", radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" },
      layout: { type: "flex", dir: "row", align: "center", gap: V("space/3"), pad: V("space/4") },
      proto: [{ on: { type: "click" }, do: [{ act: "variant", set: { done: done === "true" ? "false" : "true" } }] }],
      children: [
        iconTile("bell", { size: 40 }),
        col([text("Water the monstera", "Label/Regular", done === "true" ? "color/text-muted" : "color/text", { ref: "title", ...(done === "true" ? { decoration: "strike" } : {}) }), text("Living room · 400 ml", "Body/Small", "color/text-muted", { ref: "meta" })], { name: "Text", w: "fill", gap: 0.5 }),
        {
          type: "frame", name: "Check", w: 28, h: 28, radius: V("radius/full"), tag: "button", a11y: { label: "Mark as done" }, layout: { type: "flex", dir: "row", align: "center", justify: "center" },
          fills: done === "true" ? [{ type: "solid", color: V("color/brand") }] : [], stroke: { color: V(done === "true" ? "color/brand" : "color/border-strong"), w: 2, align: "inside" },
          children: done === "true" ? [icon("check", { size: 16, color: V("color/on-brand") })] : [],
        },
      ],
    },
  })), { page, x: 0, y, props: { title: { type: "text", default: "Water the monstera" }, meta: { type: "text", default: "Living room · 400 ml" } }, binds: [{ prop: "title", ref: "title" }, { prop: "meta", ref: "meta" }] });

  b.component({
    name: "Plant card", w: 156, h: "hug", x: 0, y: y + 280, radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" }, clip: true, tag: "article",
    layout: { type: "flex", dir: "column" },
    children: [
      image("fill", 148, GREENS[0], { radius: 0, label: "Plant photo" }),
      col([text("Monstera", "Label/Regular", "color/text", { ref: "name" }), text("Living room", "Body/Small", "color/text-muted", { ref: "room" }), text("Water today", "Label/Small", "color/brand-text", { ref: "status" })], { name: "Text", w: "fill", gap: 0.5, pad: 3 }),
    ],
  }, { page, props: { name: { type: "text", default: "Monstera" }, room: { type: "text", default: "Living room" }, status: { type: "text", default: "Water today" } }, binds: ["name", "room", "status"].map((p) => ({ prop: p, ref: p })) });
}

// --------------------------------------------------------------------------------------------------- screens

const welcome = () =>
  phone("Welcome", {
    pad: [4, 6, 8, 6],
    gap: 8,
    body: [
      image("fill", 340, GREENS[2], { label: "Illustration of houseplants on a windowsill", radius: V("radius/xl") }),
      col([
        text("Keep every plant thriving", "Heading/H1", "color/text", { w: "fill" }),
        para("Leafline learns what each plant needs and reminds you at the right moment. No more guessing, no more yellow leaves.", "Body/Large"),
      ], { name: "Copy", w: "fill", gap: 3 }),
      row([{ type: "rect", name: "Dot active", w: 24, h: 8, radius: 4, fill: V("color/brand") }, { type: "rect", name: "Dot", w: 8, h: 8, radius: 4, fill: V("color/border-strong") }, { type: "rect", name: "Dot", w: 8, h: 8, radius: 4, fill: V("color/border-strong") }], { name: "Pager", gap: 2 }),
      col([button("Get started", "primary", "md", { w: "fill", ref: "next" }), button("I already have an account", "ghost", "md", { w: "fill", ref: "signin" })], { name: "Actions", w: "fill", gap: 2 }),
    ],
  });

const pickPlants = () =>
  phone("Pick your plants", {
    top: [topBar("Step 2 of 3")],
    body: [
      col([text("Which plants live with you?", "Heading/H2", "color/text", { w: "fill" }), para("Pick the ones you have. You can add more later, or scan a leaf to identify a plant.")], { name: "Intro", w: "fill", gap: 2 }),
      grid(2, PLANTS.map(([name, , , , g], i) =>
        col([image("fill", 96, GREENS[g], { radius: V("radius/md"), label: name }), inst("Checkbox", { variant: { checked: i % 3 === 1 ? "false" : "true" }, props: { label: name } })], {
          name: "Plant option", gap: 3, pad: 3, radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: i % 3 === 1 ? { color: V("color/border"), w: 1, align: "inside" } : { color: V("color/brand"), w: 2, align: "inside" },
        })), { name: "Plant options", w: "fill", gap: 3 }),
    ],
    bottom: [col([button("Continue with 4 plants", "primary", "md", { w: "fill", ref: "next" })], { name: "Bottom bar", w: "fill", pad: [4, 5, 8, 5], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [1, 0, 0, 0] } })],
  });

const account = () =>
  phone("Create account", {
    top: [topBar("Step 3 of 3")],
    body: [
      col([text("Save your garden", "Heading/H2", "color/text"), para("Create an account so your plants and reminders follow you to every device.")], { name: "Intro", w: "fill", gap: 2 }),
      inst("Input", { variant: { state: "default" }, w: "fill", props: { label: "Your name", value: "Iris Moreau", help: "Shown on shared plants only." } }),
      inst("Input", { variant: { state: "focus" }, w: "fill", props: { label: "Email", value: "iris.moreau@mailbox.test", help: "We send a sign-in link, no password needed." } }),
      row([col([text("Morning reminders", "Label/Regular", "color/text"), text("Every day at 8:00", "Body/Small", "color/text-muted")], { w: "fill", gap: 0.5 }), inst("Switch", { variant: { on: "true" } })], { name: "Reminder setting", w: "fill", gap: 3, pad: 4, radius: V("radius/lg"), fill: V("color/surface") }),
      inst("Checkbox", { variant: { checked: "true" }, props: { label: "Send me seasonal care tips" } }),
    ],
    bottom: [col([button("Create account", "primary", "md", { w: "fill", ref: "next" }), para("By continuing you agree to the Terms and the Privacy notice.", "Caption", "color/text-muted", { align: "center" })], { name: "Bottom bar", w: "fill", gap: 3, pad: [4, 5, 8, 5] })],
  });

const home = (name) =>
  phone(name, {
    body: [
      row([col([text("Tuesday, March 9", "Body/Small", "color/text-muted"), text("Good morning, Iris", "Heading/H2", "color/text")], { name: "Greeting", w: "fill", gap: 0.5 }), avatar("IM")], { name: "Header", w: "fill", gap: 3 }),
      col([
        row([icon("sun", { size: 22, color: V("color/on-brand") }), text("3 plants need you today", "Heading/H4", "color/on-brand")], { gap: 2 }),
        para("Humidity is 38% indoors. Mist the calathea and keep the fiddle-leaf fig away from the radiator.", "Body/Small", "color/on-brand", { opacity: 0.9 }),
        row([text("12-day streak", "Label/Small", "color/on-brand"), text("8 of 10 tasks done this week", "Label/Small", "color/on-brand", { opacity: 0.85 })], { w: "fill", justify: "between" }),
      ], { name: "Summary", w: "fill", gap: 3, pad: 5, radius: V("radius/xl"), fill: V("color/brand") }),
      col([
        row([text("Today", "Heading/H4", "color/text"), text("See schedule", "Label/Regular", "color/brand-text", { tag: "a", ref: "see-schedule" })], { w: "fill", justify: "between" }),
        inst("Task row", { variant: { done: "false" }, w: "fill", props: { title: "Water the monstera", meta: "Living room · 400 ml" } }),
        inst("Task row", { variant: { done: "false" }, w: "fill", props: { title: "Mist the calathea", meta: "Bathroom · light spray" } }),
        inst("Task row", { variant: { done: "true" }, w: "fill", props: { title: "Rotate the fiddle-leaf fig", meta: "Studio · a quarter turn" } }),
      ], { name: "Today", w: "fill", gap: 3 }),
      col([
        row([text("Your plants", "Heading/H4", "color/text"), text("6 plants", "Body/Small", "color/text-muted")], { w: "fill", justify: "between" }),
        row(PLANTS.map(([n, room, status], i) => inst("Plant card", { ref: `plant-${i}`, props: { name: n, room, status } })), { name: "Plant carousel", w: "fill", gap: 3, align: "start", scroll: "x", clip: true }),
      ], { name: "Plants", w: "fill", gap: 3 }),
    ],
    bottom: [tabBar("home")],
  });

const detail = (name) =>
  phone(name, {
    top: [topBar("Monstera", { trailing: iconButton("heart", "favorite", "Add to favorites") })],
    gap: 5,
    body: [
      image("fill", 260, GREENS[0], { label: "Photo of the monstera", radius: V("radius/xl") }),
      col([
        row([badge("Water today", "warning"), badge("Healthy", "success")], { gap: 2 }),
        text("Monstera deliciosa", "Heading/H2", "color/text", { w: "fill" }),
        text("Living room · Added on January 3", "Body/Small", "color/text-muted"),
      ], { name: "Title", w: "fill", gap: 2 }),
      grid(3, [["Water", "Every 7 days"], ["Light", "Bright, indirect"], ["Humidity", "Above 50%"]].map(([k, v]) => col([text(k, "Caption", "color/text-muted"), text(v, "Label/Regular", "color/text", { w: "fill" })], { name: "Care fact", gap: 1, pad: 3, radius: V("radius/md"), fill: V("color/surface") })), { name: "Care facts", w: "fill", gap: 2 }),
      row([inst("Tab", { variant: { state: "active" }, w: "fill", props: { label: "Care" } }), inst("Tab", { variant: { state: "inactive" }, w: "fill", props: { label: "History" } }), inst("Tab", { variant: { state: "inactive" }, w: "fill", props: { label: "Notes" } })], { name: "Tabs", w: "fill", pad: 1, radius: V("radius/lg"), fill: V("color/surface-muted") }),
      col([
        inst("List item", { w: "fill", props: { title: "Water 400 ml", meta: "Next on Thursday, March 11" } }),
        inst("List item", { w: "fill", props: { title: "Feed with liquid fertilizer", meta: "Every 4 weeks, next on March 20" } }),
        inst("List item", { w: "fill", props: { title: "Wipe the leaves", meta: "Once a month" } }),
        inst("List item", { w: "fill", props: { title: "Repot into a larger pot", meta: "Spring 2027" } }),
      ], { name: "Care schedule", w: "fill", radius: V("radius/lg"), clip: true, stroke: { color: V("color/border"), w: 1, align: "inside" } }),
      col([text("Tip from Leafline", "Label/Regular", "color/brand-text"), para("New leaves without splits usually mean too little light. Move it a little closer to the window.", "Body/Small", "color/text")], { name: "Tip", w: "fill", gap: 1, pad: 4, radius: V("radius/lg"), fill: V("color/brand-subtle") }),
    ],
    bottom: [row([button("Snooze", "secondary"), button("Mark as watered", "primary", "md", { w: "fill" })], { name: "Bottom bar", w: "fill", gap: 3, pad: [4, 5, 8, 5], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [1, 0, 0, 0] } })],
  });

const settingRow = (title, meta, control) => row([col([text(title, "Label/Regular", "color/text"), ...(meta ? [text(meta, "Body/Small", "color/text-muted")] : [])], { w: "fill", gap: 0.5 }), control], { name: title, w: "fill", gap: 3, pad: [3, 4], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } });
const group = (title, rows) => col([text(title, "Overline", "color/text-muted"), col(rows, { name: "Rows", w: "fill", radius: V("radius/lg"), clip: true, fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" } })], { name: title, w: "fill", gap: 2 });
const chevron = () => icon("chevronRight", { size: 20, color: V("color/text-muted") });

const settings = (name, dark) =>
  phone(name, {
    body: [
      text("Settings", "Heading/H2", "color/text"),
      row([avatar("IM", "lg"), col([text("Iris Moreau", "Heading/H4", "color/text"), text("iris.moreau@mailbox.test", "Body/Small", "color/text-muted"), badge("Leafline Plus", "brand")], { w: "fill", gap: 1, align: "start" })], { name: "Profile", w: "fill", gap: 4 }),
      group("Reminders", [
        settingRow("Morning reminders", "Every day at 8:00", inst("Switch", { variant: { on: "true" } })),
        settingRow("Weekend reminders", "Saturday and Sunday", inst("Switch", { variant: { on: "false" } })),
        settingRow("Vacation mode", "Pause all tasks while you are away", inst("Switch", { variant: { on: "false" } })),
      ]),
      group("Appearance", [
        settingRow("Dark mode", dark ? "On" : "Follows the system", inst("Switch", { variant: { on: dark ? "true" : "false" } })),
        settingRow("Units", "Milliliters, Celsius", chevron()),
      ]),
      group("Account", [settingRow("Subscription", "Plus, renews on April 2", chevron()), settingRow("Export my garden", "CSV with every plant and task", chevron()), row([text("Sign out", "Label/Regular", "color/danger")], { name: "Sign out", w: "fill", pad: [3, 4], tag: "button" })]),
      text("Leafline 3.2.0", "Caption", "color/text-muted", { w: "fill", align: "center" }),
    ],
    bottom: [tabBar("settings")],
  });

export function build(b, { system }) {
  const page = b.renamePage(b.firstPage, "Screens", { bg: "#e7e5e4" });
  components(b, system.page);
  const top = placer();
  const create = (spec, at) => b.create([{ ...spec, ...at(PW) }], { page });
  const W1 = create(welcome(), top);
  const W2 = create(pickPlants(), top);
  const W3 = create(account(), top);
  const H = create(home("Home"), top);
  const D = create(detail("Plant detail"), top);
  const S = create(settings("Settings", false), top);
  // the dark versions, under the light ones
  const darkRow = placer({ x: 3 * (PW + 120), y: PH + 160 });
  const HD = create(home("Home (dark)"), darkRow);
  const DD = create(detail("Plant detail (dark)"), darkRow);
  const SD = create(settings("Settings (dark)", true), darkRow);
  const { id: coll, modes } = system.colorCollection;
  for (const r of [HD, DD, SD]) b.mode(r.root, coll, modes.Dark);

  const push = { type: "push", dir: "left", dur: 300, ease: "ease-out" };
  const slide = { type: "slide", dir: "left", dur: 280, ease: "ease-out" };
  const fade = { type: "dissolve", dur: 150, ease: "ease-out" };
  const back = (r) => b.interaction(r.refs.back, { on: { type: "click" }, do: [{ act: "back" }] });
  b.connect(W1.refs.next, W2.root, slide);
  b.connect(W1.refs.signin, H.root, fade);
  b.connect(W2.refs.next, W3.root, slide);
  b.connect(W3.refs.next, H.root, { type: "dissolve", dur: 300, ease: "ease-in-out" });
  back(W2);
  back(W3);
  for (const [h, d, s] of [[H, D, S], [HD, DD, SD]]) {
    for (let i = 0; i < PLANTS.length; i++) b.connect(h.refs[`plant-${i}`], d.root, push);
    b.connect(h.refs["tab-settings"], s.root, fade);
    b.connect(s.refs["tab-home"], h.root, fade);
    back(d);
  }
  b.flow(W1.root, "Onboarding");
  b.flow(H.root, "Main app");
  b.flow(HD.root, "Main app (dark)");
}
