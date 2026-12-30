// Manifest of the Presentation app (Office Suite kind "slides"): plain data for the launcher, file routing and the
// Vibe prompt. The implementation (office/slides/app.js) loads on first use. Guide: docs/office-slides.md.
// Legacy .ppt is deliberately not listed: it keeps the "convert first" guidance dialog.
export const SLIDES_APP = {
  kind: "slides",
  label: "Presentation",
  icon: "easel",
  blurb: "Slide decks to present: PowerPoint, OpenDocument, PDF",
  order: 30,
  formats: [
    { id: "pptx", label: "PowerPoint presentation", ext: ["pptx", "ppsx"], mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", read: true, write: true, lossy: true },
    { id: "potx", label: "PowerPoint template", ext: ["potx"], read: true, template: true },
    { id: "odp", label: "OpenDocument presentation", ext: ["odp"], mime: "application/vnd.oasis.opendocument.presentation", read: true, write: true, lossy: true },
    { id: "fodp", label: "Flat OpenDocument presentation", ext: ["fodp"], read: true },
    { id: "otp", label: "OpenDocument presentation template", ext: ["otp"], read: true, template: true },
    { id: "pdf", label: "PDF", ext: ["pdf"], mime: "application/pdf", write: true },
    { id: "png", label: "PNG images (one per slide, zipped)", ext: ["zip"], mime: "application/zip", write: true },
  ],
  templates: [
    { id: "blank", label: "Blank presentation", description: "One title slide", icon: "easel", category: "Basic" },
    { id: "pitch", label: "Pitch deck", description: "Problem, solution, market, model, traction, team and the ask", icon: "lightbulb", category: "Business", for: ["talks", "promote"], words: "präsentation startup investor gründung geschäftsidee" },
    { id: "report", label: "Report", description: "Summary, results, highlights, a numbers table and next steps", icon: "bar-chart", category: "Business", for: ["talks"], words: "präsentation bericht zahlen quartal ergebnisse results" },
    { id: "lesson", label: "Lesson", description: "Goals, warm-up, key idea, practice and summary on a warm design", icon: "mortarboard", category: "Education", for: ["teach", "talks"], words: "unterricht schule stunde lehrer referat school class" },
    { id: "project", label: "Project update", description: "Status, done and next, a chart, risks and decisions", icon: "kanban", category: "Business", for: ["talks", "plan"], words: "präsentation projektstand status fortschritt bericht" },
    { id: "roadmap", label: "Roadmap", description: "A quarterly timeline, now and next, and what is out of scope", icon: "signpost-split", category: "Business", for: ["plan", "talks"], words: "fahrplan zeitplan quartal ziele timeline planung" },
    { id: "portfolio", label: "Portfolio", description: "About me, project case studies and contact on a framed paper design", icon: "person-badge", category: "Personal", for: ["job", "talks"], words: "mappe arbeiten referenzen bewerbung work" },

  ],
  aiNote: "The active Office document is a presentation (slides with placeholders, text boxes, shapes, images, tables and charts; speaker notes per slide; a slide master with footer, slide numbers and editable layouts). Read it with slides_describe before editing; use the slides_ tools (slides_add_slide, slides_set_text, slides_format_text, slides_add_shape, slides_add_image, slides_insert_chart, slides_apply_layout, slides_apply_theme, slides_apply_design, slides_set_footer, slides_edit_master, slides_edit_layout, slides_reorder, slides_set_notes, slides_delete). Slides are numbered from 1. Every call is one undoable step.",

  load: () => import("./app.js"),
};
