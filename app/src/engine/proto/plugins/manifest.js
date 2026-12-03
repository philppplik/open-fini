// Figma plugin manifests (manifest.json) and network access rules (docs/figma-plugins.md). Pure.
//
//   parseManifest(json | text) → { manifest, warnings }      throws ManifestError when the plugin cannot run here
//   allowedUrl(url, manifest, { approved, dev }) → boolean     may the plugin reach `url`
//   uiCsp(manifest, approved) → the Content-Security-Policy of the plugin's UI frame
//   commandsOf(manifest) → [{ command, name, path }]           the runnable commands (menu entries)
//
// Written from Figma's public manifest documentation (developers.figma.com/docs/plugins/manifest).

export class ManifestError extends Error {
  constructor(message) {
    super(message);
    this.name = "ManifestError";
  }
}

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const PATH_RE = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[^\0\\:]{1,256}$/;

/**
 * Validates a manifest. Plugins for FigJam only, Dev Mode only, widgets and missing main files are refused; features
 * OpenFini does not offer become warnings.
 */
export function parseManifest(input) {
  let m = input;
  if (typeof input === "string") {
    try {
      m = JSON.parse(input);
    } catch (e) {
      throw new ManifestError(`manifest.json is not valid JSON (${e.message}).`);
    }
  }
  if (!isObj(m)) throw new ManifestError("manifest.json must be an object.");
  const warnings = [];
  const name = str(m.name, 100).trim();
  if (!name) throw new ManifestError("The manifest has no name.");
  if (typeof m.main !== "string" || !PATH_RE.test(m.main)) throw new ManifestError("The manifest has no valid main file.");
  if (m.containsWidget || m.widgetApi) throw new ManifestError("Widgets are not supported; only plugins run in OpenFini.");
  const editors = Array.isArray(m.editorType) ? m.editorType.map(String) : ["figma"];
  if (!editors.includes("figma")) {
    if (editors.includes("dev")) throw new ManifestError("This plugin is made for Dev Mode only; OpenFini runs design plugins (editorType \"figma\").");
    throw new ManifestError(`This plugin is made for ${editors.join(", ") || "another editor"}; OpenFini runs design plugins (editorType "figma").`);
  }
  let ui = null;
  if (typeof m.ui === "string") {
    if (!PATH_RE.test(m.ui)) throw new ManifestError("The manifest's ui file path is not valid.");
    ui = m.ui;
  } else if (isObj(m.ui)) {
    ui = {};
    for (const [k, v] of Object.entries(m.ui)) {
      if (typeof v !== "string" || !PATH_RE.test(v) || !/^[A-Za-z0-9_-]{1,64}$/.test(k)) throw new ManifestError(`The manifest's ui file “${k}” is not valid.`);
      ui[k] = v;
    }
  }
  const net = isObj(m.networkAccess) ? m.networkAccess : null;
  let allowedDomains = ["none"];
  if (net) {
    if (!Array.isArray(net.allowedDomains)) throw new ManifestError("networkAccess.allowedDomains must be a list.");
    allowedDomains = net.allowedDomains.map((d) => String(d).trim()).filter(Boolean).slice(0, 100);
    if (!allowedDomains.length) allowedDomains = ["none"];
  } else warnings.push("The manifest has no networkAccess; the plugin gets no network access.");
  const devAllowedDomains = net && Array.isArray(net.devAllowedDomains) ? net.devAllowedDomains.map(String).slice(0, 100) : [];
  for (const p of Array.isArray(m.permissions) ? m.permissions : []) warnings.push(`The permission “${String(p).slice(0, 40)}” is not available in OpenFini (figma.currentUser and the team library are empty).`);
  if (m.parameters) warnings.push("Plugin parameters (quick actions) are not supported; the plugin runs without them.");
  if (Array.isArray(m.capabilities) && m.capabilities.length) warnings.push(`Capabilities ${m.capabilities.map(String).join(", ")} are not supported.`);
  if (m.enableProposedApi) warnings.push("Proposed APIs are not available.");
  if (editors.length > 1) warnings.push(`Only the Figma design editor API is offered (not ${editors.filter((e) => e !== "figma").join(", ")}).`);
  const menu = Array.isArray(m.menu) ? sanitizeMenu(m.menu, 0) : null;
  const manifest = {
    name,
    id: str(m.id, 100) || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60),
    api: str(m.api, 20) || "1.0.0",
    main: m.main,
    ui,
    editorType: editors,
    networkAccess: { allowedDomains, reasoning: str(net?.reasoning, 1000), devAllowedDomains },
    menu,
    documentAccess: str(m.documentAccess, 40) || null,
  };
  return { manifest, warnings };
}

