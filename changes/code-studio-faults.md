### Changed
- **Code Studio answers faster**, most of all in large projects ([numbers](docs/code-studio.md#speed)): opening and changing files, selecting elements, dragging panels and style changes in the preview. Search in a folder on disk shows the first results while it still reads.
- **Code Studio**: the preview stands on a plain background, and the button for the scrollbar of the page is gone.

### Fixed
- **Panels docked at the bottom can be seen in every studio**: in Office, Scene and Vibe they had no height at all. They start
  tall enough to use, a second one stands beside the first instead of below it in the same height, a low window keeps room
  for the canvas, and your height is there again next time ([guide](docs/workspaces.md#the-bottom-dock)).
- **Code Studio, Style panel**: the classes of the selected element are in the panel again instead of across the bottom of the window.
- **Code Studio, folders on disk**: selecting an element failed while a stylesheet of the folder was not read yet.
- **Code Studio, preview and code**: a click in the preview marks exactly the code of that element, also in files that are one long
  line, while the caret stands somewhere else in the code, right after an edit and among equal elements. The selection stays on its
  element when code before it changes. Elements made by a script lead to the script, or a message says where they come from.
