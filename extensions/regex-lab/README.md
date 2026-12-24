# Regular Expression Lab

Tries a regular expression on your text: marks the matches, lists the groups, shows the replaced text and explains every part in
plain words. Nine examples to start from, such as e-mail addresses, dates and double words.

**Who needs it:** everybody who searches and replaces with patterns, in Code, in documents or in their own programs. **Why not
built in:** search fields accept regular expressions, but nothing showed what one does or why it fails.

*Limits:* JavaScript expressions; other languages differ a little. Before an expression runs, its work is counted on your text:
one that could freeze a program is refused. At most 2,000 matches.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Regular Expression Lab*. The assistant has the same options as the
panel; every use asks first. On the command line: `ofini extension run regex-lab pattern='\d+' text=@notes.txt`.

**Permissions:** `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/data.test.js`.
