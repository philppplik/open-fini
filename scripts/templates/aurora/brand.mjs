// The small design system of the Café Aurora templates: colors, typefaces, the mark, and drawings that several pieces
// share. The café does not exist; its prices and its numbers are invented.

export const C = { night: "#141a3a", dusk: "#2b2559", cream: "#f8ecda", paper: "#fdf6ec", coral: "#f2785c", rust: "#a83a22", mint: "#7fe3c8", violet: "#9d8cf8", peach: "#ffb27c", line: "#d9c9b2" };
export const DISPLAY = "Domitian";
export const TEXT = "Inter";

const STEAM = [
  "M386 468 C338 392 424 330 388 236 C372 194 384 150 420 116 C414 158 424 190 440 230 C476 320 398 384 434 468 Z",
  "M476 468 C424 376 520 304 480 190 C462 138 476 84 520 40 C512 94 524 134 542 184 C584 296 490 372 532 468 Z",
  "M574 468 C526 392 612 330 576 236 C560 194 572 150 608 116 C602 158 612 190 628 230 C664 320 586 384 622 468 Z",
];
const HANDLE = "M716 552 C806 534 846 590 818 650 C794 700 734 716 668 704 L690 662 C730 668 764 658 778 628 C792 598 768 584 708 596 Z";
const CUP = "M272 516 L728 516 C728 652 664 772 548 772 L452 772 C336 772 272 652 272 516 Z";
const SAUCER = "M232 808 C400 822 600 822 768 808 C748 848 704 858 660 858 L340 858 C296 858 252 848 232 808 Z";

