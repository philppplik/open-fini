// Where the picture of a template is. The list of files is written by scripts/template-pictures.mjs, so nothing is asked
// for that is not there. The files are only loaded when they are shown.
import { PICTURES } from "./pictures.gen.js";

const files = new Set(PICTURES);
export function pictureOf(id, lang = "en") {
  const name = files.has(`${id}.${lang}`) ? `${id}.${lang}` : files.has(id) ? id : null;
  return name && `./assets/templates/${name}.webp`;
}
