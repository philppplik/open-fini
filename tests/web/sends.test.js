// Can the code of a website project send something away? (engine/web/sends.js; preview_interact asks the person then)
import test from "node:test";
import assert from "node:assert/strict";
import { sendsOut } from "../../app/src/engine/web/sends.js";

const js = (code) => sendsOut([["app.js", code]]);

test("requests to another place are found, with the place", () => {
  for (const [code, host] of [
    ['fetch("https://api.example.com/x", { method: "POST" })', "api.example.com"],
    ["navigator.sendBeacon('//log.example.com/a', d)", "log.example.com"],
    ['new WebSocket("wss://chat.example.com")', "chat.example.com"],
    ['const x = new XMLHttpRequest(); x.open("POST", "https://a.example.com")', "a.example.com"],
    ['axios.post("https://b.example.com", d)', "b.example.com"],
    ['location.href = "mailto:me@example.com?body=" + v', "mailto"],
    ['new Image().src = "https://pixel.example.com/?q=" + v', "pixel.example.com"],
    ['window.open("https://c.example.com")', "c.example.com"],
    ['<script src="https://widget.example.com/w.js"></script>', "widget.example.com"],
  ]) assert.deepEqual(js(code), { can: true, hosts: [host] }, code);
});

test("an address worked out while the page runs counts, too", () => {
  for (const code of ["fetch(url)", "fetch(`${API}/save`)", 'emailjs.send("a", "b")']) assert.equal(js(code).can, true, code);
});

test("a form with an address sends nothing by itself, form.submit() does", () => {
  const form = '<form action="https://forms.example.com/a" method="post"><button>Go</button></form>';
  assert.equal(sendsOut([["index.html", form]]).can, false, "the preview stops it");
  assert.deepEqual(sendsOut([["index.html", form], ["app.js", "f.submit()"]]), { can: true, hosts: ["forms.example.com"] });
});

test("what stays on the page does not count", () => {
  for (const code of ['fetch("data/menu.json")', 'fetch("./a.json")', 'fetch("data:text/plain,a")', 'import x from "https://esm.sh/lit"', 'form.addEventListener("submit", (e) => { e.preventDefault(); out.textContent = "Thanks"; })', 'img.src = "a.png"', "dialog.open = true", 'location.hash = "#a"', '<a href="https://example.com">x</a>']) assert.deepEqual(js(code), { can: false, hosts: [] }, code);
  assert.equal(sendsOut([["notes.md", 'fetch("https://a.example.com")']]).can, false);
});
