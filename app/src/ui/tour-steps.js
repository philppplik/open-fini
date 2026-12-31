// Tour definitions (pure data). `target` is a CSS selector for the real UI the coach mark points at.
// `when`: "doc" = only when a document is open, "nodoc" = only while nothing is open. Steps whose target is not on screen
// are skipped. tests/ui/tour-steps.test.js checks the structure; the selectors are verified in the browser.

export const PLACEMENTS = ["top", "bottom", "left", "right", "center"];

export const TOURS = {
  welcome: {
    title: "Welcome to OpenFini",
    steps: [
      { id: "brand", target: ".of-brand", placement: "bottom", title: "Welcome to OpenFini", body: "A lightweight creative suite that runs on your device. This one-minute tour shows where things are. Use the arrow keys to move and Esc to leave." },
      { id: "studios", target: ".of-studios", placement: "bottom", title: "A studio for every kind of work", body: "Here you have {studios}. Each one brings its own tools and panels. Alt+1, Alt+2 and so on open them in the order you see here; More holds the rest." },
      { id: "start", target: ".of-bare div", placement: "top", when: "nodoc", title: "Start something", body: "The welcome window has templates, empty documents and your recent files. The OpenFini menu above opens it at any time. You can also drop a file anywhere on the window." },
      { id: "toolbox", target: ".of-toolbox", placement: "right", when: "doc", title: "Tools", body: "Pick a tool here, or press its letter. A small triangle marks a group of related tools: press and hold, or right-click, to see them." },
      { id: "canvas", target: ".of-canvasarea", placement: "center", when: "doc", title: "The canvas", body: "Scroll to pan, Ctrl+scroll to zoom, hold Space to drag. Right-click an object for a menu of what you can do with it." },
      { id: "panels", target: ".of-dock", placement: "left", when: "doc", title: "Panels", body: "Layers, color, history and more for the studio you are in. The tabs at the top of each area switch panels." },
      { id: "export", target: ".of-export-btn", placement: "bottom", title: "Export", body: "Save the page, a selection, slices or a whole website as PNG, JPEG, WebP, SVG, PDF and more." },
      { id: "vibe", target: ".of-studio[data-studio=\"vibe\"]", placement: "bottom", title: "Vibe Studio", body: "Describe what you want and the assistant builds it with the same tools you have. It is off until you turn on AI features and add your own connection; nothing is sent anywhere before that." },
      { id: "palette", target: ".of-menubar", placement: "bottom", title: "Find anything", body: "Press Ctrl+K (Cmd+K on macOS) or F1 to search every command. Shift+F1 turns on What's this?, then click anything to learn what it does." },
      { id: "settings", target: ".of-brand", placement: "bottom", title: "Make it yours", body: "Open the OpenFini menu, then Settings, for color themes, accent colors, density, accessibility options and more. You can repeat this tour from Help, Take the tour." },
    ],
  },
  vector: {
    title: "Vector studio",
    steps: [
      { id: "tools", target: ".of-toolbox", placement: "right", title: "Draw with shapes and paths", body: "Rectangle, ellipse, polygon and star make shapes. The Pen draws curves point by point; the Node tool reshapes them afterwards." },
      { id: "context", target: ".of-contextbar", placement: "bottom", title: "Options follow your selection", body: "This bar shows the options of the active tool or of what you selected: size, position, alignment and more." },
      { id: "canvas", target: ".of-canvasarea", placement: "center", title: "Everything stays sharp", body: "Vector artwork scales to any size. Drag to move, use the handles to resize and rotate, hold Shift to constrain." },
      { id: "panels", target: ".of-dock", placement: "left", title: "Appearance and layers", body: "Set fills, strokes, effects and text here. The Layers panel below lists every object; drag to reorder." },
    ],
  },
  pixel: {
    title: "Pixel studio",
    steps: [
      { id: "tools", target: ".of-toolbox", placement: "right", title: "Select, paint and retouch", body: "Selection tools, brush, eraser, clone and healing tools, dodge and burn. Press B for the brush; [ and ] change its size." },
      { id: "colors", target: ".of-chips", placement: "right", title: "Foreground and background", body: "Click a chip to choose a color. X swaps them, D resets to black and white." },
      { id: "panels", target: ".of-dock", placement: "left", title: "Adjust without destroying", body: "Adjustments are layers: change or remove them any time. The Brush panel tunes your paint tools." },
      { id: "layers", target: ".of-dock__area:last-child", placement: "left", title: "Layers, masks and history", body: "Add pixel layers and masks here. History lets you step back to any earlier state." },
    ],
  },
  layout: {
    title: "Layout studio",
    steps: [
      { id: "tools", target: ".of-toolbox", placement: "right", title: "Frames for text and pictures", body: "Text frames hold body copy and can be linked so text flows from one to the next. Image frames crop pictures without changing them." },
      { id: "canvas", target: ".of-canvasarea", placement: "center", title: "Pages", body: "Work on one or many pages. Rulers and guides help align things; hold Space to pan." },
      { id: "pages", target: ".of-dock", placement: "left", title: "Pages, layers and styles", body: "Master pages repeat on every page, and text styles update every place they are used." },
    ],
  },
  code: {
    title: "Code studio",
    steps: [
      { id: "side", target: ".of-dockhost--left", placement: "right", title: "Your project", body: "Files, elements to drag into the page, the page outline and assets. Ctrl+P jumps to any file." },
      { id: "editor", target: ".of-split__code", placement: "right", title: "The code", body: "HTML, CSS and JavaScript with completion and problem checking. Switch between Design, Split and Code views in the toolbar." },
      { id: "preview", target: ".of-split__preview", placement: "left", title: "Live preview you can edit", body: "Click an element to select it, drag to move it, and edit its style in the panel at the right. Changes are written back to your code." },
      { id: "style", target: ".of-dock", placement: "left", title: "Style and settings", body: "CSS properties of the selected element, grouped by topic, plus its attributes." },
    ],
  },
  vibe: {
    title: "Vibe Studio",
    steps: [
      { id: "chat", target: ".of-vibe", placement: "center", title: "Describe it, then refine it", body: "Tell the assistant what to build or change. It works in your open document with the same tools you have, and every run can be undone." },
      { id: "side", target: ".of-dock", placement: "left", title: "Canvas and Activity", body: "Canvas shows the document live with its layers and what the AI touched; Activity lists every step with undo. Models, tools, skills and knowledge live in Settings ▸ Artificial intelligence." },
    ],
  },
  office: {
    title: "Office Studio",
    steps: [
      { id: "kinds", target: ".of-suite__kinds", placement: "bottom", title: "One place for office files", body: "Documents, spreadsheets, presentations and whiteboards. Start from a template or open Word, Excel and PowerPoint files." },
      { id: "work", target: ".of-officearea", placement: "center", title: "Your file", body: "Write, calculate or draw right here. The menus and the bar at the top change with the kind of file." },
    ],
  },
  scene: {
    title: "Scene Studio",
    steps: [
      { id: "bin", target: ".of-scene-bin", placement: "right", title: "Media and effects", body: "Bring in videos, pictures and sound, or add titles and shapes. Drag them onto the timeline." },
      { id: "view", target: ".of-scene-view", placement: "bottom", title: "The picture", body: "Shows the film at the playhead. Press Space to play, and drag objects to place them." },
      { id: "timeline", target: ".of-scene-tl", placement: "top", title: "The timeline", body: "Every clip has its place in time. Drag a clip to move it, drag its ends to trim it." },
      { id: "inspector", target: ".of-scene-insp", placement: "left", title: "Properties and keyframes", body: "Change the selected clip here: position, size, speed, effects, and how they move over time." },
    ],
  },
  proto: {
    title: "Proto Studio",
    steps: [
      { id: "layers", target: ".of-proto-layers", placement: "right", title: "Pages and layers", body: "Every frame is one screen of your app or website. Its parts are listed here, from front to back." },
      { id: "canvas", target: ".of-proto__canvas", placement: "center", title: "The canvas", body: "Draw frames and shapes, write text, and put screens next to each other. Scroll to pan, Ctrl+scroll to zoom." },
      { id: "inspector", target: ".of-proto-inspector", placement: "left", title: "Design, connect, hand over", body: "Set size, color and spacing, connect screens so that a click leads somewhere, and read the finished CSS." },
    ],
  },
  world: {
    title: "World Studio",
    steps: [
      { id: "view", target: ".of-world", placement: "center", title: "Your 3D scene", body: "Drag to look around, scroll to move closer. Click an object to select it; the handles move, turn and scale it." },
      { id: "outliner", target: ".of-world-outliner", placement: "right", title: "Everything in the scene", body: "All objects, lights and cameras. Click a name to select it, the eye hides it." },
      { id: "properties", target: ".of-dock", placement: "left", title: "Shape and material", body: "Exact position, material, light and modifiers of the selected object, and the sky around the scene." },
    ],
  },
};

