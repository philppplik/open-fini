// node:url: the scripts live in the program, so only plain conversions are needed.
export function fileURLToPath(url) {
  const path = decodeURIComponent(String(url).replace(/^file:\/\//, ""));
  return /^\/[A-Za-z]:/.test(path) ? path.slice(1).replace(/\//g, "\\") : path;
}
export default { fileURLToPath };
