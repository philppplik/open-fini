// What a file attached to a message becomes for the model: a picture in a size every service takes, its text, or a sentence
// that says how to open it. Loaded with the first attachment.
//   attachmentBlocks(files, at) → { blocks, problems }      at: number of attachments the chat has already
//     problems: [{ name, why: "image" | "file" }]           files nobody could read; the person is told by the session
//
// Invariants: it never throws and never waits for ever, whatever the file is: a file that cannot be read becomes a sentence.
// What the person attached stays as it is for open_attachment; only the copy for the model is made smaller.
import { bytesToBase64, sniffImageMime } from "../ai/util.js";
import { attachmentKind } from "./tools/attachments.js";

const MAX_TEXT = 60_000; // characters
const SIDE = 2000; // px; services scale larger pictures down themselves, and some refuse them
const BYTES = 1_500_000;
const RAW = 3_700_000; // without a canvas (tests, terminal): what the strictest service takes, 5 MB as base64
const WAIT = 20_000;
const TEXT = /\.(md|txt|csv|tsv|json|html?|css|m?js|svg|xml|yml|yaml|ts|tsx|jsx|py|sql|tex|log|srt|vtt|toml|ini)$/i;
const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp|heic|heif|tiff?|ico)$/i;
const DOCUMENT = /\.(pdf|ai|psd|psb|idml|sketch)$/i;

const within = (p, ms = WAIT) => {
  let timer;
  return Promise.race([p, new Promise((_, no) => (timer = setTimeout(() => no(new Error("The file took too long to read.")), ms)))]).finally(() => clearTimeout(timer));
};
const bytesOf = async (blob) => new Uint8Array(await within(blob.arrayBuffer()));

/** The type the first bytes say, "" for anything but the four formats every service with eyes takes. */
export function realType(head) {
  const mime = sniffImageMime(head);
  return mime !== "image/png" || (head[0] === 0x89 && head[1] === 0x50) ? mime : "";
}

/** A picture as { mime, data }, at most 2000 px and about 1.5 MB. Throws when it cannot be opened. */
export async function pictureFor(file, { bitmap = globalThis.createImageBitmap, Canvas = globalThis.OffscreenCanvas } = {}) {
  const mime = realType(await bytesOf(file.slice(0, 16)));
  const asIs = async () => ({ mime, data: bytesToBase64(await bytesOf(file)) });
  if (!bitmap || !Canvas) {
    if (!mime || file.size > RAW) throw new Error("This picture cannot be converted here.");
    return asIs();
  }
  const pic = await within(bitmap(file)); // also finds out whether the file is whole
  try {
    const k = Math.min(1, SIDE / Math.max(pic.width, pic.height));
    if (mime && k === 1 && file.size <= BYTES) return await asIs();
    const canvas = new Canvas(Math.max(1, Math.round(pic.width * k)), Math.max(1, Math.round(pic.height * k)));
    const g = canvas.getContext("2d");
    const draw = () => g.drawImage(pic, 0, 0, canvas.width, canvas.height);
    draw();
    let out = mime === "image/jpeg" ? null : await within(canvas.convertToBlob({ type: "image/png" }));
    if (!out || out.size > BYTES) {
      // no transparency in a JPEG: white behind it instead of black
      g.globalCompositeOperation = "destination-over";
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      out = await within(canvas.convertToBlob({ type: "image/jpeg", quality: 0.86 }));
    }
    return { mime: out.type, data: bytesToBase64(await bytesOf(out)) };
  } finally {
    pic.close?.();
  }
}

async function one(file, n, problems) {
  const name = file.name || "file";
  const type = file.type || "";
  const hint = ` (attachment ${n}; open_attachment opens it as a new document)`;
  const block = (text) => [{ type: "text", text }];
  try {
    if (!file.size) throw new Error("The file is empty.");
    const svg = type === "image/svg+xml" || /\.svg$/i.test(name);
    if (!svg && !DOCUMENT.test(name) && (/^image\//.test(type) || PICTURE.test(name))) {
      try {
        return [...block(`[Attached image: ${name}${hint}]`), { type: "image", ...(await pictureFor(file)) }];
      } catch {
        problems.push({ name, why: "image" });
        return block(`[Attached image: ${name}${hint}. It could not be shown to you: it is damaged, or of a kind that cannot be converted. Do not guess what it shows. Try open_attachment, or ask the user for a PNG or JPEG.]`);
      }
    }
    if (svg || /^text\//.test(type) || TEXT.test(name)) {
      // the beginning is enough for the model, so that a file of any size can be attached
      const text = await within(file.slice(0, MAX_TEXT * 4).text());
      const cut = text.length > MAX_TEXT || file.size > MAX_TEXT * 4;
      if (!text.slice(0, 2000).includes("\0")) return block(`[Attached file: ${name}${cut ? " (truncated)" : ""}${hint}]\n\`\`\`\n${text.slice(0, MAX_TEXT)}\n\`\`\``);
    } else if (DOCUMENT.test(name) || attachmentKind(name, type).studio) {
      return block(`[Attached document “${name}” (${file.size} bytes)${hint}. You cannot read the bytes directly: call open_attachment to import it as a new document, then describe_page, describe_document_pages, extract_pdf_text, office_read_document or get_import_report.]`);
    }
    return block(`[Attached file “${name}” (${type || "unknown type"}, ${file.size} bytes)${hint} could not be read as text or image. Say so to the user; do not guess what is in it.]`);
  } catch {
    problems.push({ name, why: "file" });
    return block(`[Attached file “${name}” could not be read: it is empty, was moved or changed, or cannot be opened. Say so to the user and ask them to attach it again.]`);
  }
}

export async function attachmentBlocks(files, at = 0) {
  const blocks = [];
  const problems = [];
  for (const [i, f] of files.entries()) blocks.push(...(await one(f, at + i + 1, problems)));
  return { blocks, problems };
}
