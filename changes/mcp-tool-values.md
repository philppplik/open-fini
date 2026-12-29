### Fixed

- **MCP server and `ofini mcp`: calls that nearly work go through.** Models often send a number, true or false, or a list as text. Until now only the assistant in the app put that right; now programs that are connected over MCP get the same help, before you are asked, so you always see the call that really runs. The answer tells the model what was corrected. A field that names a document is never ignored, and tools that delete, send, publish or run something stay as strict as before.
- **A field that changes what a call does is never ignored.** When a model sends “dry run”, “only”, “limit”, “except” or “confirm” to a tool that has no such field, the call is refused instead of running without it. This holds for the assistant in the app and over MCP.
- After the same mistake three times, a model gets one correct example to copy instead of the same error again. This also holds for the assistant in the app.
