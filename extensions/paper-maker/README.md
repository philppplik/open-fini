# Calendar & Paper Maker

Month calendars, weekly plans, habit trackers, and ruled, squared, dotted, isometric, music and lecture-note paper for A3 to A6, US
Letter, Legal and Tabloid. The names of days and months follow the language of the app; weeks can start on Monday or Sunday.

**Who needs it:** teachers, students, planners, musicians, game and craft fans. **Why not built in:** the templates have fixed pages;
nothing draws paper with an exact line distance or a calendar for any month.

*New document* opens a page of the chosen size with the drawing on it. *Limit:* no public holidays.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Calendar & Paper Maker*. The assistant has the same options as the panel; every use asks first. On the command line: `ofini extension run paper-maker kind=calendar year=2027 month=3 -o march.svg`.

**Permissions:** `document.write` (insert the drawing), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the drawing (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests: `tests/extensions-bundled/makers.test.js`.
