// Starter template "Portfolio" (proto/templates/index.js): the personal site of Noor Halvorsen, a fictional product
// designer. Home (intro and a work grid), a case study and an about page share a header and a footer. Components:
// Project card (layout=large|small) and Site footer. Flow: "Portfolio".
import { V, text, para, row, col, grid, image, inst, button, badge, divider, icon, placer, screen, below } from "./kit.js";

export const SYSTEM = { brand: "#c2410c", neutral: "stone", font: "Inter", headingFont: "Georgia", radius: 6 };

const W = 1440;
const WARM = [["#fed7aa", "#c2410c"], ["#e7e5e4", "#44403c"], ["#fde68a", "#a16207"], ["#bfdbfe", "#1e3a8a"], ["#d9f99d", "#3f6212"], ["#fecdd3", "#9f1239"]];
const PROJECTS = [
  ["Tessera Health", "Redesigning appointment booking for 40 clinics", "Product design · 2026", 0],
  ["Railyard", "A trip planner for regional trains that works offline", "Mobile app · 2025", 3],
  ["Fieldbook", "Field notes for agronomists, from paper to tablet", "Research and design · 2025", 4],
  ["Common Room", "Booking shared spaces in a co-living network", "Design system · 2024", 1],
];

const SECTION = [20, 24];
const section = (name, children, o = {}) => col(children, { name, tag: "section", w: "fill", pad: SECTION, gap: 10, ...o });

function header(active) {
  const link = (label, ref) => text(label, "Label/Regular", active === ref ? "color/text" : "color/text-muted", { ref, tag: "a", name: `Link ${label}`, ...(active === ref ? { decoration: "underline" } : {}) });
  return row([
    text("Noor Halvorsen", "Heading/H4", "color/text", { ref: "logo", tag: "a" }),
    row([link("Work", "nav-work"), link("About", "nav-about"), link("Notes", "nav-notes"), button("Get in touch", "secondary", "sm", { ref: "nav-contact" })], { name: "Navigation", tag: "nav", gap: 8 }),
  ], { name: "Header", tag: "header", w: "fill", justify: "between", pad: [6, 24] });
}

function components(b, page) {
  const y = below(b.model, page);
  b.variants("Project card", ["large", "small"].map((layout) => ({
    variant: { layout },
    spec: {
      w: layout === "large" ? 600 : 400, h: "hug", tag: "article", layout: { type: "flex", dir: "column", gap: V("space/4") },
      children: [
        image("fill", layout === "large" ? 440 : 300, WARM[0], { label: "Project cover", radius: V("radius/lg") }),
        col([
          text("Product design · 2026", "Overline", "color/text-muted", { ref: "meta" }),
          para("Tessera Health", layout === "large" ? "Heading/H2" : "Heading/H3", "color/text", { ref: "title" }),
          para("Redesigning appointment booking for 40 clinics", "Body/Regular", "color/text-muted", { ref: "summary" }),
        ], { name: "Text", w: "fill", gap: 2 }),
      ],
    },
  })), {
    page, x: 0, y,
    props: { title: { type: "text", default: "Tessera Health" }, summary: { type: "text", default: "Redesigning appointment booking for 40 clinics" }, meta: { type: "text", default: "Product design · 2026" } },
    binds: ["title", "summary", "meta"].map((p) => ({ prop: p, ref: p })),
  });
  b.component({
    name: "Site footer", w: W, h: "hug", x: 0, y: y + 700, tag: "footer", fill: V("color/text"),
    layout: { type: "flex", dir: "column", gap: V("space/12"), pad: [V("space/20"), V("space/24"), V("space/10"), V("space/24")] },
    children: [
      row([
        col([text("Have a project in mind?", "Display", "color/bg", { ref: "headline" }), text("hello@noorhalvorsen.design", "Heading/H3", "color/bg", { tag: "a" })], { w: "fill", gap: 4 }),
        col([text("Currently booking work from June 2027.", "Body/Regular", "color/bg"), text("Based in Copenhagen, working worldwide.", "Body/Regular", "color/bg", { opacity: 0.75 })], { gap: 2, align: "end" }),
      ], { name: "Contact", w: "fill", gap: 12, align: "end" }),
      row([text("© 2027 Noor Halvorsen", "Caption", "color/bg", { opacity: 0.75 }), row(["Read.cv", "Dribbble", "LinkedIn", "Email"].map((l) => text(l, "Label/Small", "color/bg", { tag: "a" })), { gap: 6 })], { name: "Bottom", w: "fill", justify: "between" }),
    ],
  }, { page, props: { headline: { type: "text", default: "Have a project in mind?" } }, binds: [{ prop: "headline", ref: "headline" }] });
}

const card = ([title, summary, meta, g], i, layout) => inst("Project card", { ref: `project-${i}`, variant: { layout }, props: { title, summary, meta } });

