// The gate for untrusted asset SVG (app/src/assets/svg.js): hostile files, what survives, and one-color icons.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanSvg, AssetError, SVG_LIMITS } from "../../app/src/assets/svg.js";
import { iconSvg } from "../../app/src/assets/iconify.js";
import { importInto } from "../../app/src/engine/proto/import/index.js";
import { starterModel } from "../../app/src/proto/host.js";

const wrap = (body, attrs = 'viewBox="0 0 24 24"') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attrs}>${body}</svg>`;
const OK = '<path d="M2 2h20v20H2z"/>';

/** Everything here has a harmless shape next to the attack, so a pass means the attack was removed, not the file. */
const HOSTILE = {
  script: `<script>alert(1)</script>${OK}`,
  "script in CDATA": `<script><![CDATA[alert(1)]]></script>${OK}`,
  "namespaced script": `<svg:script xmlns:svg="http://www.w3.org/2000/svg">alert(1)</svg:script>${OK}`,
  "event handlers": `<g onload="alert(1)" onclick="alert(1)"><path d="M2 2h20v20H2z" onmouseover="alert(1)"/></g>`,
  "javascript link": `<a href="javascript:alert(1)" xlink:href="javascript:alert(1)">${OK}</a>`,
  "foreign content": `<foreignObject><iframe src="https://evil.example/"/><img src="x" onerror="alert(1)"/></foreignObject>${OK}`,
  "remote image": `<image href="https://evil.example/track.png" width="5" height="5"/>${OK}`,
  "remote use": `<use href="https://evil.example/x.svg#a"/>${OK}`,
  "style sheet": `<style>@import url(https://evil.example/x.css); path{fill:url(https://evil.example/)}</style>${OK}`,
  "style attribute": `<path d="M2 2h20v20H2z" style="fill:url(https://evil.example/#a);background:url(javascript:alert(1))"/>`,
  "paint server elsewhere": `<path d="M2 2h20v20H2z" fill="url(https://evil.example/#a)" stroke="url('//evil.example')"/>`,
  "attribute breakout": `<path d="M2 2h20v20H2z" fill="&quot;/&gt;&lt;script&gt;alert(1)&lt;/script&gt;"/>`,
  "path breakout": `<path d="M0 0&quot; onload=&quot;alert(1)"/>${OK}`,
  "animated link": `<a>${OK}<animate attributeName="href" to="javascript:alert(1)" fill="freeze"/><set attributeName="onclick" to="alert(1)" fill="freeze"/></a>`,
  "gradient breakout": `<linearGradient id="g" x1="0&quot; onload=&quot;alert(1)"><stop offset="0" stop-color="&quot;&gt;&lt;script&gt;"/><stop offset="1" stop-color="red"/></linearGradient><path d="M2 2h20v20H2z" fill="url(#g)"/>`,
  "prototype names": `<path d="M2 2h20v20H2z" fill="constructor" __proto__="x" style="__proto__:x;constructor:y"/>`,
};

