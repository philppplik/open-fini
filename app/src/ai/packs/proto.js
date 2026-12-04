// Lazy skill pack: Proto Studio skills (`proto-*`, docs/concepts/proto-studio.md §7, task T11). Loaded by
// packs/index.js only when one is used. SKILL.md strings parsed with parseSkill(); keep each small. No backticks inside
// the markdown. "Prototype a flow" came with the interaction tools (T9); the app, rebrand, responsive, components,
// accessibility, copy and critique skills with the design-level tools (proto/ai-design.js).

const fm = (name, description, tools, when) => `---
name: proto-${name}
description: ${description}
version: 1.0.0
tags: [proto]
allowed-tools: ${tools}
when-to-use: ${when}
---`;

const READ = "proto_describe, proto_screenshot, proto_lint, proto_fix";

export const PROTO_SKILLS = [
  `${fm("screen-from-brief", "Design an app or web screen in the Proto Studio from a short brief, with auto layout, variables and a lint pass.", `${READ}, proto_new, proto_create, proto_update, proto_variables, proto_content, proto_rename, proto_responsive`, "design a screen, login screen, dashboard, landing page, settings page, onboarding, app ui")}
# Design a screen from a brief

1. proto_describe. Reuse what exists: components (instances instead of copies), variables (bind colors and spacing), styles. If there are no variables and the brief names brand colors, create a collection first (proto_variables action collection, then create).
2. Decide the frame: phone 390 wide, tablet 834, desktop 1440. One proto_create call builds the whole screen as one nested spec: a top-level frame with layout column and pad, sections as nested frames (rows and columns), text with real copy, buttons as rows with pad and justify center.
3. Sizing: sections w "fill"; text that should wrap w "fill"; buttons and inputs at least 44 px high; gaps and padding in 4 px steps (8, 12, 16, 24, 32).
4. Look: proto_screenshot of the frame. Fix what looks wrong with proto_update (dotted paths for single fields) instead of rebuilding.
5. proto_content for realistic names, prices and dates; proto_rename for semantic names and tags.
6. proto_responsive for the target widths; proto_lint, then proto_fix for the safe fixes; screenshot again.

Report the frame id, what you built and what you left open.`,

  `${fm("screen-from-screenshot", "Turn an attached screenshot or picture into an editable Proto design with auto layout, and compare it with the reference.", `${READ}, proto_from_screenshot, proto_create, proto_update, proto_move, proto_variables, proto_copy, proto_extract_components`, "screenshot to design, rebuild this screen, copy this ui, image to design, recreate from picture")}
# Screenshot to editable design

1. Look at the attached image yourself first: regions (header, content, list, tab bar), repeated items, font sizes, colors.
2. proto_from_screenshot (pass width, for example 390 for a 3x phone capture). It places a locked reference layer, a frame to build into, the dominant colors, recognized text and, in the app, a skeleton: one row per horizontal band of the picture with its blocks (text, boxes and buttons, images) at rough sizes and colors.
3. Start from the skeleton: build true creates it in the frame, or pass its children to proto_create with parent = the frame id after correcting what you see differently (merge or split rows, real text, columns instead of rows, components from the design system). Without a skeleton build one nested spec yourself: auto layout everywhere, real text, the hint colors.
4. Name the sections, replace placeholder texts (proto_copy list, then set) and turn repeated items into a component with proto_extract_components.
5. Compare: proto_screenshot with id = the frame and compare = the reference id. Correct sizes, gaps and colors with proto_update; repeat until the layout matches (the pixel difference is a hint, not a goal).
6. Delete the reference layer when the user is happy (proto_delete), proto_lint and proto_fix.

Never leave the design as one flat image; every text must be a text layer.`,

  `${fm("component-variants", "Build a reusable component with variants and properties in the Proto Studio (button, input, card, tab).", `${READ}, proto_create, proto_component, proto_update, proto_styles`, "component, variants, button states, design system component, reusable, instance")}
# Build a component with variants

1. Build the base once with proto_create: a row or column frame with auto layout, hug sizes, real text, bound colors.
2. proto_component action create (the frame becomes a component). Name the variants as "size=md, state=default".
3. For each other variant: proto_duplicate the component, change it with proto_update, rename it ("size=md, state=hover"), then proto_component action combine with all of them: the names become variant properties.
4. Properties: defineProp for text (label), bool (show icon), swap (icon) and slot (content); bindProp connects a property to a layer field (text, visible, of).
5. Use it: proto_component action instance with variant and props; set and swap change instances later.
6. proto_describe shows the set with its axes; proto_screenshot of the set to check every variant.`,

  `${fm("tokens-dark-mode", "Set up design tokens (variables and styles) with light and dark modes in the Proto Studio, bind the design to them and export them.", `${READ}, proto_variables, proto_styles, proto_tokens, proto_search, proto_update`, "design tokens, dark mode, theme, color variables, spacing scale, dtcg, brand themes")}
# Tokens and dark mode

1. proto_variables action collection name "Color" modes ["Light", "Dark"]; create items with values per mode: color/bg, color/surface, color/text, color/muted, color/primary, color/on-primary, color/border.
2. A second collection "Spacing" (one mode) with number items space/1 … space/8 (4, 8, 12, 16, 24, 32, 48, 64) and scopes gap and padding; radius/sm, radius/md.
3. Text styles with proto_styles create kind text (body, label, title, heading).
4. Bind: proto_search unbound color, then proto_update with bind, or proto_lint rules unbound-color and unbound-spacing followed by proto_fix (it binds values that equal a variable).
5. Dark mode: proto_variables action setMode on a frame (or the page) with coll Color and mode Dark; proto_screenshot both modes.
6. Export with proto_tokens action export (dtcg, css, tailwind or swift); import a DTCG file with proto_tokens action import.`,

  `${fm("handoff", "Prepare a Proto design for developer handoff: names, tags, tokens, components and a clean lint report.", `${READ}, proto_rename, proto_search, proto_update, proto_tokens, proto_responsive, proto_to_code`, "handoff, prepare for developers, clean up design, ready for code, spec, export code, react, swiftui")}
# Prepare for handoff

1. proto_lint for the whole design; proto_fix the safe issues; list what still needs a decision.
2. proto_rename for semantic names and tags (button, nav, header, h1, p) so code export reads well.
3. No literal colors where tokens exist: proto_search unbound color; bind them.
4. proto_responsive for each screen at the breakpoints; fix overflow with fill sizes and wrapping.
5. proto_tokens export (dtcg); proto_to_code in the format the team uses (html, react, react-tailwind, tailwind, swiftui) and read its notes.
6. Summarize: screens, components with their variants, tokens, open issues.`,

  `${fm("design-audit", "Audit a Proto design system: contrast, touch targets, token use, detached copies, unused tokens and naming, with a prioritized fix list.", `${READ}, proto_search, proto_get_node`, "audit, review design, design system audit, accessibility check, consistency check")}
# Design system audit

1. proto_describe for the structure; proto_lint (all rules) for the facts.
2. Group the findings: accessibility (contrast, touch-target, overflow-text), consistency (unbound-color, unbound-spacing, off-grid, detached-style), components (detached-instance, inactive-override), hygiene (naming, empty-frame, unused-token).
3. Look at the worst screens with proto_screenshot.
4. Report a prioritized list (errors first) with issue ids; apply fixes only after the user agrees, with proto_fix and the ids (structural fixes run only when named).`,

  `${fm("prototype-flow", "Prototype a flow in the Proto Studio: connect screens with clicks and transitions, overlays, interactive component states and variables, and a flow starting point to play.", `${READ}, proto_interaction, proto_create, proto_update, proto_component, proto_variables`, "prototype, clickable prototype, flow, user flow, connect screens, interactions, smart animate, overlay, onboarding flow, checkout flow")}
# Prototype a flow

1. proto_describe and proto_interaction action list: which frames exist, which interactions and flows are there already. Screens of a flow are top-level frames on one page.
2. Missing screens: build them first (proto-screen-from-brief). Give the layers that should match between screens the same names (a card, a header, a button), so smart animate can move them.
3. Connect: proto_interaction connect from = the button or row, to = the next frame, transition { type: "smart", dur: 300, ease: "ease-out" } for screens that share layers, push or moveIn with a dir for drill-down, dissolve otherwise. Back buttons: add with { on: { type: "click" }, do: [{ act: "back" }] }.
4. Overlays (menus, dialogs, sheets): openOverlay with pos (center, bottom for sheets) and dim; a close button gets closeOverlay; key Escape closes too.
5. States: hover and pressed looks as variants of a component (proto_component), then on the variant { on: { type: "hover" }, do: [{ act: "variant", set: { state: "hover" }, tr: { type: "smart", dur: 150 } }] } so every instance reacts. Toggles and counters: a variable (proto_variables) with set and if actions; bind the visible field or a text to it.
6. Timed screens (splash): { on: { type: "afterDelay", ms: 1500 }, do: [{ act: "navigate", to: "Home" }] } on the frame.
7. proto_interaction addFlow with start = the first screen and a name; list again and check that every screen of the flow is reached and no target is missing.

Tell the user to press Ctrl+Alt+Enter (Prototype ▸ Preview) to play it, and which flow to pick.`,

  `${fm("app-from-brief", "Generate a whole multi-screen app or website in the Proto Studio from a brief: a design system first, then screens built from its components, flows, and accessibility and critique passes.", `${READ}, proto_new, proto_template, proto_design_system, proto_app, proto_create, proto_update, proto_copy, proto_a11y, proto_critique, proto_interaction, proto_responsive_variant`, "design an app, build a website, several screens, whole app, product design, app from brief, mvp design, onboarding and dashboard")}
# App from a brief

1. proto_describe. No design open: proto_new, or proto_template list and create when a template is close to the brief (then adapt it instead of starting over).
2. Design system first: proto_design_system with the brand color, neutral, fonts and radius the brief suggests (only the components it needs). It makes color variables with Light and Dark modes, spacing and radius tokens, text and effect styles and components with variants. Read its result for the component and variable names.
3. Plan the screens (3 to 8): name, device, purpose, main content, the action that leads to the next screen.
4. proto_app with all screens in one call: each spec uses auto layout, instances of the components (Button with variant and props label, Input, Card, List item, Nav item, Stat), text with text styles, colors bound to variables (color/bg, color/text, color/brand), spacing in 4 px steps. links connect the call-to-action refs to the next screens; the flow starts at the first screen.
5. Look at each screen with proto_screenshot; fix with proto_update. Real copy: proto_copy list, then set.
6. Checks: proto_lint and proto_fix, proto_a11y with fix, proto_critique (write the critique, then apply the top fixes). Desktop screens: proto_responsive_variant for tablet and phone.
7. Report the screens with ids, the flow name (Prototype > Preview plays it) and open questions.`,

  `${fm("rebrand", "Rebrand or restyle a Proto design through its tokens: brand color, neutrals, fonts, radius, brand collections and light or dark modes.", `${READ}, proto_restyle, proto_variables, proto_styles, proto_search, proto_update, proto_a11y`, "rebrand, new brand color, change colors, change font, theme, white label, brand variant, dark mode, rounder corners")}
# Rebrand

1. proto_describe: the color collection and its modes, text styles, radius variables. Literal colors do not follow a rebrand: find them with proto_search unbound color and bind them first (proto_lint rules unbound-color, then proto_fix).
2. One brand: proto_restyle brand (recomputes brand, hover, subtle, text on brand and focus in light and dark), neutral for the grays, font and headingFont, radius.
3. Several brands side by side: proto_restyle brandName "Brand B" with brand (an extending collection that overrides the base values) and apply with the frames that show it.
4. Light and dark: proto_restyle modes [{ id: frame, mode: "Dark" }].
5. proto_screenshot before and after; proto_a11y rules contrast (a new brand can fail contrast); report what changed.`,

  `${fm("responsive-variants", "Make tablet and phone versions of a desktop Proto screen that export as one responsive page.", `${READ}, proto_responsive_variant, proto_responsive, proto_update, proto_move, proto_to_code`, "responsive, mobile version, tablet version, breakpoints, adapt to phone, smaller screens")}
# Responsive variants

1. The desktop screen should use auto layout with fill and hug sizes; proto_responsive shows what overflows at other widths.
2. proto_responsive_variant id = the screen (targets tablet and phone). The copies keep the name, so code export merges them into one page with media queries.
3. Read changes and overflow per variant; fix what remains with proto_update (fill widths, wrap, column direction, smaller text styles) and look with proto_screenshot.
4. Keep layer names equal between the variants (export matches layers by name); hide what the phone does not need (visible false) instead of deleting it.
5. proto_to_code html to check the media queries.`,

  `${fm("extract-components", "Find repeated structures in a Proto design and turn them into a component with instances and text properties.", `${READ}, proto_extract_components, proto_component, proto_search, proto_update`, "make components, extract component, repeated cards, deduplicate, componentize, reuse")}
# Extract components

1. proto_extract_components dryRun for the frame or page: candidates with count, name and texts.
2. Pick the candidates that are really the same thing (cards, list rows, tags) and name them; run it with candidates and name.
3. The first copy became the component (texts are text properties), the others instances with their texts as values and other differences as overrides.
4. Add variants or properties with proto_component (defineProp, bindProp, combine); proto_screenshot to check nothing moved.`,

  `${fm("accessibility", "Check and fix accessibility of a Proto design: contrast, touch targets, alternative text, accessible names, headings and small text.", `${READ}, proto_a11y, proto_update, proto_copy, proto_variables`, "accessibility, a11y, wcag, contrast, screen reader, touch targets, alt text, accessible design")}
# Accessibility

1. proto_a11y for the screens (audit only). Group: contrast, touch-target, alt-text, icon-button-name, heading, small-text.
2. proto_a11y with fix true applies the fixes in one step: contrast prefers a passing color variable; targets get a 44 px minimum (minTarget 24 for the WCAG 2.2 minimum); names come from layer and icon names.
3. What needs judgment: alt text that says what the image shows (proto_update alt), labels for icon buttons that say what they do (a11y label), headings that make an outline.
4. proto_a11y again and proto_lint rules contrast; report what remains.`,

  `${fm("copywriting", "Write and replace the copy of a Proto design: headings, buttons, labels and body text, replacing placeholders in one step.", `${READ}, proto_copy, proto_content`, "copywriting, write copy, replace lorem ipsum, ux writing, microcopy, button labels, rewrite texts")}
# Copywriting

1. proto_copy list for the screens: every text and text property with its role and a placeholder flag.
2. Write copy per role: headings short and concrete, buttons a verb (Start free trial), labels a noun, body one idea per sentence; keep roughly the length so the layout holds.
3. proto_copy set with all texts at once (ids from the list).
4. Data-like texts (names, prices, dates): proto_content. proto_screenshot to check wrapping and cut-off text.`,

  `${fm("critique", "Critique a Proto design with pictures, measured facts and a rubric, then propose and apply concrete fixes.", `${READ}, proto_critique, proto_a11y, proto_extract_components, proto_update, proto_search`, "critique, design review, feedback on design, what can be improved, review this screen, ux review")}
# Design critique

1. proto_critique for the screens: pictures plus facts (type scale, colors, literal values, spacing off the scale, alignment, contrast, repeats, hierarchy, density) and the rubric.
2. Write the critique along the rubric: three strengths; the three most important problems with layer ids and why they matter; the fix for each with the tool and values.
3. Apply fixes only when the user agrees (proto_update, proto_extract_components, proto_a11y fix, proto_restyle); then proto_critique again to compare.`,
];
