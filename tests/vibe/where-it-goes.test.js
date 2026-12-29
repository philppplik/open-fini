// "Stays on this device" only when it does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { vibeStore } from "../../app/src/vibe/store.js";
import { whereItGoes } from "../../app/src/ui/vibe/where-it-goes.js";

const at = (settings, overrides = {}) => whereItGoes({ settings: () => settings, overrides });
test("the sentence follows the model that is chosen, with its fallbacks", () => {
  const before = vibeStore.providers;
  vibeStore.providers = [
    { id: "on", label: "Example Cloud", baseUrl: "https://api.example.com/v1" },
    { id: "own", label: "Ollama", baseUrl: "http://localhost:11434/v1" },
    { id: "in", label: "Private AI", preset: "openfini-local", baseUrl: "" },
    { id: "agent", label: "Agent program" }, // no address: nobody knows, so it counts as a service
    { id: "trap", label: "Trap", baseUrl: "https://localhost.example.com/v1" },
  ];
  try {
    assert.equal(at({}), "What you send stays on this device.");
    assert.equal(at({ activeProvider: "in", model: "m" }), "What you send stays on this device.");
    assert.equal(at({ activeProvider: "own", model: "m" }), "What you send goes to Ollama on this device.");
    assert.equal(at({ activeProvider: "own", model: "big:cloud" }), "What you send goes to Ollama.");
    for (const [id, label] of [["on", "Example Cloud"], ["agent", "Agent program"], ["trap", "Trap"]]) assert.equal(at({ activeProvider: id, model: "m" }), `What you send goes to ${label}.`);
    const route = { activeProvider: "own", model: "m", activeRoute: "r", routes: [{ id: "r", targets: [{ providerId: "on", model: "x" }] }] };
    assert.equal(at(route), "What you send goes to Example Cloud.");
    assert.equal(at({ activeProvider: "own", model: "m" }, { activeProvider: "on", model: "y" }), "What you send goes to Example Cloud.");
  } finally {
    vibeStore.providers = before;
  }
});
