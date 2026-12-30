# Mock-ups of the export dialogs

Pictures for [export-dialogs.md](../export-dialogs.md), not product code. They use the app's own tokens and sidebar styles; sizes and values in them are examples.

* Look at one: `node scripts/serve.mjs --root . --port 4391`, then `http://localhost:4391/docs/concepts/export-mockups/index.html?m=pixel&theme=light`.
  Names: `pixel`, `pixel-animation`, `pixel-list` (narrow window), `layout`, `layout-plates`, `scene`, `world`, `sound`, `convert`.
* Pictures of all: `CHROME_PATH=… docs/concepts/export-mockups/shoot.sh <folder>`. It waits until 3 GB of memory are free.
* `lamp.png`, the sample object of World, comes from `node render-lamp.mjs 56` (about twelve minutes), then smoothed and darkened by hand.
