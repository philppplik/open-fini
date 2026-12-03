// Starter template "SaaS dashboard" (proto/templates/index.js): Ledgerline, a fictional subscription analytics app.
// Four 1440 × 1024 screens share a sidebar (Nav item instances with their own icons) and a top bar: Overview (metric
// cards, a line chart, a donut and a bar chart, recent customers), Customers (a filterable table), Customer detail
// and Settings. Component: Table row (status=active|trial|past-due). Flow: "Admin".
import { V, text, para, row, col, grid, inst, button, badge, avatar, divider, icon, placer, screen, below } from "./kit.js";

export const SYSTEM = { brand: "#4f46e5", neutral: "slate", font: "Inter", radius: 8 };

const W = 1440;
const H = 1024;
const TABLE_COLS = ["2.2fr", "1.2fr", "1fr", "1fr", "1fr"];
const card = (name, children, o = {}) => col(children, { name, w: "fill", gap: 5, pad: 6, radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" }, ...o });
const cardHeader = (title, sub, trailing = []) => row([col([text(title, "Heading/H4", "color/text"), ...(sub ? [text(sub, "Body/Small", "color/text-muted")] : [])], { w: "fill", gap: 0.5 }), ...trailing], { name: "Card header", w: "fill", gap: 4 });

// --------------------------------------------------------------------------------------------------- shell

const NAV = [
  ["overview", "Overview", "home"],
  ["customers", "Customers", "users"],
  ["revenue", "Revenue", "chart"],
  ["plans", "Plans", "card"],
  ["reports", "Reports", "folder"],
];
const WORKSPACE = [["team", "Team", "user"], ["settings", "Settings", "settings"]];

function sidebar(active) {
  const item = ([id, label]) => inst("Nav item", { ref: `nav-${id}`, w: "fill", variant: { state: active === id ? "active" : "default" }, props: { label } });
  return col([
    col([
      row([
        { type: "frame", name: "Logo mark", w: 32, h: 32, radius: V("radius/md"), fill: V("color/brand"), layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [icon("chart", { size: 18, color: V("color/on-brand") })] },
        text("Ledgerline", "Heading/H4", "color/text"),
      ], { name: "Logo", gap: 3, pad: [2, 3] }),
      col(NAV.map(item), { name: "Main navigation", w: "fill", gap: 1, tag: "nav" }),
      col([text("Workspace", "Overline", "color/text-muted", { name: "Section label" }), ...WORKSPACE.map(item)], { name: "Workspace", w: "fill", gap: 1, pad: [4, 0, 0, 0] }),
    ], { name: "Top", w: "fill", h: "fill", gap: 6 }),
    col([
      text("Your trial ends in 9 days", "Label/Regular", "color/text"),
      para("Keep forecasts and cohort reports after March 18.", "Body/Small"),
      button("Choose a plan", "primary", "sm"),
    ], { name: "Trial notice", w: "fill", gap: 2, pad: 4, radius: V("radius/lg"), fill: V("color/brand-subtle") }),
    row([avatar("DS", "sm"), col([text("Dana Sato", "Label/Regular", "color/text"), text("dana@ledgerline.test", "Caption", "color/text-muted")], { w: "fill", gap: 0 }), icon("chevronDown", { size: 18, color: V("color/text-muted") })], { name: "Account", w: "fill", gap: 3, pad: [2, 2] }),
  ], { name: "Sidebar", tag: "aside", w: 264, h: "fill", gap: 6, pad: [5, 4], fill: V("color/surface"), stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 1, 0, 0] } });
}

const topBar = () =>
  row([
    row([icon("search", { size: 18, color: V("color/text-muted") }), text("Search customers, invoices and reports", "Body/Small", "color/text-muted", { w: "fill" }), text("Ctrl K", "Caption", "color/text-muted")], {
      name: "Search", w: 420, h: 40, gap: 2, pad: [0, 3], radius: V("radius/md"), fill: V("color/surface"), stroke: { color: V("color/border"), w: 1, align: "inside" }, tag: "search",
    }),
    row([
      { type: "frame", name: "Notifications", w: 40, h: 40, radius: V("radius/md"), tag: "button", a11y: { label: "Notifications" }, layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [icon("bell", { size: 20, color: V("color/text-muted") })] },
      { type: "frame", name: "Help", w: 40, h: 40, radius: V("radius/md"), tag: "button", a11y: { label: "Help" }, layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [icon("message", { size: 20, color: V("color/text-muted") })] },
      avatar("DS", "sm"),
    ], { name: "Actions", gap: 2 }),
  ], { name: "Top bar", tag: "header", w: "fill", h: 64, justify: "between", pad: [0, 8], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } });

