// "I've added the total" without a call (vibe/claims.js): the model is asked once, and the person sees "Nothing was
// changed". A wrong line is worse than a missing one, so most cases here are the ones where it must stay away.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedChat, rect } from "./scripted.js";
import { claimsChange, unchanged } from "../../app/src/vibe/claims.js";

// request, answer, line under the answer, claim that goes back to the model
const CASES = [
  // a change was asked for, nothing was called
  ["Add the total of all costs below the list", "I've added the total of all costs below the list.", true, true],
  ["Make the title bigger", "Done! The title is now 48 px.", true, true],
  ["Can you delete the second row?", "The second row has been deleted.", true, true],
  ["Draw a red circle in the middle", "Sure, a red circle in the middle.", true, false],
  ["Please change the background to dark blue", "Changed the background to dark blue.", true, true],
  ["Füge unter der Liste die Summe aller Kosten ein", "Ich habe die Summe aller Kosten unter der Liste eingefügt.", true, true],
  ["Mach die Überschrift größer", "Erledigt! Die Überschrift ist jetzt größer.", true, true],
  ["Kannst du bitte den Hintergrund blau färben?", "Der Hintergrund wurde blau eingefärbt.", true, true],
  ["Lösche die zweite Zeile", "Die zweite Zeile wurde gelöscht.", true, true],
  ["Zeichne einen roten Kreis in die Mitte", "Gerne, ein roter Kreis in der Mitte.", true, false],
  ["Verschiebe das Logo nach rechts", "Fertig.", true, true],
  ["Ändere die Farbe der Schrift auf Weiß", "Die Schrift ist nun weiß.", true, true],
  // questions and explanations
  ["How do I add a total below the list?", "Select the cell below the list and press the sum button.", false, false],
  ["What did you change on the page?", "I've added a circle and moved the title.", false, false],
  ["Is the title centered?", "Yes, the title is now centered.", false, false],
  ["Explain how to crop a picture", "Choose the crop tool and drag its corners.", false, false],
  ["Wie füge ich eine Summe unter der Liste ein?", "Wähle die Zelle darunter und drück auf Summe.", false, false],
  ["Was hast du geändert?", "Ich habe einen Kreis hinzugefügt.", false, false],
  ["Warum ist der Hintergrund grau?", "Die Seite ist jetzt grau, weil sie keine Füllung hat.", false, false],
  ["Danke, die Überschrift passt!", "Gerne. Fertig!", false, false],
  // texts for the chat
  ["Write a headline for my poster", "I've made it short: “Jazz under the stars”.", false, false],
  ["Create a list of names for a cafe", "I've created a list:\n- Ember\n- Oak\n- Harbor", false, false],
  ["Schreib mir einen Text über Bienen", "Ich habe einen kurzen Text erstellt: Bienen fliegen weit.", false, false],
  ["Mach den Text kürzer", "Hier ist der Text: Bienen fliegen weit.", false, false],
  ["Correct this sentence: He go home", "I've corrected it: He goes home.", false, false],
  ["A flyer", "Done.", false, false],
  // the answer says itself that nothing happened, or asks
  ["Delete the second row", "I can't delete it: the table is protected.", false, false],
  ["Add a circle", "How large should the circle be?", false, false],
  ["Lösche die zweite Zeile", "Das kann ich hier leider nicht.", false, false],
  ["Mach den Hintergrund blau", "Der Hintergrund ist bereits blau.", false, false],
  ["Zeichne einen Kreis", "Wie groß soll der Kreis sein?", false, false],
  // only looking was wanted
  ["Look at the page, but do not change anything", "The title is now the largest element.", false, false],
  ["Schau dir die Seite an, ohne etwas zu ändern", "Alles ist nun gut lesbar.", false, false],
];

test("the line and the claim, in English and German", () => {
  for (const [request, answer, line, claim] of CASES) {
    assert.equal(unchanged({ request, answer, tried: 0 }), line, `line: ${request} / ${answer}`);
    assert.equal(claimsChange(request, answer), claim, `claim: ${request} / ${answer}`);
    assert.equal(unchanged({ request, answer, tried: 1 }), false, "something was tried");
  }
});

const ASK = "Add a circle below the title";
const CLAIM = "I've added a circle below the title.";
const line = (c) => c.session.runStatus.nothing;

test("a claim without a call goes back once; the work that follows counts", async () => {
  const c = scriptedChat((n) => [{ text: CLAIM }, { calls: [rect(1)] }, { text: CLAIM }][n - 1]);
  await c.session.send(ASK);
  assert.match(c.provider.requests[1].messages.at(-1).content, /nothing has changed in this run/);
  assert.equal(c.last().reason, "answered");
  assert.equal(line(c), false);
});

test("a claim that is repeated ends as incomplete, also after only looking", async () => {
  const c = scriptedChat((n) => (n === 1 ? { calls: [{ name: "describe_page", input: {} }, { name: "set_studio", input: { studio: "vector" } }] } : { text: CLAIM }));
  await c.session.send(ASK);
  assert.equal(c.last().reason, "incomplete");
  assert.match(c.last().message, /Nothing was changed/);
  assert.equal(c.provider.requests.length, 3);
});

test("an honest answer after the check ends well and needs no line", async () => {
  const c = scriptedChat((n) => ({ text: n === 1 ? CLAIM : "It is not done: I cannot find the title." }));
  await c.session.send(ASK);
  assert.equal(c.last().reason, "answered");
  assert.equal(line(c), false);
});

test("no claim, no call: the line stands under the answer", async () => {
  const c = scriptedChat(() => ({ text: "A circle below the title." }));
  await c.session.send(ASK);
  assert.equal(c.provider.requests.length, 1);
  assert.equal(line(c), true);
});

test("no line: a change that failed, a file, a sub-agent, a run that goes on", async () => {
  for (const calls of [
    [{ name: "delete_layers", input: { ids: ["gone"] } }],
    [{ name: "no_such_tool", input: {} }],
    [{ name: "write_file", input: { path: "a.txt", content: "x" } }],
    [{ name: "call_tool", input: { name: "write_file", input: { path: "a.txt", content: "x" } } }],
    [{ name: "spawn_agent", input: { role: "helper", task: "Look" } }],
  ]) {
    const c = scriptedChat((n) => (n === 1 ? { calls } : { text: "A circle below the title." }));
    await c.session.send(ASK);
    assert.equal(line(c), false, calls[0].name);
  }
});
