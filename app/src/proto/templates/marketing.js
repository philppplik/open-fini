// Starter template "Marketing website" (proto/templates/index.js): a landing page, pricing, a blog index and an
// article for Brightwake, a fictional customer feedback inbox. Shared header on every page, a Site footer component,
// a Pricing card set (plan=starter|pro|enterprise) and a Blog post card component; the pages are connected as the
// "Website" flow.
import { V, text, para, row, col, grid, image, inst, button, badge, avatar, divider, iconTile, icon, placer, screen, below } from "./kit.js";

export const SYSTEM = { brand: "#0e7490", neutral: "slate", font: "Inter", radius: 10 };

const W = 1440;
const SECTION = [20, 24];
const GRADIENTS = [["#a5f3fc", "#0e7490"], ["#c7d2fe", "#4338ca"], ["#fde68a", "#ea580c"], ["#bbf7d0", "#15803d"], ["#fbcfe8", "#be185d"], ["#e2e8f0", "#475569"]];

const logo = (ref = "logo") =>
  row([
    { type: "frame", name: "Logo mark", w: 32, h: 32, radius: V("radius/md"), fill: V("color/brand"), layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [icon("message", { size: 18, color: V("color/on-brand") })] },
    text("Brightwake", "Heading/H4", "color/text"),
  ], { name: "Logo", gap: 2, ref, tag: "a", a11y: { label: "Brightwake home" } });

function header(active) {
  const link = (label, ref) => text(label, "Label/Regular", active === ref ? "color/text" : "color/text-muted", { ref, tag: "a", name: `Link ${label}` });
  return row([
    logo(),
    row([link("Product", "nav-home"), link("Pricing", "nav-pricing"), link("Customers", "nav-customers"), link("Blog", "nav-blog")], { name: "Navigation", gap: 8, tag: "nav" }),
    row([button("Sign in", "ghost"), button("Start free trial", "primary", "md", { ref: "nav-cta" })], { name: "Actions", gap: 2 }),
  ], { name: "Header", tag: "header", w: "fill", justify: "between", pad: [4, 24], fill: V("color/bg"), stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] }, sticky: "top" });
}

const section = (name, children, o = {}) => col(children, { name, tag: "section", w: "fill", pad: SECTION, gap: 12, ...o });
const sectionTitle = (overline, title, body, align = "center") =>
  col([
    text(overline, "Overline", "color/brand-text"),
    text(title, "Heading/H1", "color/text", { w: "fill", align: align === "center" ? "center" : "left" }),
    ...(body ? [para(body, "Body/Large", "color/text-muted", { align: align === "center" ? "center" : "left" })] : []),
  ], { name: "Section title", w: align === "center" ? 760 : "fill", gap: 3, align: align === "center" ? "center" : "start" });

const footer = () => inst("Site footer", { w: "fill" });
const ctaBand = (title, body) =>
  section("Call to action", [
    text(title, "Heading/H1", "color/on-brand", { w: 760, align: "center" }),
    para(body, "Body/Large", "color/on-brand", { w: 640, align: "center", opacity: 0.85 }),
    row([button("Start your free trial", "secondary", "md", { ref: "band-cta" }), button("Talk to sales", "secondary", "md")], { gap: 3 }),
  ], { align: "center", gap: 6, fill: V("color/brand") });

// --------------------------------------------------------------------------------------------------- components