const shell = (place, name, active, content) =>
  screen(place, name, W, H, [
    sidebar(active),
    col([topBar(), col(content, { name: "Content", w: "fill", h: "fill", scroll: "y", clip: true, gap: 6, pad: 8 })], { name: "Main", tag: "main", w: "fill", h: "fill" }),
  ], { layout: { type: "flex", dir: "row" } });

const pageHeader = (title, sub, actions) => row([col([text(title, "Heading/H2", "color/text"), text(sub, "Body/Small", "color/text-muted")], { w: "fill", gap: 1 }), row(actions, { gap: 3 })], { name: "Page header", w: "fill", gap: 4 });
const segmented = (labels, active = 0) => row(labels.map((l, i) => inst("Tab", { variant: { state: i === active ? "active" : "inactive" }, props: { label: l } })), { name: "Segmented control", gap: 1, pad: 1, radius: V("radius/lg"), fill: V("color/surface-muted") });

// --------------------------------------------------------------------------------------------------- charts

const MRR = [52.4, 55.1, 56.8, 60.9, 60.2, 64.5, 68.3, 70.8, 73.1, 77.6, 79.4, 84.3];
const MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
const r2 = (n) => Math.round(n * 10) / 10;

function lineChart() {
  const pw = 600;
  const ph = 220;
  const max = 90;
  const pts = MRR.map((v, i) => [r2((i * pw) / (MRR.length - 1)), r2(ph * (1 - v / max))]);
  const line = `M${pts.map((p) => p.join(" ")).join(" L")}`;
  const area = `${line} L${pw} ${ph} L0 ${ph} Z`;
  const grid = [0, 1, 2, 3].map((i) => `M0 ${r2((i * ph) / 3)} H${pw}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return row([
    col(["$90k", "$60k", "$30k", "$0"].map((t) => text(t, "Caption", "color/text-muted")), { name: "Y axis", h: ph, justify: "between", align: "end" }),
    col([
      {
        type: "frame", name: "Plot", w: pw, h: ph, clip: false, fills: [], layout: { type: "none" }, a11y: { label: "Monthly recurring revenue, April 2026 to March 2027, rising from $52k to $84k", role: "img" },
        children: [
          { type: "vector", name: "Grid lines", x: 0, y: 0, w: pw, h: ph, d: grid, fill: "none", stroke: { color: V("color/border"), w: 1, align: "center" } },
          { type: "vector", name: "Area", x: 0, y: 0, w: pw, h: ph, d: area, fill: V("color/brand-subtle") },
          { type: "vector", name: "Line", x: 0, y: 0, w: pw, h: ph, d: line, fill: "none", stroke: { color: V("color/brand"), w: 2.5, align: "center" } },
          { type: "ellipse", name: "Last point", x: lx - 6, y: ly - 6, w: 12, h: 12, fill: V("color/brand"), stroke: { color: V("color/surface-raised"), w: 3, align: "outside" } },
        ],
      },
      row(MONTHS.map((m) => text(m, "Caption", "color/text-muted")), { name: "X axis", w: pw, justify: "between" }),
    ], { name: "Chart", gap: 2 }),
  ], { name: "Line chart", gap: 3, align: "start" });
}

const PLAN_MIX = [["Starter", 38, "color/brand"], ["Growth", 34, "color/focus"], ["Scale", 19, "color/success"], ["Enterprise", 9, "color/warning"]];
function donut() {
  const size = 176;
  const c = size / 2;
  const r = 70;
  let a0 = -90;
  const arcs = PLAN_MIX.map(([name, pct, color]) => {
    const a1 = a0 + (pct / 100) * 360;
    const s = ((a0 + 1.5) * Math.PI) / 180;
    const e = ((a1 - 1.5) * Math.PI) / 180;
    a0 = a1;
    const d = `M${r2(c + r * Math.cos(s))} ${r2(c + r * Math.sin(s))} A${r} ${r} 0 ${pct > 50 ? 1 : 0} 1 ${r2(c + r * Math.cos(e))} ${r2(c + r * Math.sin(e))}`;
    return { type: "vector", name: `Segment ${name}`, pos: "abs", x: 0, y: 0, w: size, h: size, d, fill: "none", stroke: { color: V(color), w: 20, align: "center" } };
  });
  return row([
    { type: "frame", name: "Donut", w: size, h: size, layout: { type: "flex", dir: "column", align: "center", justify: "center", gap: 0 }, a11y: { label: "Subscribers by plan", role: "img" }, children: [...arcs, text("2,148", "Heading/H3", "color/text"), text("subscribers", "Caption", "color/text-muted")] },
    col(PLAN_MIX.map(([name, pct, color]) => row([{ type: "ellipse", name: "Swatch", w: 10, h: 10, fill: V(color) }, text(name, "Body/Small", "color/text", { w: "fill" }), text(`${pct}%`, "Label/Regular", "color/text")], { name: `Legend ${name}`, w: "fill", gap: 2 })), { name: "Legend", w: "fill", gap: 3 }),
  ], { name: "Plan mix chart", w: "fill", gap: 6 });
}

const SIGNUPS = [42, 51, 38, 57, 63, 49, 71, 66, 74, 69, 88, 94];
function barChart() {
  const ph = 180;
  return row(SIGNUPS.map((v, i) =>
    col([
      { type: "rect", name: "Bar", w: 28, h: Math.round((v / 100) * ph), radius: [4, 4, 0, 0], fill: V(i === SIGNUPS.length - 1 ? "color/brand" : "color/focus") },
      text(`W${i + 1}`, "Caption", "color/text-muted"),
    ], { name: `Week ${i + 1}`, gap: 2, align: "center" })), { name: "Bar chart", w: "fill", h: ph + 28, justify: "between", align: "end", a11y: { label: "New subscriptions per week, last 12 weeks", role: "img" } });
}

// --------------------------------------------------------------------------------------------------- tables

const CUSTOMERS = [
  ["Harbor & Quill", "billing@harborquill.test", "HQ", "Scale", "active", "$1,240", "Aug 12, 2025"],
  ["Copperleaf Dental", "accounts@copperleaf.test", "CD", "Growth", "active", "$480", "Nov 3, 2025"],
  ["Tidewater Bikes", "finance@tidewater.test", "TB", "Starter", "trial", "$0", "Mar 2, 2027"],
  ["Morrow Analytics", "ops@morrow.test", "MA", "Enterprise", "active", "$6,900", "Jan 20, 2025"],
  ["Pinecrest Studio", "hello@pinecrest.test", "PS", "Growth", "past-due", "$480", "Jun 8, 2026"],
  ["Lumen Grocers", "ap@lumengrocers.test", "LG", "Scale", "active", "$1,240", "Feb 14, 2026"],
  ["Brightfold Media", "team@brightfold.test", "BM", "Starter", "trial", "$0", "Mar 5, 2027"],
  ["Alder & Finch", "books@alderfinch.test", "AF", "Growth", "active", "$480", "Sep 29, 2025"],
  ["Northgate Clinics", "it@northgate.test", "NC", "Enterprise", "active", "$5,200", "May 11, 2025"],
  ["Saltmarsh Coffee", "owner@saltmarsh.test", "SC", "Starter", "past-due", "$29", "Dec 1, 2026"],
];
const tableRow = ([name, email, initials, plan, status, mrr, since], ref) => inst("Table row", { ref, w: "fill", variant: { status }, props: { name, email, initials, plan, mrr, since } });
const tableHeader = () => grid(TABLE_COLS, ["Customer", "Plan", "Status", "MRR", "Customer since"].map((h) => text(h, "Label/Small", "color/text-muted")), { name: "Table header", w: "fill", gap: 4, pad: [3, 6], fill: V("color/surface"), stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } });

function components(b, page) {
  const y = below(b.model, page);
  const tones = { active: ["success", "Active"], trial: ["brand", "Trial"], "past-due": ["danger", "Past due"] };
  b.variants("Table row", Object.entries(tones).map(([status, [tone, label]]) => ({
    variant: { status },
    spec: {
      w: 1000, h: "hug", tag: "tr", stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] }, fill: V("color/surface-raised"),
      layout: { type: "grid", grid: { cols: TABLE_COLS.map((t) => ({ fr: parseFloat(t) })) }, gap: V("space/4"), pad: [V("space/3"), V("space/6"), V("space/3"), V("space/6")], align: "center" },
      children: [
        row([
          { type: "frame", name: "Avatar", w: 32, h: 32, radius: V("radius/full"), fill: V("color/brand-subtle"), layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [text("HQ", "Label/Small", "color/brand-text", { ref: "initials" })] },
          col([text("Harbor & Quill", "Label/Regular", "color/text", { ref: "name" }), text("billing@harborquill.test", "Caption", "color/text-muted", { ref: "email" })], { gap: 0 }),
        ], { name: "Customer", gap: 3 }),
        text("Scale", "Body/Small", "color/text", { ref: "plan" }),
        row([badge(label, tone)], { name: "Status" }),
        text("$1,240", "Label/Regular", "color/text", { ref: "mrr" }),
        text("Aug 12, 2025", "Body/Small", "color/text-muted", { ref: "since" }),
      ],
    },
  })), {
    page, x: 0, y,
    props: { name: { type: "text", default: "Harbor & Quill" }, email: { type: "text", default: "billing@harborquill.test" }, initials: { type: "text", default: "HQ" }, plan: { type: "text", default: "Scale" }, mrr: { type: "text", default: "$1,240" }, since: { type: "text", default: "Aug 12, 2025" } },
    binds: ["name", "email", "initials", "plan", "mrr", "since"].map((p) => ({ prop: p, ref: p })),
  });
}

/** Gives each Nav item instance its own icon (an override of the icon layer's path). */
function navIcons(b, refs) {
  const m = () => b.model;
  for (const [id, , ic] of [...NAV, ...WORKSPACE]) {
    const instId = refs[`nav-${id}`];
    if (!instId) continue;
    const n = m().nodes[instId];
    const comp = Object.values(m().nodes).find((c) => c.parent === n.of && c.type === "component" && c.variant?.state === n.variant?.state);
    const vec = comp && Object.values(m().nodes).find((c) => c.parent === comp.id && c.type === "vector");
    if (vec) b.op({ op: "instance.override", id: instId, path: vec.id, set: { d: icon(ic, { size: 20 }).d, name: `Icon/${ic}` } });
  }
}

// --------------------------------------------------------------------------------------------------- screens

const overview = (place) =>
  shell(place, "Overview", "overview", [
    pageHeader("Overview", "Subscription revenue and customers, March 2027", [segmented(["7 days", "30 days", "12 months"], 2), button("Export", "secondary"), button("New report")]),
    grid(4, [
      inst("Stat", { props: { label: "Monthly recurring revenue", value: "$84,320", delta: "+6.2% vs February" } }),
      inst("Stat", { props: { label: "Active subscribers", value: "2,148", delta: "+94 this month" } }),
      inst("Stat", { props: { label: "Net revenue retention", value: "112%", delta: "+3 pts vs last quarter" } }),
      inst("Stat", { props: { label: "Average revenue per user", value: "$39.25", delta: "+$1.10 vs February" } }),
    ], { name: "Metrics", w: "fill", gap: 6 }),
    grid(["2fr", "1fr"], [
      card("Revenue card", [cardHeader("Monthly recurring revenue", "Last 12 months", [badge("+61% year over year", "success")]), lineChart()]),
      card("Plan mix card", [cardHeader("Subscribers by plan", "All active subscriptions"), donut(), divider(), row([text("Upgrades this month", "Body/Small", "color/text-muted"), text("37", "Label/Regular", "color/text")], { w: "fill", justify: "between" })]),
    ], { name: "Charts", w: "fill", gap: 6 }),
    grid(["1fr", "1fr"], [
      card("Signups card", [cardHeader("New subscriptions", "Per week, last 12 weeks", [text("+28% vs previous period", "Label/Small", "color/success")]), barChart()]),
      card("Activity card", [
        cardHeader("Recent activity", null, [text("View log", "Label/Regular", "color/brand-text", { tag: "a" })]),
        ...[
          ["MA", "Morrow Analytics upgraded to Enterprise", "+$4,300 MRR · 12 minutes ago"],
          ["PS", "Payment failed for Pinecrest Studio", "Card expired · 1 hour ago"],
          ["TB", "Tidewater Bikes started a trial", "Starter plan · 3 hours ago"],
          ["LG", "Lumen Grocers added 8 seats", "+$320 MRR · Yesterday"],
        ].map(([i, t, m]) => row([avatar(i, "sm"), col([text(t, "Label/Regular", "color/text", { w: "fill" }), text(m, "Caption", "color/text-muted")], { w: "fill", gap: 0.5 })], { name: "Activity", w: "fill", gap: 3 })),
      ], { gap: 4 }),
    ], { name: "Lower charts", w: "fill", gap: 6 }),
    card("Recent customers", [
      row([cardHeader("Recent customers", "Newest and changed subscriptions"), text("View all customers", "Label/Regular", "color/brand-text", { tag: "a", ref: "view-all" })], { w: "fill", pad: [6, 6, 0, 6] }),
      col([tableHeader(), ...CUSTOMERS.slice(0, 5).map((c, i) => tableRow(c, `row-${i}`))], { name: "Table", tag: "table", w: "fill" }),
    ], { gap: 4, pad: 0, clip: true }),
  ]);

const customers = (place) =>
  shell(place, "Customers", "customers", [
    pageHeader("Customers", "2,148 active subscribers across 4 plans", [button("Import CSV", "secondary"), button("Add customer")]),
    row([
      segmented(["All", "Active", "Trial", "Past due"]),
      row([
        row([icon("search", { size: 18, color: V("color/text-muted") }), text("Filter by name or email", "Body/Small", "color/text-muted")], { name: "Filter field", w: 280, h: 40, gap: 2, pad: [0, 3], radius: V("radius/md"), fill: V("color/bg"), stroke: { color: V("color/border-strong"), w: 1, align: "inside" } }),
        button("More filters", "secondary"),
      ], { gap: 3 }),
    ], { name: "Toolbar", w: "fill", justify: "between" }),
    card("Customer table", [
      col([tableHeader(), ...CUSTOMERS.map((c, i) => tableRow(c, `row-${i}`))], { name: "Table", tag: "table", w: "fill" }),
      row([text("Showing 1 to 10 of 2,148 customers", "Body/Small", "color/text-muted"), row([button("Previous", "secondary", "sm"), button("Next", "secondary", "sm")], { gap: 2 })], { name: "Pagination", w: "fill", justify: "between", pad: [4, 6] }),
    ], { gap: 0, pad: 0, clip: true }),
  ]);

const kv = (k, v) => row([text(k, "Body/Small", "color/text-muted"), text(v, "Label/Regular", "color/text")], { name: k, w: "fill", justify: "between", pad: [2, 0] });

const detail = (place) =>
  shell(place, "Customer detail", "customers", [
    row([icon("arrowLeft", { size: 18, color: V("color/brand-text") }), text("Customers", "Label/Regular", "color/brand-text")], { name: "Back link", gap: 2, ref: "back", tag: "a" }),
    row([
      avatar("HQ", "lg"),
      col([row([text("Harbor & Quill", "Heading/H2", "color/text"), badge("Active", "success"), badge("Scale plan", "brand")], { gap: 3 }), text("billing@harborquill.test · Customer since August 12, 2025 · Portland, Oregon", "Body/Small", "color/text-muted")], { w: "fill", gap: 1 }),
      row([button("Send invoice", "secondary"), button("Change plan")], { gap: 3 }),
    ], { name: "Customer header", w: "fill", gap: 5 }),
    grid(3, [
      inst("Stat", { props: { label: "Monthly recurring revenue", value: "$1,240", delta: "+$310 since upgrade" } }),
      inst("Stat", { props: { label: "Lifetime value", value: "$18,640", delta: "19 months" } }),
      inst("Stat", { props: { label: "Seats in use", value: "42 of 50", delta: "+6 this quarter" } }),
    ], { name: "Metrics", w: "fill", gap: 6 }),
    grid(["1fr", "1fr"], [
      card("Subscription", [cardHeader("Subscription", "Renews on April 12, 2027"), col([kv("Plan", "Scale, billed monthly"), kv("Price", "$24.80 per seat"), kv("Payment method", "Visa ending in 4242"), kv("Billing contact", "Mei Tanaka"), kv("Tax ID", "US 93-4417820")], { name: "Details", w: "fill", gap: 1 })]),
      card("Timeline", [
        cardHeader("Timeline", null),
        ...[
          ["Upgraded from Growth to Scale", "Feb 2, 2027", "color/success"],
          ["Added 6 seats", "Jan 14, 2027", "color/brand"],
          ["Invoice INV-2291 paid", "Jan 12, 2027", "color/text-muted"],
          ["Support ticket closed: export to CSV", "Dec 19, 2026", "color/text-muted"],
        ].map(([t, d, c]) => row([{ type: "ellipse", name: "Dot", w: 10, h: 10, fill: V(c) }, text(t, "Body/Small", "color/text", { w: "fill" }), text(d, "Caption", "color/text-muted")], { name: "Event", w: "fill", gap: 3 })),
      ], { gap: 4 }),
    ], { name: "Details", w: "fill", gap: 6 }),
  ]);

const switchRow = (title, meta, on) => row([col([text(title, "Label/Regular", "color/text"), text(meta, "Body/Small", "color/text-muted")], { w: "fill", gap: 0.5 }), inst("Switch", { variant: { on: on ? "true" : "false" } })], { name: title, w: "fill", gap: 4, pad: [4, 0], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } });

const settings = (place) =>
  shell(place, "Settings", "settings", [
    pageHeader("Settings", "Workspace preferences for Ledgerline", [button("Cancel", "secondary"), button("Save changes")]),
    segmented(["General", "Billing", "Team", "Integrations", "Notifications"]),
    card("Workspace", [
      cardHeader("Workspace", "Shown on invoices and in emails to your team"),
      grid(2, [
        inst("Input", { variant: { state: "default" }, props: { label: "Workspace name", value: "Ledgerline Demo Co.", help: "Up to 40 characters." } }),
        inst("Input", { variant: { state: "default" }, props: { label: "Billing email", value: "finance@ledgerline.test", help: "Receipts and failed payment alerts go here." } }),
        inst("Input", { variant: { state: "default" }, props: { label: "Reporting currency", value: "US dollar (USD)", help: "Revenue in other currencies is converted daily." } }),
        inst("Input", { variant: { state: "error" }, props: { label: "Fiscal year starts", value: "April 31", help: "April has 30 days. Pick a valid date." } }),
      ], { name: "Fields", w: "fill", gap: 6, rowGap: 5 }),
    ]),
    card("Notifications", [
      cardHeader("Notifications", "Choose what Ledgerline sends you"),
      col([switchRow("Weekly summary email", "Every Monday at 9:00, with revenue and churn", true), switchRow("Failed payment alerts", "As soon as a renewal fails", true), switchRow("Share anonymized benchmarks", "Compare your churn with similar companies", false)], { name: "Switches", w: "fill" }),
    ]),
    card("Danger zone", [
      row([col([text("Delete workspace", "Label/Regular", "color/text"), text("Removes all customers, reports and integrations. This cannot be undone.", "Body/Small", "color/text-muted")], { w: "fill", gap: 0.5 }), button("Delete workspace", "danger")], { w: "fill", gap: 4 }),
    ], { stroke: { color: V("color/danger"), w: 1, align: "inside" } }),
  ]);

export function build(b, { system }) {
  const page = b.renamePage(b.firstPage, "Screens", { bg: "#e2e8f0" });
  components(b, system.page);
  const place = placer();
  const O = b.create([overview(place)], { page });
  const C = b.create([customers(place)], { page });
  const D = b.create([detail(place)], { page });
  const S = b.create([settings(place)], { page });
  const tr = { type: "dissolve", dur: 150, ease: "ease-out" };
  for (const r of [O, C, D, S]) {
    navIcons(b, r.refs);
    for (const [ref, to] of [["nav-overview", O.root], ["nav-customers", C.root], ["nav-revenue", O.root], ["nav-settings", S.root]]) if (r.refs[ref] && r.root !== to) b.connect(r.refs[ref], to, tr);
    for (let i = 0; i < CUSTOMERS.length; i++) if (r.refs[`row-${i}`]) b.connect(r.refs[`row-${i}`], D.root, { type: "push", dir: "left", dur: 250, ease: "ease-out" });
  }
  b.connect(O.refs["view-all"], C.root, tr);
  b.interaction(D.refs.back, { on: { type: "click" }, do: [{ act: "back" }] });
  b.flow(O.root, "Admin");
}
