// "What's new" highlights, written by hand per release (static content: nothing is parsed from the changelog at runtime).
// Newest first. Keep each list to a handful of user-facing highlights.

export const WHATS_NEW = [
  {
    version: "1.4.0-beta.3",
    title: "Longer jobs for the assistant, first beats, agents in every studio",
    items: [
      { icon: "stars", title: "The assistant works through long jobs", text: "Vibe keeps a list of what must be true at the end, checks its work, asks when a wrong guess would cost much, and can be continued later. You always see what it does, and you can write while it works." },
      { icon: "music-note-beamed", title: "First beats in the Sound Studio (Labs)", text: "Play pads, fill the step grid, choose from ten kits and sixty patterns, turn a beat into a song and export it as WAV. This is an early preview: turn it on in Settings ▸ Labs." },
      { icon: "translate", title: "German everywhere", text: "Thousands of texts that had stayed English are translated, and new pages, sheets and layers are named in your language." },
      { icon: "diagram-3", title: "Agents work in every studio", text: "Connect Claude Code, Cursor or Codex. You decide how freely each one works, see every change, and can undo, pause or block it." },
      { icon: "mic", title: "Talk to OpenFini", text: "Press Talk and say “make the headline bigger” or “undo that”. The microphone is off until you press it." },
      { icon: "puzzle", title: "Eleven new extensions", text: "QR codes, calendars, business cards, boxes, app icons, social media sizes, mockups and more, with a clearer extension manager." },
      { icon: "table", title: "Tables and charts in Document", text: "Adjust rows, columns and borders directly at the table, insert charts, and keep reading while comments scroll with the page." },
      { icon: "film", title: "3D scenes in films (Labs)", text: "Send a scene from World to Scene as a clip that stays linked, or render it as a video or picture while you keep working." },
    ],
  },
  {
    version: "1.4.0-beta.2",
    title: "Build apps, private AI on your device, World Studio with materials and animation",
    items: [
      { icon: "shield-check", title: "Important fixes", text: "If you use beta 1, please update. Repairing a design file no longer empties its texts (the original file was never changed, so you can open it again). What you type while a file is being saved, or right before you close it, is no longer lost. World Studio no longer fills the memory of your graphics card." },
      { icon: "stars", title: "Build your own apps", text: "Describe an app in the Vibe Studio, adjust the short plan and watch it grow. It can store data, errors are found and fixed automatically, and one undo takes back a change." },
      { icon: "shield-lock", title: "Private AI on this device", text: "In the desktop app, one click downloads an AI model that fits your computer. It is free, needs no account and works offline." },
      { icon: "box", title: "World Studio grows up (Labs)", text: "Shape objects point by point, choose from more than 70 materials, animate objects, lights and cameras, or ask the assistant to build a scene. Open the template Aurora Isle to look around." },
      { icon: "folder2-open", title: "Work directly in your folders", text: "Code and Vibe save into the opened folder and notice changes by other programs. The desktop app also has a real terminal, and nothing starts in a folder before you trust it." },
      { icon: "file-earmark-text", title: "Office: mail merge, comments, animations", text: "Write letters to a whole list, comment in documents, spreadsheets and presentations, animate slides, and add captions and cross-references. Spreadsheets read numbers, dates and functions in your language." },
      { icon: "layout-text-window", title: "Master pages in Layout", text: "Header, footer and page number for all pages at once, with left and right sides, and single changes per page." },
      { icon: "collection", title: "Icons and transparent pictures", text: "Search icons in the new Assets panel and see their license before you place them. Proto designs can have a transparent canvas and export as pictures." },
    ],
  },
  {
    version: "1.4.0-beta.1",
    title: "World Studio preview, gradients, grids and vectors",
    items: [
      { icon: "box", title: "World Studio (Labs)", text: "A first look at 3D: build scenes from primitives, move and rotate with handles, stack modifiers, set lights and cameras, and import or export GLB, OBJ, STL and PLY. Turn it on in Settings > Labs." },
      { icon: "palette", title: "One gradient editor", text: "Linear, radial, conic and mesh gradients with any number of colors and steps, edited the same way in Vector, Layout, Pixel and Proto." },
      { icon: "grid-3x3", title: "Grids and guides at any angle", text: "Isometric, dimetric, triangular, hexagonal and polar grids, plus guides at any angle, all with snapping." },
      { icon: "bounding-box-circles", title: "Real vectors in Proto, more shapes in Vector", text: "Draw and edit paths, combine shapes and pick from many new ones in Proto. Vector gains the Shape Builder, text to outlines and new path functions." },
      { icon: "arrow-counterclockwise", title: "Undo for AI runs that change code", text: "Take back everything a run changed, including code files. Files you edited afterwards are kept and explained." },
      { icon: "filetype-html", title: "Share prototypes as one file", text: "Export a Proto prototype as a single HTML file that plays offline, or present it live to people in your room." },
    ],
  },
  {
    version: "1.3.0",
    title: "Proto Studio preview, live sharing everywhere, faster Scene",
    items: [
      { icon: "vector-pen", title: "Proto Studio (Labs)", text: "A new studio for UI design and prototyping: auto layout, components, variables, prototypes with smart animate, code export to HTML, React, Tailwind and SwiftUI, imports from HTML, SVG, Sketch, Penpot and Figma files, Figma plugins, an MCP server for AI agents, templates and live editing together. Turn it on in Settings ▸ Labs." },
      { icon: "film", title: "Faster, lighter Scene projects", text: "On the desktop, video and sound stay in their files instead of the project. Export is much faster, reversed and ramped clips play smoothly, and sound can play backwards." },
      { icon: "code-slash", title: "A calm live preview", text: "In the Code studio the preview no longer reloads or jumps while you type or click. Changes are patched in place, and text you select in the code is highlighted in the preview." },
      { icon: "grid-3x3-gap", title: "Choose your studios", text: "Show as many studios in the header as you like and order them freely. On narrow windows they move into More one by one." },
      { icon: "people", title: "Live sharing that keeps up", text: "Spreadsheet, Presentation, Whiteboard, Document, Scene and Pixel now share live. Edits arrive in any order, undo only reverts your own step, and large pictures and strokes come through." },
      { icon: "window-plus", title: "Panels in their own windows", text: "Drag a panel out of the app or choose Open in Window. Dock Back returns it." },
      { icon: "file-earmark-code", title: "Many more file types", text: "About 70 languages and formats open and save in the Code studio, from Python and PHP to Dockerfile and .env. Right-click a file to embed it in the current file." },
      { icon: "puzzle", title: "More VS Code extensions", text: "Extension views, webviews, status bar items and grammars work, as dockable panels. Packages up to 512 MB." },
      { icon: "stars", title: "A calmer interface", text: "Fewer glows, consistent type and corners, clearer empty panels, and Ollama models grouped in the chat menu." },
    ],
  },
  {
    version: "1.2.0",
    title: "Docking panels, workspaces, in-app updates",
    items: [
      { icon: "layout-three-columns", title: "Dockable panels in every studio", text: "Drag panels to dock them at an edge, stack them as tabs, float them or collapse them to icons. Drop guides show where a panel lands." },
      { icon: "window-stack", title: "Workspaces", text: "Switch between built-in arrangements per studio, save your own, and export or import them. Everything is in the new Window menu." },
      { icon: "arrow-repeat", title: "Updates inside the app", text: "The desktop app can download and install new versions itself, with progress and a restart button, once signed releases are switched on." },
      { icon: "image", title: "Missing icons fixed", text: "Icons that showed as blank squares are back." },
    ],
  },
  {
    version: "1.1.4",
    title: "Ollama that works, computer use, blank projects",
    items: [
      { icon: "cpu", title: "Ollama that just works", text: "Local Ollama models connect reliably in the desktop app, show what they can do (tools, images, thinking), can be pulled from inside OpenFini, and cloud models are supported." },
      { icon: "mouse", title: "Computer use for Vibe", text: "In the desktop app on Windows and macOS, the assistant can see your screen and use mouse and keyboard, only after you allow it in a native dialog, with a stop button and an emergency hotkey." },
      { icon: "file-earmark", title: "Blank projects everywhere", text: "Start a truly empty project in any studio from File > New Blank." },
      { icon: "gear", title: "Tidier settings", text: "The settings sidebar is grouped, searchable and fits narrow windows. Toolbox and menus lists every studio." },
    ],
  },
  {
    version: "1.1.3",
    title: "Command line tool, Doctor and launch screen timing",
    items: [
      { icon: "terminal", title: "The ofini command line tool", text: "Create, inspect, validate, export and convert projects from a terminal, with an interactive mode and shell completion." },
      { icon: "tools", title: "Diagnose and repair with Doctor", text: "Check the app and your documents for problems, repair damaged projects and save a redacted report. Open Doctor from Help or Settings." },
      { icon: "window", title: "A smoother launch screen", text: "The launch screen stays visible for at least five seconds while the app loads behind it. Errors and the app lock still appear immediately." },
    ],
  },
  {
    version: "1.1.2",
    title: "Launch screen, studios follow tabs, whiteboard comments",
    items: [
      { icon: "window", title: "A launch screen", text: "OpenFini now greets you with a launch screen that shows real loading progress. You can turn it off in Settings." },
      { icon: "arrow-left-right", title: "Studios follow your tabs", text: "Each document tab remembers its studio. Go back to a tab and OpenFini switches to the studio it belongs to." },
      { icon: "chat-left-text", title: "Whiteboard comments", text: "Comment on any element or spot of a board, with pins, threads and a comment tool." },
      { icon: "layout-sidebar-reverse", title: "Whiteboard sidebar", text: "A sidebar with comments, outline, properties and a library of shapes and sticky notes." },
    ],
  },
  {
    version: "1.1.1",
    title: "Deeper Scene Studio, collaboration window, hardening",
    items: [
      { icon: "film", title: "Scene Studio grows up", text: "Scrolling tracks, right-click menus everywhere, keyframe rows in the timeline, a stopwatch on every property, an effects browser, animation presets, behaviors, parenting, motion blur and speed ramps." },
      { icon: "people", title: "Collaboration in its own window", text: "Collaboration now always opens in a separate window, next to your document instead of on top of it." },
      { icon: "table", title: "Sheets travel better", text: "Names, validation, groups, page setup, sparklines and pivot definitions survive XLSX and ODS. Pivot tables refresh, and groups get an outline gutter." },
      { icon: "lightbulb", title: "More ideas in Vibe", text: "The start page of Vibe suggests ideas for every studio, with more one click away." },
      { icon: "shield-check", title: "Safer and steadier", text: "Stricter network and file checks, limits for ZIP files, less memory use in Scene Studio, clean glass dialogs and many small fixes." },
    ],
  },
  {
    version: "1.1.0",
    title: "Scene Studio, code mode for Vibe, deeper tools",
    items: [
      { icon: "film", title: "Scene Studio", text: "A new studio for video editing and motion design: multi-track timeline, keyframes, effects, masks, audio tools, captions and export to MP4, WebM and GIF." },
      { icon: "bezier2", title: "Graph editor and compositions", text: "Shape motion with value and speed curves, easing presets and Bezier handles. Nest compositions inside each other." },
      { icon: "camera-reels", title: "Vibe edits video", text: "The assistant can cut, animate and caption scenes, find moments in your footage, remove silences and reframe for social formats." },
      { icon: "terminal", title: "Code mode and power tools for Vibe", text: "Scripts that make many edits in one step, checkpoints with restore, visual checks, a design linter, generators and data merge." },
      { icon: "magic", title: "Pixel retouching", text: "Content-aware fill, patch tool, object eraser, straighten horizon and a before/after view." },
      { icon: "code-slash", title: "Code studio extras", text: "A terminal tab, precise selection sync between preview and code, and assets that open in Pixel or Vector and save back." },
      { icon: "file-earmark-check", title: "Office depth and fixes", text: "Rich text boxes, tracked format changes, native slide charts and whiteboard matrices. PDFs open again in the desktop app." },
    ],
  },
  {
    version: "1.0.1",
    title: "Deeper Office apps, pro export, smarter Vibe",
    items: [
      { icon: "file-earmark-richtext", title: "Richer documents", text: "Themes, table styles, columns, text boxes, tracked changes and a table of contents for the word processor, plus new designed templates." },
      { icon: "table", title: "Smarter spreadsheets", text: "Spill formulas, named ranges, drop-down validation, paste special, pivot tables and sparklines." },
      { icon: "easel", title: "Better slides and whiteboards", text: "Slide masters, footers, charts from spreadsheet data and themes. Whiteboards gain tables, charts, graphs, formulas and diagram generators." },
      { icon: "braces", title: "Code studio upgrades", text: "More starters, syntax color themes, color and path popovers, a JavaScript beautifier, minify and safe zip opening." },
      { icon: "sliders", title: "Pro export options", text: "Choose quality, resolution, color, bleed, marks, page ranges and more per format, and save your own presets." },
      { icon: "stars", title: "Vibe remembers you", text: "Memory across chats, a context overview, sub-threads, voice chat, and optional access to folders you choose." },
    ],
  },
  {
    version: "1.0.0",
    title: "Office Suite, print colors, built-in networking",
    items: [
      { icon: "file-earmark-spreadsheet", title: "Office Suite", text: "Spreadsheets, presentations and whiteboards join the word processor: open and edit xlsx, ods, csv, pptx, odp, excalidraw and tldraw files, with templates, export and Vibe tools for each." },
      { icon: "chat-quote", title: "Comments for the AI", text: "Comments in every studio are saved in the .ofini file. Vibe reads the exact place of each comment and can resolve them for you." },
      { icon: "person-circle", title: "Sign in with OpenAI", text: "Desktop app: use your ChatGPT plan instead of an API key (OpenAI preview). MCP servers can use OAuth sign-in too." },
      { icon: "globe2", title: "Web access for Vibe", text: "Search the web and download openly licensed images, off by default and with approval for every domain." },
      { icon: "people", title: "Rooms in one click", text: "The desktop app starts a relay for your network and creates the room for you. No terminal needed." },
      { icon: "send", title: "FTP, FTPS and email built in", text: "Publish to an FTP or FTPS server and send documents by email through your own SMTP server, with no helper program." },
      { icon: "palette", title: "Print colors", text: "CMYK documents, ICC profiles, soft proof and PDF/X export with a preflight check." },
      { icon: "shield-check", title: "Runaway extensions are stopped", text: "A watchdog stops extensions that hang, and heavy image jobs run in the background without freezing the window." },
      { icon: "crop", title: "More Pixel tools", text: "A rotating crop tool with guides, perspective crop, magic eraser, reflected and diamond gradients and new image operations." },
      { icon: "chat-dots", title: "Chat bubble styles", text: "Choose speech or thought bubbles, shapes and colors for the Vibe chat, with readable icons on every bubble." },
    ],
  },
  {
    version: "0.9.0",
    title: "Vibe 2, open folders, fallback models, glass 2",
    items: [
      { icon: "stars", title: "Vibe Studio 2", text: "Canvas and Activity on the right, everything else under Settings, Artificial intelligence. Type @ for files and layers, / for skills and ! for tools, and review every AI change as a diff." },
      { icon: "arrow-repeat", title: "Fallback models", text: "If a model does not answer, Vibe switches to the next one in your fallback chain. OpenCode Zen is available as a provider." },
      { icon: "folder2-open", title: "Open folders from your file manager", text: "Right-click a folder in Explorer and choose Open with OpenFini (Windows installer option; Linux and macOS via Open With)." },
      { icon: "droplet", title: "Glass 2", text: "Liquid glass now refracts what is behind it, and Sea glass follows your accent color." },
      { icon: "rulers", title: "Code studio accuracy", text: "The viewport and the measure tool now agree to the pixel, selecting in the preview highlights the code and the other way round, and Format works for HTML, CSS, JS and JSON." },
      { icon: "chat-quote", title: "Comment anywhere", text: "Right-click a point and choose Add comment here. The collaboration window now has a side rail and can pop out." },
    ],
  },
  {
    version: "0.8.0",
    title: "Edit together, VS Code extensions, fixes",
    items: [
      { icon: "share", title: "Edit together (beta)", text: "Share an open document with a room by right-click and edit it live with others. To reach other devices on your network, start a relay in the desktop app or with the one-file relay (Collaboration ▸ How to start a relay)." },
      { icon: "puzzle", title: "VS Code extensions", text: "Install themes, snippets and web extensions from Open VSX or a .vsix file. A compatibility badge shows what OpenFini can run." },
      { icon: "file-earmark", title: "Fixed: opening .ofini files", text: "Documents saved by 0.7.0 could not be opened. They open again." },
      { icon: "layout-split", title: "Selection pill and cleaner menus", text: "A pill at the bottom shows the active selection with quick actions. Submenus work in the glass styles, and the system right-click menu no longer appears inside the app." },
      { icon: "people", title: "Security updates", text: "All open code-scanning alerts were fixed and dependencies were updated." },
    ],
  },
  {
    version: "0.7.0",
    title: "Work together, measure pixels, glass surfaces",
    items: [
      { icon: "chat-quote", title: "Collaboration", text: "Create a room, share an invite code, and chat, comment, save versions and see each other's cursors, end-to-end encrypted. Studio, Collaborate. Simultaneous editing of one document is not live yet." },
      { icon: "rulers", title: "Pixel-exact viewport", text: "Set the Code studio preview to any size, drag the edges, jump to breakpoints and test with the width slider." },
      { icon: "bounding-box", title: "Measure tool", text: "Press M in the Code studio and hover elements to measure them in px, mm, rem and more." },
      { icon: "layout-split", title: "Split layouts", text: "Put the code left, right, above or below the preview." },
      { icon: "droplet", title: "Glass surfaces", text: "Glass, Liquid glass and Sea glass styles for the interface, with blur, transparency and background controls under Settings, Appearance." },
    ],
  },
  {
    version: "0.6.0",
    title: "Your files stay yours",
    items: [
      { icon: "file-earmark", title: "Save in the original format", text: "Open a .txt, .md or .docx, press Ctrl+S, and it is saved as the same kind of file. Only when a document outgrows its format are you asked to save it as .ofini." },
      { icon: "arrow-repeat", title: "Old documents keep opening", text: "OpenFini upgrades older .ofini files when you open them, and warns before it overwrites a file made by a newer version." },
      { icon: "box-arrow-up-right", title: "Quit with confidence", text: "One dialog lists every unsaved document: Save All, Discard or Cancel." },
      { icon: "cpu", title: "Custom AI providers", text: "Connect any OpenAI- or Anthropic-compatible server with your own headers, and type a model id when there is no model list." },
      { icon: "palette", title: "More accent colors", text: "Twenty presets and a free color picker under Settings, Appearance. The settings search also keeps its focus while you type." },
    ],
  },
  {
    version: "0.5.0",
    title: "Office, several Vibe chats at once, windows, German",
    items: [
      { icon: "file-earmark-text", title: "Office Studio", text: "Open and edit Word documents (.docx), plus ODT, RTF, HTML and Markdown, and export to PDF. It lives in the More menu next to the studios; choose which five studios the header shows under Settings, Studios." },
      { icon: "stars", title: "Vibe: chats, agents and skills", text: "Run several chats at once, let the assistant start sub-agents, and use 16 new skills with parameters. A status pill shows what the AI is doing." },
      { icon: "box-arrow-up-right", title: "Pop-out windows", text: "Move a studio or document into its own window and work in several at once. File, New Window." },
      { icon: "globe2", title: "German and automatic language", text: "OpenFini follows your system language. Deutsch is complete for menus, dialogs and settings; change it under Settings, General." },
      { icon: "keyboard", title: "Customize everything", text: "Rebind shortcuts, hide tools, save workspaces and share settings as profiles. Settings, Shortcuts and Layout." },
      { icon: "box", title: "Five bundled extensions", text: "Palette Pro, Batch Export, Data Filler, Code Tools and an Accessibility Checker. Install them from Extensions, Available extensions." },
      { icon: "file-earmark", title: "More formats and tools", text: "TIFF, animated GIF, OpenRaster, ICO and color palettes open natively. Right-click menus know where you are, and the Code editor can encode special characters." },
      { icon: "arrow-repeat", title: "Update check", text: "Settings, About can check for a new version. Automatic checks are optional and off by default." },
    ],
  },
  {
    version: "0.4.0",
    title: "Extensions, Git, tables, charts, PDF and more",
    items: [
      { icon: "box", title: "Extensions", text: "Add commands, panels, themes and Vibe tools with sandboxed extensions (.ofext). Settings, Extensions. Authors: see the SDK in the sdk folder." },
      { icon: "signpost-split", title: "Git and Publish", text: "Real Git history inside the Code studio, and one-click publishing to Netlify, Vercel, GitHub Pages or WebDAV." },
      { icon: "table", title: "Tables and charts", text: "Editable tables with formulas and charts linked to table data in the Layout studio, with SVG and PDF export." },
      { icon: "file-earmark-text", title: "Open PDFs", text: "PDF and Illustrator (.ai) files open as editable Layout pages, with an import report. Markdown and LaTeX open in the Code studio." },
      { icon: "bar-chart", title: "Histogram that works", text: "A live Histogram panel with channels, statistics and clipping overlay, plus interactive Levels and Curves." },
      { icon: "shield-check", title: "Security and troubleshooting", text: "App lock, offline mode, safe mode and a Troubleshooting dialog (Ctrl+Shift+F1) with redacted logs." },
      { icon: "palette", title: "Color themes", text: "Eleven themes besides the default, each with a light and a dark variant. Pick one in Settings, Appearance. Themes tint surfaces, borders, selection and the code editor, not just the accent." },
      { icon: "search", title: "Command palette", text: "Press Ctrl+K (Cmd+K on macOS) or F1 to search and run any command, with recent commands and shortcuts shown." },
      { icon: "signpost-split", title: "Tours and hints", text: "A short welcome tour and a mini tour the first time you open each studio. Help, Take the tour repeats them. Shift+F1 explains whatever you click." },
      { icon: "arrows-vertical", title: "Scrollbars", text: "Thin, rounded scrollbars that follow the theme everywhere, with a thicker variant in high-contrast mode." },
      { icon: "stars", title: "Vibe can help you use OpenFini", text: "The assistant can list themes and commands, switch themes for you and start a tour." },
    ],
  },
];

/** The entry for a version, or null. */
export const whatsNewFor = (version) => WHATS_NEW.find((e) => e.version === version) || null;

export const latestVersion = () => WHATS_NEW[0].version;