function components(b, page) {
  let y = below(b.model, page);
  const next = (h) => {
    const at = y;
    y += h;
    return at;
  };
  b.component({
    name: "Site footer", w: W, h: "hug", x: 0, y: next(520), fill: V("color/surface"), tag: "footer", stroke: { color: V("color/border"), w: 1, align: "inside", sides: [1, 0, 0, 0] },
    layout: { type: "flex", dir: "column", gap: V("space/12"), pad: [V("space/16"), V("space/24"), V("space/10"), V("space/24")] },
    children: [
      row([
        col([logo("footer-logo"), para("The feedback inbox for product teams who would rather build than sort spreadsheets.", "Body/Small", "color/text-muted", { ref: "tagline" })], { w: 320, gap: 4, align: "start" }),
        ...[
          ["Product", ["Inbox", "Insights", "Integrations", "Changelog"]],
          ["Company", ["About", "Careers", "Press kit", "Contact"]],
          ["Resources", ["Blog", "Guides", "Help center", "Status"]],
          ["Legal", ["Privacy", "Terms", "Security", "Accessibility"]],
        ].map(([h, links]) => col([text(h, "Label/Regular", "color/text"), ...links.map((l) => text(l, "Body/Small", "color/text-muted", { tag: "a" }))], { name: h, gap: 3 })),
      ], { name: "Columns", w: "fill", justify: "between", align: "start" }),
      divider(),
      row([text("© 2027 Brightwake, Inc. All rights reserved.", "Caption", "color/text-muted"), row([icon("globe", { size: 18, color: V("color/text-muted") }), text("English (US)", "Caption", "color/text-muted")], { gap: 2 })], { name: "Legal row", w: "fill", justify: "between" }),
    ],
  }, { page, props: { tagline: { type: "text", default: "The feedback inbox for product teams who would rather build than sort spreadsheets." } }, binds: [{ prop: "tagline", ref: "tagline" }] });

  const plans = {
    starter: { name: "Starter", price: "$0", per: "free forever", desc: "For founders collecting their first hundred pieces of feedback.", cta: "Get started", features: ["1 inbox and 2 seats", "Email and web widget sources", "30 days of history", "Community support"] },
    pro: { name: "Pro", price: "$24", per: "per seat / month", desc: "For product teams that ship every week and need answers fast.", cta: "Start free trial", features: ["Unlimited inboxes", "Slack, Intercom and app store sources", "AI summaries and themes", "Roadmap links and voting", "Priority support"] },
    enterprise: { name: "Enterprise", price: "Custom", per: "billed annually", desc: "For organizations with security reviews and many product lines.", cta: "Talk to sales", features: ["Everything in Pro", "SAML single sign-on and SCIM", "Data residency in the EU or US", "Audit log and retention rules", "Dedicated success manager"] },
  };
  b.variants("Pricing card", Object.entries(plans).map(([plan, p]) => ({
    variant: { plan },
    spec: {
      w: 384, h: "hug", radius: V("radius/xl"), fill: V("color/surface-raised"), tag: "article",
      stroke: plan === "pro" ? { color: V("color/brand"), w: 2, align: "inside" } : { color: V("color/border"), w: 1, align: "inside" },
      ...(plan === "pro" ? { style: { effect: "Elevation/3" } } : {}),
      layout: { type: "flex", dir: "column", gap: V("space/6"), pad: V("space/8"), align: "stretch" },
      children: [
        col([
          row([text(p.name, "Heading/H4", "color/text"), ...(plan === "pro" ? [badge("Most popular", "brand")] : [])], { name: "Plan", w: "fill", justify: "between" }),
          para(p.desc, "Body/Small"),
        ], { name: "Intro", w: "fill", gap: 2 }),
        row([text(p.price, "Heading/H1", "color/text"), text(p.per, "Body/Small", "color/text-muted")], { name: "Price", gap: 2, align: "baseline" }),
        button(p.cta, plan === "pro" ? "primary" : "secondary", "md", { w: "fill" }),
        divider(),
        col(p.features.map((f) => row([icon("check", { size: 18, color: V("color/success") }), para(f, "Body/Small", "color/text")], { name: "Feature", w: "fill", gap: 2, align: "start" })), { name: "Features", w: "fill", gap: 3 }),
      ],
    },
  })), { page, x: 0, y: next(760) });

  b.component({
    name: "Blog post card", w: 384, h: "hug", x: 0, y: next(560), radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" }, clip: true, tag: "article",
    layout: { type: "flex", dir: "column" },
    children: [
      image("fill", 216, GRADIENTS[0], { radius: 0, label: "Article cover" }),
      col([
        row([text("Guides", "Overline", "color/brand-text", { ref: "category" }), text("Mar 4, 2027", "Caption", "color/text-muted", { ref: "date" })], { w: "fill", justify: "between" }),
        para("How we cut our feedback backlog from 900 to zero", "Heading/H4", "color/text", { ref: "title" }),
        para("A weekly triage ritual, three tags and one rule about duplicates. Here is the playbook.", "Body/Small", "color/text-muted", { ref: "excerpt", maxLines: 3 }),
        row([{ type: "frame", name: "Avatar", w: 28, h: 28, radius: V("radius/full"), fill: V("color/brand-subtle"), layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: [text("JL", "Label/Small", "color/brand-text", { ref: "initials" })] }, text("Jonah Lindqvist", "Label/Small", "color/text", { ref: "author" })], { gap: 2 }),
      ], { name: "Content", w: "fill", gap: 3, pad: 6 }),
    ],
  }, {
    page,
    props: { category: { type: "text", default: "Guides" }, date: { type: "text", default: "Mar 4, 2027" }, title: { type: "text", default: "How we cut our feedback backlog from 900 to zero" }, excerpt: { type: "text", default: "A weekly triage ritual, three tags and one rule about duplicates. Here is the playbook." }, author: { type: "text", default: "Jonah Lindqvist" }, initials: { type: "text", default: "JL" } },
    binds: ["category", "date", "title", "excerpt", "author", "initials"].map((p) => ({ prop: p, ref: p })),
  });
}

