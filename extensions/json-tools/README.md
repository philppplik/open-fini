# JSON Tools

Checks JSON and says in which line a mistake is. Repairs what people and programs often write: comments, commas at the end, single
quotes, names without quotes, True and None. Shows a part by its path and turns JSON into a table (CSV), YAML, TypeScript types or
a JSON Schema, and a table into JSON.

**Who needs it:** people who work with data and settings files. **Why not built in:** Code formats correct JSON; it does not
repair it, look inside or convert it.

*Limits:* whole numbers with more than 15 digits lose digits in JSON readers; you get a warning. Types and schema describe your
sample, not every possible value.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *JSON Tools*. The assistant has the same options as the panel; every use
asks first. On the command line: `ofini extension run json-tools text=@data.json to=csv -o data.csv`.

**Permissions:** `files` (the save dialog), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/data.test.js`.
