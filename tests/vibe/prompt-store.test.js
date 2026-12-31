// Recent and saved prompts: no secrets among them, stored with the chats (so the app lock covers them), can be emptied
// and switched off; the lists of older versions move over from localStorage, which the lock does not cover.
import test from "node:test";
import assert from "node:assert/strict";
import { isProtectedKey } from "../../app/src/core/storage.js";

const old = new Map();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k) => old.get(k) ?? null, setItem: (k, v) => old.set(k, v), removeItem: (k) => old.delete(k) } });
const P = await import("../../app/src/ui/vibe/prompt-store.js");
const { vibeStore } = await import("../../app/src/vibe/store.js");

const fake = (...parts) => parts.join(""); // put together here, so that no scanner takes the examples for real keys
const SECRETS = [
  `Use ${fake("sk-", "proj-abcdefghijkl1234")} for the picture`,
  `My key: ${fake("AI", "za", "b".repeat(35))}`,
  `push with ${fake("gh", "p_", "a1".repeat(18))}`,
  `pay with ${fake("sk_", "live_", "a1".repeat(12))}`,
  `deploy to https://anna:geheim@example.org/dav`,
  "Log in, password: hunter2",
  "the password is hunter2",
  "Mein Passwort lautet geheim",
  "Der Schlüssel ist 1234",
  fake("-----BEGIN ", "PRIVATE KEY-----\nabc\n-----END ", "PRIVATE KEY-----"),
];
const PLAIN = ["Make the logo blue", "Write to anna@example.org that the poster is done", "Add a password field to the form", "Schreib einen Text über Schlüssel und Schlösser", "Open C:\\Users\\Anna\\poster.ofini"];

test("a message with a key or a password is not kept", async () => {
  await vibeStore.load();
  for (const s of SECRETS) assert.equal(P.holdsSecret(s), true, s.slice(0, 20));
  for (const s of PLAIN) assert.equal(P.holdsSecret(s), false, s);
  for (const s of [...SECRETS, ...PLAIN, PLAIN[0]]) P.rememberPrompt(s);
  assert.deepEqual(P.recentPrompts(), [PLAIN[0], ...PLAIN.slice(1).reverse()]);
});

test("the list can be emptied and switched off", async () => {
  await P.clearRecentPrompts();
  assert.deepEqual(P.recentPrompts(), []);
  P.rememberPrompt("Make the logo red");
  await P.keepRecentPrompts(false);
  P.rememberPrompt("Make the logo green");
  assert.deepEqual([P.recentPrompts(), vibeStore.prompts.recent], [[], []]);
  await P.keepRecentPrompts(true);
  P.rememberPrompt("Make the logo green");
  assert.deepEqual(P.recentPrompts(), ["Make the logo green"]);
});

test("the old lists move over once, without secrets, and leave localStorage", async () => {
  await P.clearRecentPrompts();
  old.set("of-vibe-recent-prompts", JSON.stringify(["Older one", SECRETS[0], 5]));
  old.set("of-vibe-saved-prompts", JSON.stringify([{ name: "Flyer", text: "Make a flyer" }, "junk"]));
  await P.migratePrompts();
  assert.deepEqual([P.recentPrompts(), P.savedPrompts()], [["Older one"], [{ name: "Flyer", text: "Make a flyer" }]]);
  assert.equal(old.size, 0);
  old.set("of-vibe-recent-prompts", "{damaged");
  await P.migratePrompts();
  assert.deepEqual([P.recentPrompts(), old.size], [["Older one"], 0]);
  await P.savePrompt("Flyer", "Make a bigger flyer");
  assert.deepEqual(P.savedPrompts(), [{ name: "Flyer", text: "Make a bigger flyer" }]);
});

test("the app lock covers them, Delete AI data removes them", async () => {
  assert.ok(isProtectedKey("vibe.prompts"));
  old.set("of-vibe-saved-prompts", "[]");
  await vibeStore.clearAll();
  assert.deepEqual([vibeStore.prompts, old.size], [{ recent: [], saved: [] }, 0]);
});
