// Files of the website that is open in Code, for extensions with document.read (and document.write to change them).
import { tr } from "./text.js";

export async function projectPaths(api) {
  if (!(await api?.document.pageInfo())?.website) throw new Error(tr("Open a website in Code first."));
  return (await api.document.callTool("list_files", {})).files.map((f) => f.path);
}

/** The text of a file. The tool numbers the lines for the assistant; the numbers are taken off again. */
export async function readProject(api, path) {
  return String(await api.document.callTool("read_file", { path })).split("\n").slice(1).map((l) => l.replace(/^\d+\t/, "")).join("\n");
}

export const writeProject = (api, path, content) => api.document.callTool("write_file", { path, content });
