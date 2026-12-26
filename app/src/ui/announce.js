// Speaks for a screen reader without chattering: it hears the latest text, at most every `gap` ms.
//   announcer(say, gap) → (text, urgent?) => void      `say` writes into a live region; urgent text and "" go at once
export function announcer(say, gap = 8000, now = Date.now) {
  let at = -Infinity;
  let said = "";
  let next = "";
  let timer = 0;
  const flush = () => {
    clearTimeout(timer);
    timer = 0;
    if (next === said) return;
    at = now();
    say((said = next));
  };
  return (text, urgent = false) => {
    next = text;
    if (urgent || !text || now() - at >= gap) return flush();
    timer ||= setTimeout(flush, gap - (now() - at));
  };
}