for (const [name, body] of Object.entries(HOSTILE)) {
  test(`hostile SVG: ${name}`, () => {
    const { svg } = cleanSvg(wrap(body));
    assert.match(svg, /<path d="M/);
    assert.doesNotMatch(svg, /script|alert|evil|javascript|foreign|<image|<use|<style|style=|\son\w+=|href|import|iframe/i);
    // only what the gate itself writes
    assert.deepEqual([...svg.matchAll(/<([a-zA-Z]+)/g)].map((m) => m[1]).filter((t) => !["svg", "defs", "linearGradient", "stop", "path"].includes(t)), []);
  });
}

test("entities and DTDs are not expanded", () => {
  const lol = `<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;"><!ENTITY x SYSTEM "file:///etc/passwd">]>`;
  const { svg } = cleanSvg(`${lol}${wrap(`<title>&b;&x;</title>${OK}`)}`);
  assert.doesNotMatch(svg, /aaaa|passwd|ENTITY/);
});

test("cycles, doubling references, depth and size are limited", () => {
  assert.throws(() => cleanSvg(wrap('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>')), AssetError);
  let bomb = `<g id="l0">${OK}</g>`;
  for (let i = 1; i < 30; i++) bomb += `<g id="l${i}">${`<use href="#l${i - 1}"/>`.repeat(10)}</g>`;
  assert.throws(() => cleanSvg(wrap(`${bomb}<use href="#l7"/>`)), (e) => e.code === "too-large");
  assert.throws(() => cleanSvg(wrap(`${"<g>".repeat(200)}${OK}${"</g>".repeat(200)}`)));
  assert.throws(() => cleanSvg(wrap(OK.repeat(SVG_LIMITS.elements + 10))));
  assert.throws(() => cleanSvg(wrap(`<!--${"x".repeat(SVG_LIMITS.bytes)}-->${OK}`)), (e) => e.code === "too-large");
});

test("files that are not usable say why", () => {
  assert.throws(() => cleanSvg(""), (e) => e.code === "empty");
  assert.throws(() => cleanSvg("<html><body>404</body></html>"), (e) => e.code === "format");
  assert.throws(() => cleanSvg(wrap("<text>hi</text>")), (e) => e.code === "empty");
  assert.throws(() => cleanSvg(wrap('<path d="M0 0h5v5z" fill="none"/>')), (e) => e.code === "empty");
  const odd = cleanSvg(wrap(OK, 'viewBox="0 0 NaN 1e99" width="-3" height="Infinity"'));
  assert.ok(odd.width > 0 && odd.height > 0 && Number.isFinite(odd.width * odd.height));
});

test("a one-color icon takes the color and becomes few layers", () => {
  const lines = '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 2h4"/><circle cx="12" cy="12" r="3"/><line x1="1" y1="1" x2="4" y2="4"/></g>';
  const a = cleanSvg(wrap(lines), { color: "#ff0000" });
  assert.equal(a.mono, true);
  assert.equal(a.svg.match(/<path/g).length, 1);
  assert.match(a.svg, /stroke="#ff0000" stroke-width="2" stroke-linecap="round"/);
  // fills that touch stay apart: joining them could cut holes
  const b = cleanSvg(wrap('<path fill="currentColor" d="M0 0h10v10H0z"/><path fill="currentColor" d="M5 5h10v10H5z"/>'));
  assert.equal(b.svg.match(/<path/g).length, 2);
  const c = cleanSvg(wrap('<path fill="currentColor" d="M0 0h4v4H0z"/><path fill="currentColor" d="M10 10h4v4h-4z"/>'));
  assert.equal(c.svg.match(/<path/g).length, 1);
});

test("colored icons keep their colors, gradients and matrices", () => {
  const r = cleanSvg(wrap('<defs><linearGradient id="x"><stop offset="0" stop-color="#f00"/><stop offset="100%" stop-color="blue" stop-opacity=".5"/></linearGradient></defs><rect width="10" height="10" fill="url(#x)" transform="translate(2 3)"/><circle cx="5" cy="5" r="2" fill="#0f0"/>'), { color: "#123456" });
  assert.equal(r.mono, false);
  assert.match(r.svg, /<linearGradient id="g0">.*stop-color="blue" stop-opacity="\.5"/);
  assert.match(r.svg, /fill="url\(#g0\)" transform="matrix\(1 0 0 1 2 3\)"/);
  assert.match(r.svg, /fill="#0f0"/);
  assert.doesNotMatch(r.svg, /123456/);
});

test("self-drawing icons are placed finished", () => {
  const r = cleanSvg(wrap('<path fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="18" stroke-dashoffset="18" d="M3 3h18"><animate fill="freeze" attributeName="stroke-dashoffset" dur="0.2s" values="18;0"/></path>'));
  assert.doesNotMatch(r.svg, /dash/);
});

test("masks are reported", () => {
  const r = cleanSvg(wrap(`<mask id="m">${OK}</mask><path d="M2 2h20v20H2z" mask="url(#m)"/>`));
  assert.equal(r.svg.match(/<path/g).length, 1, "the mask itself is not drawn");
  assert.equal(r.notes.length, 1);
});

test("Iconify data: aliases, offsets, turns and flips", () => {
  const data = { width: 24, height: 16, icons: { a: { body: '<path d="M0 0h4v2H0z"/>' } }, aliases: { r: { parent: "a", rotate: 1 }, f: { parent: "a", hFlip: true }, loop: { parent: "loop" }, bad: { parent: "constructor" } } };
  assert.equal(iconSvg(data, "nope"), null);
  assert.equal(iconSvg(data, "loop"), null);
  assert.equal(iconSvg(data, "bad"), null);
  assert.equal(iconSvg(data, "__proto__"), null);
  const r = cleanSvg(iconSvg(data, "r"));
  assert.deepEqual([r.width, r.height], [16, 24]);
  const box = (svg) => {
    const n = importInto(starterModel({ starter: "blank" }), { name: "x", text: svg, from: "svg" }).ops[0].children[0].fields;
    return [n.x, n.y, n.w.value, n.h.value];
  };
  assert.deepEqual(box(r.svg), [14, 0, 2, 4], "a quarter turn clockwise moves the top-left corner to the top right");
  assert.deepEqual(box(cleanSvg(iconSvg(data, "f")).svg), [20, 0, 4, 2]);
});