/** The mark: a cup whose steam is an aurora. `one` draws it in a single color. */
export function mark(size = 1000, { cup = C.cream, one = null, crop = false } = {}) {
  const box = crop ? "200 20 660 860" : "0 0 1000 1000";
  const [w, h] = crop ? [(size * 660) / 860, size] : [size, size];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${box}">
  ${one ? "" : `<defs><linearGradient id="a" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${C.peach}"/><stop offset=".42" stop-color="${C.mint}"/><stop offset="1" stop-color="${C.violet}"/></linearGradient></defs>`}
  ${STEAM.map((d) => `<path d="${d}" fill="${one ?? "url(#a)"}"/>`).join("")}
  <path d="${HANDLE}" fill="${one ?? cup}"/><path d="${CUP}" fill="${one ?? cup}"/><path d="${SAUCER}" fill="${one ?? C.coral}"/>
</svg>`;
}

/** The island from above, as a drawing. Labels are real text. */
export function map(l) {
  const L = l === "de" ? ["Fähre", "Windmühle", "Leuchtturm", "Dorfplatz"] : ["Ferry", "Windmill", "Lighthouse", "Village square"];
  const tree = (x, y, s = 1, c = "#3f6b45") => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0-34 13-8H-13Z" fill="${c}"/><path d="M0-22 17 8H-17Z" fill="${c}"/><path d="M-3 8h6v7h-6z" fill="#5b3a2a"/></g>`;
  const house = (x, y, roof, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-20 0h40v26h-40z" fill="#f3e3d0"/><path d="M-27 2 0-22 27 2z" fill="${roof}"/><path d="M-6 8h12v11H-6z" fill="${C.peach}"/></g>`;
  const label = (x, y, text, anchor = "middle", color = C.cream) => `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="Domitian, Palatino, Georgia, serif" font-size="36" fill="${color}">${text}</text>`;
  const wave = (x, y) => `<path d="M${x} ${y}q11-9 22 0t22 0" fill="none" stroke="#4a5596" stroke-width="3" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="720" viewBox="0 0 900 720">
  <rect width="900" height="720" rx="30" fill="${C.night}"/>
  ${[[180, 60], [700, 70], [800, 150], [70, 560], [160, 650], [770, 600], [660, 660], [330, 676], [52, 300]].map(([x, y]) => wave(x, y)).join("")}
  <path d="M176 330C170 210 292 118 452 122C626 126 760 206 752 344C746 470 640 566 474 568C318 570 184 462 176 330Z" fill="#26306a"/>
  <path d="M206 332C202 232 306 152 452 154C606 156 726 226 720 344C714 452 620 536 474 538C336 540 212 446 206 332Z" fill="#f0c9a0"/>
  <path d="M238 326C240 244 330 182 452 184C584 186 688 240 684 334C680 420 592 478 476 474C350 470 236 412 238 326Z" fill="#7d9a55"/>
  <path d="M446 188 548 318H352Z" fill="#5d5a78"/><path d="M446 188 486 239 462 252 446 238 428 254 408 238Z" fill="#f6f2ff"/>
  ${[[566, 286, 1.1], [596, 316, 1.2], [566, 340, 1], [628, 350, 1.1], [600, 384, 1], [366, 246, 0.9], [560, 232, 0.8]].map((t) => tree(...t)).join("")}${tree(274, 392, 0.9, "#c0703c")}${tree(530, 440, 0.9, "#c0703c")}
  <path d="M196 384C262 366 300 356 356 366S430 396 446 420S456 480 458 530" fill="none" stroke="#f6dfc2" stroke-width="15" stroke-linecap="round"/>
  <path d="M196 384C262 366 300 356 356 366S430 396 446 420S456 480 458 530" fill="none" stroke="${C.rust}" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 13"/>
  <g transform="translate(300 336)"><path d="M-15 24-9-18H9L15 24Z" fill="#ddd3e6"/><path d="M-12-18 0-32 12-18Z" fill="${C.dusk}"/><g stroke="#8a5a3c" stroke-width="5" stroke-linecap="round"><path d="M0-20 30-42M0-20-22-50M0-20-30 4M0-20 22 10"/></g></g>
  ${house(402, 362, "#2e3358", 0.95)}${house(486, 360, "#c8492f", 1.1)}${house(400, 424, "#c8492f", 0.9)}
  <g transform="translate(690 262)"><path d="M-30 36Q0 14 34 36L26 52H-22Z" fill="#5d5a78"/><path d="M-13 28-8-40H8L13 28Z" fill="${C.cream}"/><path d="M-9.6-18h19.2l1.4 17h-22zM-12 14h24l1 14h-26z" fill="#c8492f"/><path d="M-9-54H9v14H-9z" fill="${C.peach}"/><path d="M-12-54 0-68 12-54Z" fill="#c8492f"/><path d="M-9-50-150-84V-20Z" fill="${C.peach}" opacity=".2"/></g>
  <path d="M446 500h26v108h-26z" fill="#b97f52"/><g stroke="#8a5a3c" stroke-width="3"><path d="M446 520h26M446 540h26M446 560h26M446 580h26"/></g>
  <g transform="translate(424 612)"><path d="M0 0h70v36H0z" fill="${C.cream}"/><path d="M-12 2 35-32 82 2z" fill="${C.coral}"/><path d="M27 12h16v24H27z" fill="${C.dusk}"/><path d="M8 12h12v11H8zM50 12h12v11H50z" fill="${C.peach}"/></g>
  <path d="M516 560q20 26 44 0l-4 24q-18 12-36 0z" fill="#3c5bd0"/>
  <g transform="translate(120 366)"><path d="M-40 14H44L30 38H-28Z" fill="${C.coral}"/><path d="M-24-4H22V14H-24z" fill="${C.cream}"/><path d="M4-20H16V-4H4z" fill="${C.cream}"/></g>
  <path d="M118 206 282 296" stroke="${C.cream}" stroke-width="2.5" stroke-linecap="round"/>
  ${label(118, 448, L[0])}${label(30, 190, L[1], "start")}${label(876, 500, L[2], "end")}
  <text x="522" y="646" font-family="Domitian, Palatino, Georgia, serif" font-size="46" fill="${C.peach}">Café Aurora</text>
</svg>
`;
}