const home = () => [
  header("nav-work"),
  section("Intro", [
    badge("Available from June 2027", "success"),
    text("I design calm software for people with busy jobs: nurses, train conductors, farmers and the teams who support them.", "Heading/H1", "color/text", { w: "fill", maxW: 1040 }),
    row([text("Product designer in Copenhagen. Previously design lead at a health startup and a public transport agency.", "Body/Large", "color/text-muted", { w: 620 }), button("About me", "ghost", "md", { ref: "intro-about" })], { name: "Sub", w: "fill", justify: "between", align: "end" }),
  ], { gap: 8, pad: [24, 24, 16, 24] }),
  section("Selected work", [
    row([text("Selected work", "Heading/H3", "color/text"), text("2024 to 2026", "Body/Small", "color/text-muted")], { w: "fill", justify: "between" }),
    divider(),
    grid(2, PROJECTS.map((p, i) => card(p, i, "large")), { name: "Work grid", w: "fill", gap: 10, rowGap: 16 }),
  ], { gap: 8 }),
  section("Clients", [
    text("Teams I have worked with", "Overline", "color/text-muted"),
    grid(4, ["Tessera Health", "Nordlys Rail", "Fieldbook Labs", "Common Room Living", "Danish Patient Forum", "Harbor Freight Co-op", "Ostergade Studio", "Plantly Seeds"].map((n) => text(n, "Heading/H4", "color/text", { name: n })), { name: "Client list", w: "fill", gap: 6, rowGap: 6 }),
  ], { gap: 6, fill: V("color/surface") }),
  inst("Site footer", { w: "fill" }),
];

const fact = (k, v) => col([text(k, "Overline", "color/text-muted"), para(v, "Body/Regular", "color/text")], { name: k, gap: 1 });
const prose = (h, body) => row([text(h, "Heading/H3", "color/text", { w: 360 }), col(body.map((t) => para(t, "Body/Large", "color/text")), { w: "fill", gap: 4 })], { name: h, w: "fill", gap: 12, align: "start" });

const caseStudy = () => [
  header("nav-work"),
  section("Title", [
    row([icon("arrowLeft", { size: 18, color: V("color/brand-text") }), text("All work", "Label/Regular", "color/brand-text")], { name: "Back link", gap: 2, ref: "back", tag: "a" }),
    text("Tessera Health", "Overline", "color/brand-text"),
    text("Booking an appointment in under a minute, at 40 clinics", "Display", "color/text", { w: "fill", maxW: 1040 }),
    grid(4, [fact("Role", "Lead product designer"), fact("Timeline", "8 months, 2026"), fact("Team", "2 designers, 6 engineers, 1 researcher"), fact("Outcome", "Online bookings up from 31% to 64%")], { name: "Facts", w: "fill", gap: 8, pad: [6, 0, 0, 0], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [1, 0, 0, 0] } }),
  ], { gap: 6, pad: [12, 24, 12, 24] }),
  section("Hero image", [image("fill", 640, WARM[0], { label: "Booking flow on phone and desktop", radius: V("radius/xl") })], { pad: [0, 24] }),
  section("Story", [
    prose("The problem", ["Patients called clinics to book because the old website asked for 14 fields before showing a single free slot. Reception desks spent a third of their day on the phone.", "Clinics wanted fewer calls. Patients wanted to see times first and explain later."]),
    prose("What we learned", ["We sat with receptionists in four clinics and listened to 120 booking calls. Almost every call followed the same three questions: when, with whom, and is it covered."]),
    grid(3, [image("fill", 300, WARM[2], { label: "Research wall" }), image("fill", 300, WARM[1], { label: "Early sketches" }), image("fill", 300, WARM[3], { label: "Usability test" })], { name: "Process images", w: "fill", gap: 6 }),
    prose("The design", ["The new flow starts with a calendar of free times. Details come after a patient has picked a slot, and insurance is checked in the background while they type.", "A shared component library let six engineers ship the flow to all 40 clinics in two releases."]),
  ], { gap: 16 }),
  section("Results", [
    text("Results after three months", "Heading/H2", "color/text"),
    grid(3, [
      inst("Stat", { props: { label: "Bookings made online", value: "64%", delta: "up from 31%" } }),
      inst("Stat", { props: { label: "Median time to book", value: "52 s", delta: "down from 4 min 10 s" } }),
      inst("Stat", { props: { label: "Phone calls to reception", value: "-38%", delta: "across all clinics" } }),
    ], { name: "Stats", w: "fill", gap: 6 }),
  ], { gap: 8, fill: V("color/surface") }),
  section("Next project", [
    row([text("Next project", "Overline", "color/text-muted"), text("Railyard", "Heading/H2", "color/text", { ref: "next", tag: "a" }), icon("arrowRight", { size: 24, color: V("color/text") })], { gap: 4 }),
  ], { pad: [16, 24] }),
  inst("Site footer", { w: "fill" }),
];

