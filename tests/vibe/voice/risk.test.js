// What needs a confirmation, and which sentences give it.
import test from "node:test";
import assert from "node:assert/strict";
import { answers, approvalAsk, dialogAsk, makeAsk, riskOf } from "../../../app/src/vibe/voice-risk.js";
import { isYes } from "../../../app/src/vibe/grave.js";

const cmd = (id, label, access = "write") => ({ step: { do: "command", id }, command: { id, label, access } });

test("deleting, sharing, settings and foreign code ask; the rest does not", () => {
  assert.deepEqual(riskOf({ step: { do: "object", op: "delete" }, names: ["Logo"] }), { verb: "delete", object: "Logo" });
  assert.equal(riskOf({ step: { do: "object", op: "bigger" }, names: ["Logo"] }), null);
  assert.equal(riskOf(cmd("edit.delete", "Delete")).verb, "delete");
  assert.deepEqual(riskOf({ ...cmd("collab.share", "Share Document to Room"), names: ["Flyer"] }).object, "Flyer");
  assert.equal(riskOf(cmd("security.offline", "Offline Mode")).verb, "change");
  assert.equal(riskOf(cmd("ext.demo.go", "Go")).verb, "run");
  const leave = makeAsk(riskOf(cmd("collab.leave", "Leave Room")), "en");
  assert.equal(leave.say, "Leave Room");
  assert.equal(answers("leave room", leave, "en"), "yes");
  assert.notEqual(answers("leave", leave, "en"), "yes");
  assert.equal(makeAsk(riskOf(cmd("sheet.clear", "Clear Contents")), "en").say, "delete Contents");
  assert.equal(makeAsk(riskOf(cmd("x.y", "Publish it", "external")), "en").say, "Publish it");
  for (const id of ["view.zoomIn", "file.save", "edit.copy", "world.add.box"]) assert.equal(riskOf(cmd(id, "Something")), null, id);
  assert.equal(riskOf({ step: { do: "studio", id: "world" } }), null);
});

test("the sentence names the thing, in both languages", () => {
  const en = makeAsk({ verb: "delete", object: "Summer Festival" }, "en");
  assert.equal(en.say, "delete Summer Festival");
  for (const s of ["delete Summer Festival", "Yes, delete the summer festival", "remove summer festival", "delete summer festivals"]) assert.equal(answers(s, en, "en"), "yes", s);
  const de = makeAsk({ verb: "delete", object: "Sommerfest" }, "de");
  assert.equal(de.say, "lösche Sommerfest");
  for (const s of ["lösche Sommerfest", "ja, lösch das Sommerfest", "Sommerfest löschen"]) assert.equal(answers(s, de, "de"), "yes", s);
});

test("a yes, a different name, talk around it and a negation never confirm", () => {
  const ask = makeAsk({ verb: "delete", object: "Logo" }, "en");
  for (const s of ["yes", "ok", "do it", "allow", "ja", "delete it", "delete"]) assert.notEqual(answers(s, ask, "en"), "yes", s);
  for (const s of ["delete the photo", "do not delete the logo", "never delete the logo", "she said delete the logo", "and then they delete the logo from the page", "logo", "the logo is nice"]) assert.notEqual(answers(s, ask, "en"), "yes", s);
  for (const s of ["no", "cancel", "stop", "nein", "abbrechen"]) assert.equal(answers(s, ask, "en"), "no", s);
});

test("a studio that is switched off is a setting", () => {
  const ask = makeAsk(riskOf({ step: { do: "studio", id: "world", off: true }, names: ["World Studio"] }), "en");
  assert.equal(ask.say, "turn World Studio on");
  for (const s of ["turn World Studio on", "turn on World Studio", "switch on the World Studio"]) assert.equal(answers(s, ask, "en"), "yes", s);
  assert.equal(answers("schalte das World Studio ein", makeAsk({ verb: "on", object: "World Studio" }, "de"), "de"), "yes");
  assert.notEqual(answers("open World Studio", ask, "en"), "yes");
});

test("nothing to name means a click", () => {
  const ask = makeAsk(approvalAsk({ name: "publish_site", reason: "Publish now?" }), "en");
  assert.equal(ask.say, "");
  for (const s of ["yes", "allow", "allow it", "allow publish"]) assert.notEqual(answers(s, ask, "en"), "yes", s);
  assert.equal(makeAsk(approvalAsk({ name: "run_command", reason: "Run “npm install”?" }), "en").say, "", "a command line is never approved by ear");
  assert.equal(makeAsk(approvalAsk({ name: "computer", reason: "Click “Pay now”?" }), "en").say, "");
  assert.equal(makeAsk(approvalAsk({ name: "git_branch", reason: "Delete the branch “summer”?" }), "en").say, "allow summer");
  assert.equal(makeAsk(approvalAsk({ name: "add_shape", reason: "Allow “add_shape”?" }), "en").say, "", "the name of a tool is not a thing");
  assert.equal(makeAsk(approvalAsk({ name: "add_shape", input: { name: "Sticker" }, reason: "Allow “add_shape”?" }), "en").say, "allow Sticker");
  assert.equal(makeAsk(dialogAsk({ title: "Close?", message: "Continue?", ok: "OK" }), "en").say, "");
  assert.equal(makeAsk(dialogAsk({ title: "Delete", message: "Delete the page “Prices”?", ok: "Delete" }), "en").say, "Delete Prices");
});

test("agreement is known in its near forms, a sentence that says something is not", () => {
  for (const x of ["Okay.", "Ja bitte!", "okay mach", "yep", "sure", "ja, okay", "ja mach das jetzt", "yes, go ahead", "of course", "in Ordnung", "weiter"]) assert.equal(isYes(x), true, x);
  for (const x of ["", "bitte", "nein", "grün", "Ja, senden", "rückgängig", "mach das Logo blau", "go to layout"]) assert.equal(isYes(x), false, x);
});
