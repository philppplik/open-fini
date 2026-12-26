// What the assistant may point out when OpenFini cannot do something by itself: a short list kept by hand, so that name,
// address, cost and privacy never come from a model or a web page. Nothing here installs or connects anything; the card only
// opens the place in the settings. Loaded on demand by the tool suggest_capability.
//
// Addresses checked on 2026-12-25 against the pages of the services (page). Prices change: the text says what costs, not how much.
// Left out because the official address was not clear: Canva, ElevenLabs.
import { t, N_ } from "../i18n/index.js";

const ACCOUNT = N_("What the assistant sends to it leaves this device and is handled under the terms of the service. You sign in there; OpenFini does not see your password.");
const LOCAL = N_("Stays on this device.");
const mcp = (id, name, address, page, fits, does, cost, privacy = ACCOUNT) => ({ id, kind: "mcp", name, fits, does, cost, privacy, source: page, open: { settings: "ai.mcp", address } });
const ext = (id, name, fits, does) => ({ id, kind: "extension", name, fits, does, cost: N_("Free, made by the OpenFini project."), privacy: LOCAL, source: "https://github.com/philppplik/open-fini/tree/main/extensions", open: { settings: "extensions", address: `openfini.${id}` } });

/** `fits` is for the model (English): what somebody wants when this entry is the answer. */
export const CAPABILITIES = [
  mcp("higgsfield", "Higgsfield", "https://mcp.higgsfield.ai/mcp", "https://higgsfield.ai/mcp", "generate video or images with AI: camera moves, characters, ads", N_("Makes videos and pictures from a description or a picture."), N_("Needs an account; each video or picture uses credits you pay for.")),
  mcp("huggingface", "Hugging Face", "https://huggingface.co/mcp", "https://huggingface.co/docs/hub/agents-mcp", "find AI models and data sets, run public demo apps for images, sound or text", N_("Searches models and data sets and can use public demo apps."), N_("Free to search; some apps have limits or need an account.")),
  mcp("figma", "Figma", "https://mcp.figma.com/mcp", "https://developers.figma.com/docs/figma-mcp-server/remote-server-installation", "read a design that lives in Figma", N_("Reads designs from your Figma files."), N_("Needs a Figma account; how much is included depends on your plan. Figma decides which programs may connect.")),
  mcp("notion", "Notion", "https://mcp.notion.com/mcp", "https://developers.notion.com/docs/get-started-with-mcp", "read or write pages and databases in Notion", N_("Finds, reads and writes pages in your Notion workspace."), N_("Needs a Notion account.")),
  mcp("github", "GitHub", "https://api.githubcopilot.com/mcp/", "https://github.com/github/github-mcp-server", "issues, pull requests and code on GitHub", N_("Works with your repositories, issues and pull requests."), N_("Needs a GitHub account.")),
  mcp("context7", "Context7", "https://mcp.context7.com/mcp", "https://github.com/upstash/context7", "current documentation of programming libraries", N_("Looks up the current documentation of programming libraries."), N_("Free within limits, without an account."), N_("Your question about the library is sent to the service.")),
  { id: "local-model", kind: "model", name: N_("AI on this device"), fits: "work without internet, private content that must not leave the computer, no costs per request", does: N_("Runs a language model on your own computer."), cost: N_("Free; the download needs 1 to 7 GB, and the computer enough memory."), privacy: LOCAL, source: "https://github.com/philppplik/open-fini/blob/main/docs/local-models.md", open: { settings: "ai.models" } },
  { id: "image-model", kind: "model", name: N_("Image model"), fits: "generate or change photos and pictures with AI when no image model is connected", does: N_("Lets the assistant make and change pictures."), cost: N_("Depends on the provider; most charge per picture."), privacy: N_("Descriptions and pictures you change are sent to the provider you choose."), source: "https://github.com/philppplik/open-fini/blob/main/docs/ai-engine.md", open: { settings: "ai.models" } },
  { id: "web-access", kind: "setting", name: N_("Web access"), fits: "current facts, research, reading web pages, free photos, when web access is off", does: N_("Lets the assistant search the web, read pages and get pictures with a free license."), cost: N_("Free."), privacy: N_("Each website is asked for only after you allowed it. The site sees your internet address, as in a browser."), source: "https://github.com/philppplik/open-fini/blob/main/docs/vibe-studio.md", open: { settings: "ai.web" } },
  ext("box-maker", "Box & Envelope Maker", "cutting patterns for boxes, trays, sleeves, envelopes", N_("Draws cutting patterns for boxes and envelopes that fit your content.")),
  ext("paper-maker", "Calendar & Paper Maker", "calendars, planners, ruled, dotted or music paper", N_("Makes calendars, planners and ruled paper in the exact size.")),
  ext("code-maker", "QR & Barcode Maker", "QR codes for Wi-Fi, contacts, payments; product barcodes with a check", N_("Makes QR codes and barcodes and checks whether they can be scanned.")),
  ext("a11y-checker", "Accessibility Checker", "a complete accessibility report", N_("Finds what makes a design or website hard to use, and writes a report.")),
];

/** The card for one entry, in the language of the app. `reason` is text of the model: it is shown as such and cut. */
export function suggestion(id, reason) {
  const c = CAPABILITIES.find((x) => x.id === id);
  if (!c) return null;
  return { id: c.id, kind: c.kind, name: t(c.name), reason: String(reason || "").replace(/\s+/g, " ").trim().slice(0, 300), does: t(c.does), source: c.source, cost: t(c.cost), privacy: t(c.privacy), open: { ...c.open } };
}

/** For the model: id and what it is the answer to. */
export const capabilityLines = () => CAPABILITIES.map((c) => `${c.id}: ${c.fits}`).join("\n");
