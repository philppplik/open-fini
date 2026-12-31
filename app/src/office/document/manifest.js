// Manifest of the Document app (the word processor): plain data for the launcher, file routing and the Vibe prompt.
// The implementation (office/document/app.js, which wraps ui/office/ and engine/office/) loads on first use.
// Template ids must match ui/office/dialogs.js ▸ templateModel.
export const DOCUMENT_APP = {
  kind: "document",
  label: "Document",
  icon: "file-earmark-text",
  blurb: "Letters, reports and anything with pages: Word, OpenDocument, RTF",
  order: 10,
  formats: [
    { id: "docx", label: "Word document", ext: ["docx", "docm"], mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", read: true, write: true },
    { id: "dotx", label: "Word template", ext: ["dotx", "dotm"], read: true, template: true },
    { id: "odt", label: "OpenDocument text", ext: ["odt", "fodt"], mime: "application/vnd.oasis.opendocument.text", read: true, write: true },
    { id: "ott", label: "OpenDocument text template", ext: ["ott"], read: true, template: true },
    { id: "rtf", label: "Rich Text", ext: ["rtf"], mime: "application/rtf", read: true, write: true },
    { id: "html", label: "Web page (HTML)", ext: ["html", "htm", "xhtml"], mime: "text/html", read: true, write: true, lossy: true },
    { id: "md", label: "Markdown", ext: ["md", "markdown"], mime: "text/markdown", read: true, write: true, lossy: true },
    { id: "txt", label: "Plain text", ext: ["txt", "text"], mime: "text/plain", read: true, write: true, lossy: true },
    { id: "pdf", label: "PDF", ext: ["pdf"], mime: "application/pdf", write: true },
  ],
  templates: [
    { id: "blank", label: "Blank document", description: "An empty page", icon: "file-earmark", category: "Basic" },
    { id: "letter", label: "Letter", description: "Sender, recipient, date, subject and signature", icon: "envelope", category: "Business", for: ["letters"], words: "brief anschreiben geschäftsbrief kündigung mail schreiben" },
    { id: "report", label: "Report", description: "Title, summary, headings and a table", icon: "journal-text", category: "Business", for: ["letters", "teach"], words: "bericht hausarbeit zusammenfassung auswertung" },
    { id: "invoice", label: "Invoice", description: "Sender, customer, items table and totals", icon: "currency-dollar", category: "Business", for: ["money"], words: "rechnung bill angebot quittung beleg kunde firma company" },
    { id: "memo", label: "Memo", description: "To, from, date, subject and body", icon: "sticky", category: "Business", for: ["letters"], words: "notiz hausmitteilung aktennotiz note" },
    { id: "meeting", label: "Meeting notes", description: "Attendees, agenda, decisions and action items", icon: "people", category: "Business", for: ["letters", "plan"], words: "protokoll besprechung sitzung minutes agenda termin" },
    { id: "resume", label: "Resume", description: "Name, contact line and sections", icon: "person", category: "Personal", for: ["job"], words: "lebenslauf cv bewerbung curriculum vitae application" },
    { id: "newsletter", label: "Newsletter", description: "Masthead, two columns, a text box and a styled table", icon: "layout-text-window", category: "Designed", for: ["promote", "print"], words: "rundbrief infobrief vereinszeitung zeitung community club" },
    { id: "proposal", label: "Project proposal", description: "Cover, table of contents, sections and a budget table", icon: "card-text", category: "Designed", for: ["letters", "plan"], words: "angebot projektantrag konzept vorschlag offer quote" },
    { id: "paper", label: "Academic paper", description: "Abstract, table of contents, numbered sections, results table, references", icon: "journal-text", category: "Designed", for: ["teach", "letters"], words: "hausarbeit facharbeit bachelorarbeit seminararbeit wissenschaft thesis essay" },
    { id: "flyer", label: "Event flyer", description: "Big title, details box and three columns", icon: "megaphone", category: "Designed", for: ["promote", "print"], words: "flugblatt handzettel aushang fest veranstaltung poster party" },
  ],
  aiNote: "The active Office document is a word-processing document (pages, styles, lists, tables). Read it with office_read_document before editing; use the office_ tools (office_insert_blocks, office_replace_text, office_set_style, office_apply_format, office_insert_table, office_set_page_setup) and the design tools (office_apply_design, office_table_style, office_insert_section_break, office_insert_text_box, office_insert_toc, office_track_changes, office_design_info, office_table_edit, office_insert_styled_table). Every call is one undoable step.",
  load: () => import("./app.js"),
};
