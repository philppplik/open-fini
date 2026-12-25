// The app behind a view of it. A tool of an external agent gets the app with one document and without settings
// (mcp/runner.js ▸ viewOf). A service that lives on after the call (comments, collaboration, Git, publishing, asset
// sources, design links) has to be made with the app itself, or the person would get the agent's restricted one.
export const REAL_APP = Symbol("app");
export const realApp = (app) => app?.[REAL_APP] || app;