const about = () => [
  header("nav-about"),
  section("About", [
    row([
      image(480, 600, WARM[1], { label: "Portrait of Noor Halvorsen", radius: V("radius/xl") }),
      col([
        text("Hello, I am Noor.", "Display", "color/text"),
        para("I have spent ten years designing tools for people who use them all day, often standing up and usually in a hurry. I like long research visits, plain words and interfaces that get out of the way.", "Body/Large", "color/text"),
        para("Before going independent I led design at Tessera Health and at Nordlys Rail. I teach a yearly course on service design at the Royal Danish Academy.", "Body/Large"),
        row([button("Download CV", "primary", "md", { ref: "cv" }), button("Email me", "secondary", "md", { ref: "email" })], { gap: 3 }),
      ], { name: "Bio", w: "fill", gap: 6, align: "start" }),
    ], { name: "Intro", w: "fill", gap: 16, align: "start" }),
  ], { pad: [16, 24] }),
  section("Experience", [
    text("Experience", "Heading/H2", "color/text"),
    col([
      ["Independent product designer", "Copenhagen", "2026 to now"],
      ["Design lead, Tessera Health", "Copenhagen", "2022 to 2026"],
      ["Senior designer, Nordlys Rail", "Oslo", "2018 to 2022"],
      ["Interaction designer, Ostergade Studio", "Aarhus", "2015 to 2018"],
    ].map(([role, place, years]) => row([text(role, "Heading/H4", "color/text", { w: "fill" }), text(place, "Body/Regular", "color/text-muted", { w: 240 }), text(years, "Body/Regular", "color/text-muted", { w: 160, align: "right" })], { name: role, w: "fill", gap: 6, pad: [5, 0], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } })), { name: "Roles", w: "fill" }),
  ], { gap: 6, pad: [0, 24, 20, 24] }),
  section("Capabilities", [
    text("What I do", "Heading/H2", "color/text"),
    grid(3, [
      ["Research", "Contextual interviews, call listening, diary studies and usability tests with real users."],
      ["Product design", "Flows, prototypes and interface design from first sketch to shipped release."],
      ["Design systems", "Tokens, components and documentation that engineers enjoy using."],
    ].map(([t, d]) => col([text(t, "Heading/H3", "color/text"), para(d, "Body/Regular")], { name: t, gap: 3, pad: 8, radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" } })), { name: "Capability grid", w: "fill", gap: 6 }),
  ], { gap: 6, fill: V("color/surface") }),
  inst("Site footer", { w: "fill" }),
];

/** Gives each project card its own cover gradient (an override of the Image layer of the variant it shows). */
function covers(b, refs) {
  const nodes = () => b.model.nodes;
  PROJECTS.forEach(([, , , g], i) => {
    const n = nodes()[refs[`project-${i}`]];
    if (!n) return;
    const comp = Object.values(nodes()).find((c) => c.parent === n.of && c.type === "component" && c.variant?.layout === n.variant?.layout);
    const img = comp && Object.values(nodes()).find((c) => c.parent === comp.id && c.name === "Image");
    if (img) b.op({ op: "instance.override", id: n.id, path: img.id, set: { fills: [{ type: "linear", angle: 135, stops: [{ at: 0, color: WARM[g][0] }, { at: 1, color: WARM[g][1] }] }] } });
  });
}

export function build(b, { system }) {
  const page = b.renamePage(b.firstPage, "Website", { bg: "#e7e5e4" });
  components(b, system.page);
  const place = placer();
  const mk = (name, children) => b.create([screen(place, name, W, "hug", children)], { page });
  const H = mk("Home", home());
  const C = mk("Case study", caseStudy());
  const A = mk("About", about());
  const tr = { type: "dissolve", dur: 250, ease: "ease-out" };
  covers(b, H.refs);
  for (const r of [H, C, A]) {
    for (const [ref, to] of [["logo", H.root], ["nav-work", H.root], ["nav-about", A.root], ["nav-notes", A.root], ["nav-contact", A.root]]) if (r.refs[ref] && r.root !== to) b.connect(r.refs[ref], to, tr);
    for (let i = 0; i < PROJECTS.length; i++) if (r.refs[`project-${i}`]) b.connect(r.refs[`project-${i}`], C.root, { type: "smart", dur: 400, ease: "ease-in-out" });
  }
  b.connect(H.refs["intro-about"], A.root, tr);
  b.connect(C.refs.next, H.root, tr);
  b.interaction(C.refs.back, { on: { type: "click" }, do: [{ act: "back" }] });
  b.flow(H.root, "Portfolio");
}