// --------------------------------------------------------------------------------------------------- pages

const FEATURES = [
  ["inbox", "One inbox for every source", "Support tickets, app reviews, sales calls and survey answers land in the same queue, already deduplicated."],
  ["bolt", "Summaries in seconds", "Long threads collapse into a two-line summary with the customer, the plan they pay for and what they asked for."],
  ["chart", "Themes that rank themselves", "Brightwake groups similar requests and ranks them by revenue at stake, not by who shouted loudest."],
  ["users", "Close the loop", "When a fix ships, everyone who asked for it gets a personal note from the team that built it."],
  ["shield", "Private by default", "Personal data is masked before anyone reads it, and every export is logged for your security team."],
  ["globe", "Works in 30 languages", "Feedback is translated on arrival, so a request from Lisbon counts as much as one from Chicago."],
];

function home() {
  return [
    header("nav-home"),
    section("Hero", [
      row([
        col([
          badge("New: weekly digest for leadership", "brand"),
          text("Every customer conversation, sorted before your coffee.", "Display", "color/text", { w: "fill" }),
          para("Brightwake reads your support tickets, reviews and sales notes, then hands your team a ranked list of what customers actually need.", "Body/Large"),
          row([button("Start free trial", "primary", "md", { ref: "hero-cta" }), button("Read the customer story", "secondary", "md", { ref: "hero-story" })], { gap: 3 }),
          text("Free for 14 days. No credit card required.", "Caption", "color/text-muted"),
        ], { name: "Copy", w: "fill", gap: 6, align: "start" }),
        image(600, 460, GRADIENTS[0], { label: "Product screenshot" }),
      ], { name: "Hero row", w: "fill", gap: 16 }),
    ], { pad: [24, 24, 20, 24] }),
    section("Logos", [
      text("Trusted by product teams at", "Caption", "color/text-muted"),
      row(["Kettle & Pine", "Orbital Freight", "Fernhall", "Quartzline", "Mosswood Health", "Bluebarrow"].map((n) => text(n, "Heading/H4", "color/text-muted")), { name: "Names", w: "fill", justify: "between" }),
    ], { align: "center", gap: 6, pad: [10, 24], fill: V("color/surface") }),
    section("Features", [
      sectionTitle("Why teams switch", "Stop sorting feedback. Start acting on it.", "Brightwake does the reading, tagging and counting, so your next roadmap meeting starts with evidence instead of anecdotes."),
      grid(3, FEATURES.map(([ic, t, d]) => col([iconTile(ic), text(t, "Heading/H4", "color/text", { w: "fill" }), para(d, "Body/Small")], { name: "Feature", gap: 4, pad: 6, radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" } })), { name: "Feature grid", w: "fill", gap: 6 }),
    ], { align: "center", gap: 12 }),
    section("How it works", [
      row([
        image(600, 440, GRADIENTS[1], { label: "Themes view" }),
        col([
          text("How it works", "Overline", "color/brand-text"),
          text("From scattered notes to a roadmap you can defend", "Heading/H2", "color/text", { w: "fill" }),
          para("Connect your tools once. Brightwake keeps listening, and every Monday your team gets a short list of themes with the customers and revenue behind each one."),
          col([
            "Connect Zendesk, Intercom, Slack and the app stores in minutes",
            "Review the top themes and merge duplicates with one click",
            "Link themes to roadmap items and notify customers when they ship",
          ].map((t) => row([icon("check", { size: 20, color: V("color/success") }), para(t, "Body/Regular", "color/text")], { name: "Step", w: "fill", gap: 3, align: "start" })), { name: "Steps", w: "fill", gap: 3 }),
        ], { name: "Copy", w: "fill", gap: 5, align: "start" }),
      ], { name: "Split", w: "fill", gap: 16 }),
    ]),
    section("Testimonial", [
      text("“We used to argue about which customers mattered most. Now we open Brightwake, sort by revenue and the meeting is over in ten minutes.”", "Heading/H3", "color/text", { w: 880, align: "center" }),
      row([avatar("RD"), col([text("Renata Duarte", "Label/Regular", "color/text"), text("Head of Product, Orbital Freight", "Body/Small", "color/text-muted")], { gap: 0.5 })], { gap: 3 }),
    ], { align: "center", gap: 8, fill: V("color/surface") }),
    section("Results", [
      sectionTitle("Results", "Numbers our customers report after one quarter", null),
      grid(4, [
        inst("Stat", { props: { label: "Less time triaging", value: "11 h / week", delta: "per product manager" } }),
        inst("Stat", { props: { label: "Duplicate requests merged", value: "68%", delta: "in the first month" } }),
        inst("Stat", { props: { label: "Faster replies to customers", value: "3.4×", delta: "median across teams" } }),
        inst("Stat", { props: { label: "Churn from ignored requests", value: "-22%", delta: "year over year" } }),
      ], { name: "Stats", w: "fill", gap: 6 }),
    ], { align: "center" }),
    ctaBand("Your customers already told you what to build next", "Connect your first source in five minutes and see this week's top themes before lunch."),
    footer(),
  ];
}

const FAQ = [
  ["Can I try Brightwake before paying?", "Yes. Every plan starts with a 14-day trial of Pro, and you keep the Starter plan for free afterwards."],
  ["What counts as a seat?", "Anyone who reads or tags feedback. People who only receive the weekly digest are free."],
  ["Where is my data stored?", "In the region you choose when you sign up: Frankfurt or Virginia. Enterprise can pin both."],
  ["Do you train models on our feedback?", "No. Your data is used only to serve your workspace and is never shared with other customers."],
  ["Can we pay by invoice?", "Annual Pro and Enterprise plans can be paid by invoice with 30-day terms."],
  ["What happens if we cancel?", "You can export everything as CSV or JSON at any time, and we delete your workspace 30 days after cancellation."],
];
const COMPARE = [
  ["Inboxes", "1", "Unlimited", "Unlimited"],
  ["Seats", "2", "Unlimited", "Unlimited"],
  ["History", "30 days", "Unlimited", "Unlimited"],
  ["AI summaries and themes", "-", "yes", "yes"],
  ["Roadmap links and voting", "-", "yes", "yes"],
  ["SAML single sign-on", "-", "-", "yes"],
  ["Audit log", "-", "-", "yes"],
  ["Support", "Community", "Priority email", "Dedicated manager"],
];

function pricing() {
  const cell = (v, first) => (v === "yes" ? row([icon("check", { size: 18, color: V("color/success") })], { name: "Included" }) : v === "-" ? text("—", "Body/Small", "color/text-muted") : text(v, first ? "Label/Regular" : "Body/Small", first ? "color/text" : "color/text-muted"));
  return [
    header("nav-pricing"),
    section("Pricing header", [
      text("Pricing", "Overline", "color/brand-text"),
      text("Simple pricing that grows with your team", "Display", "color/text", { w: 900, align: "center" }),
      para("Start free, upgrade when feedback starts piling up. Every paid plan includes unlimited feedback sources.", "Body/Large", "color/text-muted", { w: 640, align: "center" }),
      row([inst("Tab", { variant: { state: "active" }, props: { label: "Monthly" } }), inst("Tab", { variant: { state: "inactive" }, props: { label: "Yearly, save 20%" } })], { name: "Billing period", gap: 1, pad: 1, radius: V("radius/lg"), fill: V("color/surface-muted") }),
    ], { align: "center", gap: 5, pad: [20, 24, 12, 24] }),
    section("Plans", [
      grid(3, ["starter", "pro", "enterprise"].map((plan) => inst("Pricing card", { variant: { plan } })), { name: "Plan grid", w: "fill", gap: 6 }),
    ], { pad: [0, 24, 20, 24] }),
    section("Compare plans", [
      sectionTitle("Compare", "Everything in each plan", null),
      col([
        grid(4, ["Feature", "Starter", "Pro", "Enterprise"].map((h) => text(h, "Label/Regular", "color/text")), { name: "Table header", w: "fill", gap: 4, pad: [3, 5], fill: V("color/surface-muted"), radius: V("radius/md") }),
        ...COMPARE.map((r) => grid(4, r.map((v, i) => cell(v, i === 0)), { name: "Table row", w: "fill", gap: 4, pad: [4, 5], stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] } })),
      ], { name: "Comparison table", w: "fill", tag: "table" }),
    ], { align: "center" }),
    section("FAQ", [
      sectionTitle("Questions", "Frequently asked questions", null),
      grid(2, FAQ.map(([q, a]) => col([text(q, "Heading/H4", "color/text", { w: "fill" }), para(a, "Body/Regular")], { name: "Question", gap: 2 })), { name: "Questions", w: "fill", gap: 10, rowGap: 8 }),
    ], { align: "center", fill: V("color/surface") }),
    ctaBand("Try every Pro feature free for 14 days", "No credit card, no sales call. Invite your team and connect a source in minutes."),
    footer(),
  ];
}

const POSTS = [
  ["Product", "Introducing the weekly digest for leadership", "A one-page summary of what customers asked for, what shipped and what is still open, every Monday at 8.", "Amara Osei", "AO", "Mar 18, 2027"],
  ["Guides", "How we cut our feedback backlog from 900 to zero", "A weekly triage ritual, three tags and one rule about duplicates. Here is the playbook.", "Jonah Lindqvist", "JL", "Mar 4, 2027"],
  ["Customer stories", "How Fernhall turned app reviews into their best quarter", "Their mobile team linked every one-star review to a theme and fixed the top three in six weeks.", "Priya Raman", "PR", "Feb 22, 2027"],
  ["Guides", "Writing release notes that customers actually read", "Lead with the problem you solved, name the people who asked, and keep it under 120 words.", "Amara Osei", "AO", "Feb 9, 2027"],
  ["Company", "Why we moved our data to two regions", "Customers in Europe asked for residency. Here is what it took and what we learned on the way.", "Teodor Varga", "TV", "Jan 27, 2027"],
  ["Product", "Themes now rank by revenue at stake", "Connect your billing tool and every theme shows the monthly revenue of the customers behind it.", "Jonah Lindqvist", "JL", "Jan 12, 2027"],
];
const postCard = ([category, title, excerpt, author, initials, date], i) => inst("Blog post card", { ref: `post-${i}`, props: { category, title, excerpt, author, initials, date } });

function blog() {
  const [cat, title, excerpt, author, initials, date] = POSTS[0];
  return [
    header("nav-blog"),
    section("Blog header", [
      text("The Brightwake blog", "Overline", "color/brand-text"),
      text("Notes on listening to customers", "Display", "color/text", { w: "fill" }),
      para("Product news, practical guides and stories from teams who turned feedback into their roadmap.", "Body/Large", "color/text-muted", { w: 680 }),
    ], { gap: 4, pad: [20, 24, 12, 24] }),
    section("Featured", [
      row([
        image(720, 400, GRADIENTS[2], { label: "Featured article cover" }),
        col([
          badge(cat, "brand"),
          text(title, "Heading/H1", "color/text", { w: "fill" }),
          para(excerpt, "Body/Large"),
          row([avatar(initials, "sm"), text(`${author} · ${date} · 6 min read`, "Body/Small", "color/text-muted")], { gap: 3 }),
          button("Read the article", "secondary", "md", { ref: "featured-cta" }),
        ], { name: "Copy", w: "fill", gap: 5, align: "start" }),
      ], { name: "Featured post", w: "fill", gap: 12, ref: "featured" }),
    ], { pad: [0, 24, 16, 24] }),
    section("Latest", [
      row(["All posts", "Product", "Guides", "Customer stories", "Company"].map((l, i) => inst("Tab", { variant: { state: i === 0 ? "active" : "inactive" }, props: { label: l } })), { name: "Categories", gap: 1, pad: 1, radius: V("radius/lg"), fill: V("color/surface-muted") }),
      grid(3, POSTS.map(postCard), { name: "Posts", w: "fill", gap: 8 }),
    ], { gap: 8, pad: [0, 24, 20, 24] }),
    section("Newsletter", [
      row([
        col([text("Get one useful email a month", "Heading/H2", "color/text", { w: "fill" }), para("The best guides and customer stories from the blog. No product announcements you did not ask for.")], { name: "Copy", w: "fill", gap: 3 }),
        row([inst("Input", { variant: { state: "default" }, props: { label: "Work email", value: "you@company.com", help: "Unsubscribe with one click, any time." } }), button("Subscribe")], { name: "Form", gap: 3, align: "center" }),
      ], { name: "Newsletter row", w: "fill", gap: 16, pad: 12, radius: V("radius/xl"), fill: V("color/brand-subtle") }),
    ], { pad: [0, 24, 20, 24] }),
    footer(),
  ];
}

function article() {
  const p = (t) => para(t, "Body/Large", "color/text");
  return [
    header("nav-blog"),
    col([
      row([icon("arrowLeft", { size: 18, color: V("color/brand-text") }), text("All articles", "Label/Regular", "color/brand-text")], { name: "Back link", gap: 2, ref: "back", tag: "a" }),
      badge("Guides", "brand"),
      text("How we cut our feedback backlog from 900 to zero", "Heading/H1", "color/text", { w: "fill" }),
      row([avatar("JL"), col([text("Jonah Lindqvist", "Label/Regular", "color/text"), text("Mar 4, 2027 · 7 min read", "Body/Small", "color/text-muted")], { gap: 0.5 })], { name: "Byline", gap: 3 }),
      image("fill", 420, GRADIENTS[0], { label: "Article cover" }),
      p("In January our shared feedback board had 912 open items. Nobody trusted it, so nobody read it, so it grew. This is how a team of four product managers emptied it in five weeks without hiring anyone."),
      text("Start with one ritual, not a process", "Heading/H3", "color/text", { w: "fill" }),
      p("We booked forty minutes every Tuesday. One person drives, everyone else watches. The only goal is to leave the meeting with fewer open items than we started with."),
      col([text("“If an item has not been touched in ninety days and has fewer than three customers behind it, we close it with a kind note.”", "Heading/H4", "color/text", { w: "fill" })], { name: "Pull quote", w: "fill", pad: [2, 6], stroke: { color: V("color/brand"), w: 3, align: "inside", sides: [0, 0, 0, 3] } }),
      text("Three tags are enough", "Heading/H3", "color/text", { w: "fill" }),
      p("Every item gets exactly one of: bug, gap or idea. Bugs go straight to engineering. Gaps are things competitors do that we do not. Ideas are everything else, and they wait for a theme to collect them."),
      p("By week five the board was at zero, and it has stayed under fifty since. The weekly meeting now takes fifteen minutes."),
      divider(),
      row([avatar("JL", "lg"), col([text("Jonah Lindqvist", "Heading/H4", "color/text"), para("Product lead at Brightwake. Previously ran support operations for a logistics company in Gothenburg.", "Body/Small")], { w: "fill", gap: 1 })], { name: "Author", w: "fill", gap: 4 }),
    ], { name: "Article", tag: "article", w: 760, gap: 6, pad: [16, 0], align: "start" }),
    section("Keep reading", [
      text("Keep reading", "Heading/H2", "color/text"),
      grid(3, [POSTS[0], POSTS[2], POSTS[3]].map((post, i) => postCard(post, i)), { name: "Posts", w: "fill", gap: 8 }),
    ], { gap: 8, fill: V("color/surface") }),
    footer(),
  ];
}

export function build(b, { system }) {
  const page = b.renamePage(b.firstPage, "Website", { bg: "#e9edf2" });
  components(b, system.page);
  const place = placer();
  const mk = (name, children, align = "stretch") => b.create([screen(place, name, W, "hug", children, { layout: { type: "flex", dir: "column", align } })], { page });
  const H = mk("Home", home());
  const P = mk("Pricing", pricing());
  const B = mk("Blog", blog());
  const A = mk("Article", article(), "center");
  const tr = { type: "dissolve", dur: 200, ease: "ease-out" };
  for (const r of [H, P, B, A]) {
    for (const [ref, to] of [["logo", H.root], ["nav-home", H.root], ["nav-pricing", P.root], ["nav-customers", B.root], ["nav-blog", B.root], ["nav-cta", P.root], ["band-cta", P.root]]) if (r.refs[ref] && r.root !== to) b.connect(r.refs[ref], to, tr);
    for (let i = 0; i < 6; i++) if (r.refs[`post-${i}`] && r.root !== A.root) b.connect(r.refs[`post-${i}`], A.root, tr);
  }
  b.connect(H.refs["hero-cta"], P.root, tr);
  b.connect(H.refs["hero-story"], A.root, tr);
  b.connect(B.refs["featured-cta"], A.root, tr);
  b.interaction(A.refs.back, { on: { type: "click" }, do: [{ act: "back" }] });
  b.flow(H.root, "Website");
}
