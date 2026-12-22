// Icon Source: a source for the Asset Library (permission "assets"). It starts when the library opens (activation event
// "onAssets"), answers searches from its own list and hands over the SVG of one icon at a time.
//
// To offer the icons of a server instead, ask for its address ("network:https://icons.example.com") and use
// openfini.network.fetch in search and load. OpenFini keeps only shapes, colors and gradients of what load returns.

const ICONS = {
  sprout: { words: "plant leaf nature garden grow", d: '<path d="M12 21v-9"/><path d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6z"/><path d="M12 10c0-3 2-5 6-5 0 3-2 5-6 5z"/>' },
  mug: { words: "coffee tea drink cup break", d: '<path d="M5 8h11v8a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M16 10h2a2 2 0 0 1 0 5h-2"/><path d="M8 3v2"/><path d="M12 3v2"/>' },
  kite: { words: "fly wind play toy", d: '<path d="M14 3l6 7-8 7-5-8z"/><path d="M12 17c-1 4-4 1-5 4"/>' },
  lantern: { words: "light lamp night camp", d: '<rect x="7" y="8" width="10" height="11" rx="2"/><path d="M9 8a3 3 0 0 1 6 0"/><path d="M12 11v5"/><path d="M6 21h12"/>' },
};

async function activate(openfini) {
  await openfini.assets.registerSource({
    id: "campfire",
    name: "Campfire Icons",
    description: "Four line icons that come with this example extension.",

    search({ query, limit }) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return Object.entries(ICONS)
        .filter(([name, icon]) => words.every((w) => `${name} ${icon.words}`.includes(w)))
        .slice(0, limit)
        .map(([name]) => ({ id: name, name, set: "Campfire Icons", author: "OpenFini examples", license: "CC0-1.0" }));
    },

    load({ id }) {
      if (!Object.hasOwn(ICONS, id)) throw new Error(`There is no icon “${id}”.`);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[id].d}</svg>`;
      return { svg, mono: true }; // one color: the icon follows the text or fill color
    },
  });
}
