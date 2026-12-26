// The pieces of the Café Aurora family, in the order of the gallery (app/src/templates/aurora.js lists them too).
import * as canvas from "./canvas.mjs";
import * as office from "./office.mjs";
import * as web from "./web.mjs";

export const PIECES = [
  { id: "brand", studio: "vector", make: (t) => ({ code: canvas.brand(t) }) },
  { id: "icons", studio: "vector", make: (t) => ({ code: canvas.icons(t) }) },
  { id: "photo", studio: "pixel", uses: ["harbor.jpg"], make: (t) => ({ code: canvas.photo(t) }) },
  { id: "post", studio: "pixel", uses: ["post.jpg"], make: (t) => ({ code: canvas.post(t) }) },
  { id: "poster", studio: "layout", make: (t) => ({ code: canvas.poster(t) }) },
  { id: "menu", studio: "layout", uses: ["band.jpg"], make: (t) => ({ code: canvas.menu(t) }) },
  { id: "site", studio: "code", window: { w: 1440, h: 1000 }, make: web.site, shoot: web.shootPreview, thumb: { part: [0, 0, 1, 1] } },
  { id: "app", studio: "code", window: { w: 1440, h: 2000 }, make: web.app, shoot: web.shootPreview },
  { id: "letter", studio: "office", uses: ["foot.jpg"], make: (t) => ({ code: office.letter(t) }), look: "office", thumb: { part: [0, 0, 1, 0.56] } },
  { id: "prices", studio: "office", make: (t) => ({ code: office.prices(t) }), look: "office" },
  { id: "slides", studio: "office", uses: ["island.slide.jpg", "jetty.slide.jpg", "fire.slide.jpg"], make: (t) => ({ code: office.slides(t) }), shoot: office.shootSlides, thumb: { part: [0, 0, 0.5, 1 / 3] } },
  { id: "prototype", studio: "proto", uses: ["phone.jpg", "phone-menu.jpg"], make: (t) => ({ code: office.prototype(t) }), shoot: office.shootScreens },
  { id: "opener", studio: "scene", uses: ["opener.jpg"], make: (t) => ({ code: office.opener(t) }), look: 5 },
];
