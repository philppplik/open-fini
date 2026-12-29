toolPanel(openfini, TOOLS.make, {
  insert: "",
  intro: tr("Patterns that repeat without a seam, for backgrounds, wrapping paper and websites."),
  actions: [
    { label: tr("Random colors"), run: (v, ui) => {
      const h = Math.random() * 360;
      const c = (dh, s, l) => hslHex((h + dh) % 360, s, l);
      ui.set({ background: c(0, 0.35, 0.93), color1: c(0, 0.5, 0.35), color2: c(150 + Math.random() * 60, 0.6, 0.6), color3: c(40, 0.65, 0.75), seed: Math.ceil(Math.random() * 9999) });
    } },
    { label: tr("Copy CSS"), title: tr("For the background of a website"), run: async (v) => ((await openfini.ui.copyText(css(v))) ? tr("Copied.") : tr("Select the text and copy it.")) },
  ],
});

function hslHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const x = (n) => Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, "0");
  return `#${x(0)}${x(8)}${x(4)}`;
}