function sanitizeMenu(list, depth) {
  if (depth > 3) return [];
  const out = [];
  for (const item of list.slice(0, 100)) {
    if (!isObj(item)) continue;
    if (item.separator) out.push({ separator: true });
    else if (Array.isArray(item.menu)) out.push({ name: str(item.name, 100) || "Menu", menu: sanitizeMenu(item.menu, depth + 1) });
    else if (typeof item.command === "string") out.push({ name: str(item.name, 100) || item.command, command: str(item.command, 100) });
  }
  return out;
}

/** The commands of a manifest's menu (flattened, with the submenu path), or one default command. */
export function commandsOf(manifest) {
  if (!manifest.menu?.length) return [{ command: "", name: manifest.name, path: [] }];
  const out = [];
  const walk = (items, path) => {
    for (const i of items) {
      if (i.menu) walk(i.menu, [...path, i.name]);
      else if (i.command != null) out.push({ command: i.command, name: i.name, path });
    }
  };
  walk(manifest.menu, []);
  return out.length ? out : [{ command: "", name: manifest.name, path: [] }];
}

/** A domain rule from the manifest: "*", "none", "example.com", "*.example.com", "https://api.example.com/v1/". */
function parseRule(rule) {
  const m = /^(?:(https?|wss?):\/\/)?(\*\.)?([a-z0-9.-]+|\*|localhost)(?::(\d{1,5}))?(\/[^\s?#]*)?$/i.exec(String(rule).trim());
  if (!m) return null;
  return { scheme: m[1]?.toLowerCase() || null, wild: !!m[2], host: m[3].toLowerCase(), port: m[4] || null, path: m[5] || null };
}

/** True when the manifest (and the user's approval) lets the plugin reach `url`. */
export function allowedUrl(url, manifest, { approved = false, dev = false } = {}) {
  if (!approved) return false;
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return false;
  }
  if (!/^(https?|wss?):$/.test(u.protocol) || u.username || u.password) return false;
  const rules = [...(manifest?.networkAccess?.allowedDomains || []), ...(dev ? manifest?.networkAccess?.devAllowedDomains || [] : [])];
  if (rules.includes("none")) return false;
  for (const r of rules) {
    if (r === "*") return u.protocol === "https:" || u.protocol === "wss:" || (dev && /^(localhost|127\.0\.0\.1)$/.test(u.hostname));
    const p = parseRule(r);
    if (!p) continue;
    if (p.scheme && `${p.scheme}:` !== u.protocol) continue;
    if (!p.scheme && !/^(https|wss):$/.test(u.protocol)) continue;
    const host = u.hostname.toLowerCase();
    if (p.host === "*") {
      /* any host */
    } else if (p.wild ? !(host.endsWith(`.${p.host}`) && host.length > p.host.length + 1) : host !== p.host) continue;
    if (p.port && u.port !== p.port) continue;
    if (p.path && !u.pathname.startsWith(p.path)) continue;
    return true;
  }
  return false;
}

/** True when the manifest asks for any network access. */
export const wantsNetwork = (manifest) => {
  const d = manifest?.networkAccess?.allowedDomains || [];
  return d.length > 0 && !d.includes("none");
};

/** connect-src sources for the UI frame from the allowed domains (none unless approved). */
export function connectSources(manifest, approved) {
  if (!approved || !wantsNetwork(manifest)) return "'none'";
  const out = [];
  for (const r of manifest.networkAccess.allowedDomains) {
    if (r === "*") return "https: wss:";
    const p = parseRule(r);
    if (!p || p.host === "*") continue;
    const host = `${p.wild ? "*." : ""}${p.host}${p.port ? `:${p.port}` : ""}`;
    const schemes = p.scheme ? [p.scheme] : ["https", "wss"];
    for (const s of schemes) out.push(`${s}://${host}${p.path || ""}`);
  }
  return out.length ? [...new Set(out)].join(" ") : "'none'";
}

/** The Content-Security-Policy of the plugin's UI frame: inline scripts and styles, data: and blob: media, the network only as approved. */
export function uiCsp(manifest, approved) {
  const connect = connectSources(manifest, approved);
  const img = connect === "'none'" ? "data: blob:" : `data: blob: ${connect.replace(/wss?:\/\/\S+/g, "").trim()}`.trim();
  return `default-src 'none'; script-src 'unsafe-inline' data: blob:; style-src 'unsafe-inline' data:; img-src ${img}; font-src data:; media-src data: blob:; connect-src ${connect}; frame-src 'none'; worker-src blob:; form-action 'none'; base-uri 'none'; object-src 'none'`;
}