TOURS.sound = {
  title: "Sound Studio",
  steps: [
    { id: "tracks", target: ".of-sound-tracks", placement: "right", title: "Tracks", body: "Every voice, instrument or recording has a track of its own, with its volume beside the name." },
    { id: "arrange", target: ".of-sound-arrange", placement: "center", title: "The arrangement", body: "Sounds lie here in time, from left to right. Drag a clip to move it." },
    { id: "transport", target: ".of-sound-transport", placement: "bottom", title: "Play and stop", body: "Start, stop and repeat here, and see where you are in the piece." },
  ],
};

/** What is the same everywhere and is asked first: taking back, and seeing more or less. Steps that a studio does not show are skipped. */
const EVERYWHERE = [
  { id: "undo", target: "[data-cmd=\"edit.undo\"]", placement: "bottom", title: "Take it back", body: "Undo takes back your last step, also many in a row. So try things out: nothing is lost. Ctrl+Z does the same." },
  { id: "zoom", target: ".of-status__zoom", placement: "top", title: "Closer and farther", body: "Plus and minus change only how large you see your work, never the work itself. A click on the number fits all of it into the window." },
];
for (const [key, tour] of Object.entries(TOURS)) if (key !== "welcome" && key !== "vibe") tour.steps.push(...EVERYWHERE.map((s) => ({ ...s })));

/** Structural problems of a tour table (empty array = valid). */
export function validateTours(tours) {
  const errors = [];
  for (const [key, tour] of Object.entries(tours)) {
    if (!tour.title) errors.push(`${key}: missing title`);
    if (!Array.isArray(tour.steps) || !tour.steps.length) errors.push(`${key}: no steps`);
    const ids = new Set();
    for (const s of tour.steps || []) {
      const at = `${key}/${s.id}`;
      if (!s.id || ids.has(s.id)) errors.push(`${at}: id missing or duplicate`);
      ids.add(s.id);
      if (!s.title || s.title.length > 60) errors.push(`${at}: title missing or too long`);
      if (!s.body || s.body.length > 320) errors.push(`${at}: body missing or too long`);
      if (!s.target || typeof s.target !== "string") errors.push(`${at}: target selector missing`);
      if (!PLACEMENTS.includes(s.placement)) errors.push(`${at}: bad placement`);
      if (s.when && !["doc", "nodoc"].includes(s.when)) errors.push(`${at}: bad "when"`);
    }
  }
  return errors;
}
