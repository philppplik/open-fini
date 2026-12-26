// The pictures of the Café Aurora templates: Aurora Isle, the template of World Studio, seen by its own cameras. They
// are kept next to this file, so the pieces can be built again without a graphics card.

export const SHOTS = {
  island: { size: [2000, 1250], eye: [12.8, 1, 13.8], target: [-2.3, 3.3, 2.2], fov: 38, quality: 0.8 },
  harbor: { size: [1200, 1500], eye: [5.4, 0.95, 9.6], target: [1.2, 2.3, 2.2], fov: 46, quality: 0.8 },
  jetty: { size: [1600, 1200], eye: [5.8, 1.3, 8.2], target: [3.2, 0.3, 5.9], fov: 36, quality: 0.8, width: 1200 },
  fire: { size: [1600, 1200], eye: [6.6, 1, 5.3], target: [3.3, 0.25, 3.05], fov: 44, quality: 0.78 },
  day: { size: [1600, 900], eye: [6.2, 1.25, 8.6], target: [1.6, 0.9, 2.6], fov: 38, quality: 0.86 },
};

/** JPEG copies for the pieces, cut to size: `part` is x, y, width and height in shares of the picture. */
export const CROPS = {
  "harbor.jpg": { from: "day", w: 1600, quality: 0.9 },
  "post.jpg": { from: "harbor", w: 1080, quality: 0.88 },
  "band.jpg": { from: "island", w: 1600, part: [0.2, 0.3, 0.8, 0.5376] },
  "island.slide.jpg": { from: "island", w: 1600, part: [0, 0.05, 1, 0.9] },
  "jetty.slide.jpg": { from: "jetty", w: 1000, ratio: 480 / 540 },
  "fire.slide.jpg": { from: "fire", w: 1600, ratio: 16 / 9 },
  "foot.jpg": { from: "island", w: 1200, part: [0.18, 0.42, 0.82, 0.48], ratio: 1200 / 330 },
  "phone.jpg": { from: "harbor", w: 780, part: [0, 0.12, 1, 0.82], ratio: 390 / 500 },
  "phone-menu.jpg": { from: "fire", w: 780, ratio: 390 / 210 },
  "opener.jpg": { from: "island", w: 1920, part: [0, 0.05, 1, 0.9] },
};
