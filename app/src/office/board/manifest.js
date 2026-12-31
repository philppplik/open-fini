// Manifest of the Whiteboard app (Office Suite kind "board", docs/office-board.md): plain data for the launcher, file
// routing and the Vibe prompt. The implementation (office/board/app.js) loads on first use.
export const BOARD_APP = {
  kind: "board",
  label: "Whiteboard",
  icon: "easel",
  blurb: "Sketches, sticky notes, diagrams and notebooks: Excalidraw, tldraw",
  order: 40,
  formats: [
    { id: "excalidraw", label: "Excalidraw drawing", ext: ["excalidraw"], mime: "application/vnd.excalidraw+json", read: true, write: true, lossy: true },
    { id: "tldraw", label: "tldraw drawing", ext: ["tldraw"], mime: "application/vnd.tldraw+json", read: true, write: true, lossy: true },
    { id: "png", label: "PNG image (current page)", ext: ["png"], mime: "image/png", write: true },
    { id: "svg", label: "SVG image (current page)", ext: ["svg"], mime: "image/svg+xml", write: true },
    { id: "pdf", label: "PDF (all pages)", ext: ["pdf"], mime: "application/pdf", write: true },
  ],
  templates: [
    { id: "blank", label: "Blank whiteboard", description: "An empty infinite canvas", icon: "easel", category: "Basic" },
    { id: "brainstorm", label: "Brainstorm", description: "A topic in the middle with sticky notes around it", icon: "lightbulb", category: "Business", for: ["plan"], words: "ideen ideensammlung mindmap notizzettel ideas sticky notes" },
    { id: "kanban", label: "Kanban board", description: "To do, doing and done columns with notes", icon: "layout-three-columns", category: "Business", for: ["plan"], words: "aufgaben tafel scrum to-do tasks agile" },
    { id: "flowchart", label: "Flowchart", description: "Start, steps, a decision and connected arrows", icon: "diagram-3", category: "Business", for: ["plan"], words: "ablauf ablaufdiagramm prozess schema process diagram" },
    { id: "notebook", label: "Notebook", description: "Pages with lined and squared paper for handwriting", icon: "journal-text", category: "Personal", for: ["teach", "plan"], words: "notizbuch heft mitschrift handschrift notes stift" },
    // explanations that write themselves (explain/samples.js)
    { id: "explain-symmetry", label: "Symmetry of a rectangle", description: "Fold it twice and see what matches", icon: "mortarboard", category: "Explanations", labs: "labsExplain", for: ["teach"], words: "mathe symmetrie rechteck geometrie math school" },
    { id: "explain-fractions", label: "Adding fractions", description: "One half plus one quarter", icon: "mortarboard", category: "Explanations", labs: "labsExplain", for: ["teach"], words: "mathe brüche bruchrechnen math school" },
    { id: "explain-pythagoras", label: "Theorem of Pythagoras", description: "Three squares on one triangle", icon: "mortarboard", category: "Explanations", labs: "labsExplain", for: ["teach"], words: "mathe satz des pythagoras dreieck geometrie math" },
    { id: "explain-water", label: "Water cycle", description: "Where rain comes from and goes", icon: "mortarboard", category: "Explanations", labs: "labsExplain", for: ["teach"], words: "wasserkreislauf regen sachunterricht erdkunde rain science" },
    { id: "explain-photosynthesis", label: "Photosynthesis", description: "How plants make sugar from light", icon: "mortarboard", category: "Explanations", labs: "labsExplain", for: ["teach"], words: "photosynthese pflanzen biologie zucker biology plants" },
    { id: "explain-market", label: "Supply and demand", description: "How a price comes about", icon: "mortarboard", category: "Explanations", labs: "labsExplain", for: ["teach"], words: "angebot und nachfrage preis wirtschaft economy market" },
    { id: "explain-circuit", label: "Simple circuit", description: "Why the lamp lights up", icon: "mortarboard", category: "Explanations", labs: "labsExplain", for: ["teach"], words: "stromkreis physik lampe elektrik physics electricity" },
  ],
  aiNote: "The active Office document is a whiteboard (infinite canvas, pages, shapes, sticky notes, text, connectors, freehand ink). Read it with board_describe (element ids, positions, texts, connections) before editing; add content with board_add_shape, board_add_sticky, board_add_text and board_add_connector, change or remove elements with board_update and board_delete, tidy up with board_arrange. Native objects: board_add_table, board_add_chart, board_add_plot (coordinate systems with function graphs), board_add_math (TeX formulas), board_add_diagram (mind maps, trees, timelines, cycles, matrices), board_add_subboard (pages opened from a card) and board_draw. To explain or teach something step by step, use board_explain when it is listed (skill explain-on-board). Comments: board_list_comments (with the element or point each thread points at) and board_add_comment; reply_comment and resolve_comment answer and close them. Coordinates are canvas pixels, y grows downward (board_add_plot uses math coordinates inside its box). Every call is one undoable step.",
  load: () => import("./app.js"),
};
