// Questions to the person about single steps of an agent (docs/mcp-server.md ▸ Permissions). Pure: `ask` shows the
// prompt. The answer belongs to exactly one call: same agent, tool, document and input. A client that gave up waiting
// repeats the call and gets the answer that came meanwhile, once.
//
//   createApprovals({ ask, now }) → { approve(client, q) → { answer: Promise<boolean>, take() → boolean }, waiting() → [{ client, tool }], clear(client) }
//
//   * One prompt at a time per client; the next one waits. Nothing an agent sends can answer a prompt.
//   * "No" holds for ten minutes for the same tool and document, so an agent cannot wear a person down.
//   * "Yes" is used up by one call and expires after five minutes. It holds for the document as it was: the version is
//     part of the question (`q.version`), and so is what the tool itself asks (`q.asks`, with the real destination).
//   * clear() also drops the questions that nobody has seen yet; `ask` gets still() to find that out.

const YES_MS = 5 * 60 * 1000;
const NO_MS = 10 * 60 * 1000;
const MAX_WAITING = 5;
const NO = Object.freeze({ answer: Promise.resolve(false), take: () => true });

export function createApprovals({ ask, now = () => Date.now(), onChange = () => {} }) {
  const open = new Map(); // key → { client, tool, promise, at, answer }
  const refused = new Map(); // client + tool + document → until
  const chains = new Map(); // client → the last prompt

  const keyOf = (client, q) => JSON.stringify([client, q.tool, q.doc?.id || "", q.version ?? null, q.asks || "", q.input ?? ""]);
  const refusalOf = (client, q) => JSON.stringify([client, q.tool, q.doc?.id || ""]);

  function approve(client, q) {
    const no = refused.get(refusalOf(client, q));
    if (no && no > now()) return NO;
    const key = keyOf(client, q);
    let e = open.get(key);
    if (e && e.answer !== undefined && now() - e.at > YES_MS) {
      open.delete(key);
      e = null;
    }
    if (!e) {
      if ([...open.values()].filter((x) => x.client === client && x.answer === undefined).length >= MAX_WAITING) return NO;
      e = { client, tool: q.tool, at: now(), answer: undefined };
      const before = chains.get(client) || Promise.resolve();
      e.promise = before.then(() => !e.gone && ask({ client, ...q, still: () => !e.gone })).then((v) => v === true, () => false).then((ok) => {
        if (e.gone) return false;
        e.answer = ok;
        e.at = now();
        if (!ok) {
          refused.set(refusalOf(client, q), now() + NO_MS);
          open.delete(key);
        }
        onChange();
        return ok;
      });
      chains.set(client, e.promise);
      open.set(key, e);
      onChange();
    }
    // the call that sees a yes takes it; one that gave up waiting leaves it for its repetition. Of two equal calls that
    // wait together only the first one gets it.
    return { answer: e.promise, take: () => open.get(key) === e && open.delete(key) };
  }

  return {
    approve,
    waiting: () => [...open.values()].filter((e) => e.answer === undefined).map(({ client, tool }) => ({ client, tool })),
    clear(client) {
      for (const [k, e] of open) {
        if (e.client !== client) continue;
        e.gone = true;
        open.delete(k);
      }
      for (const k of refused.keys()) if (JSON.parse(k)[0] === client) refused.delete(k);
    },
  };
}
