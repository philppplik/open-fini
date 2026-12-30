### Changed
- Vibe: the built-in limits of a run no longer stop a job that makes progress. Only runs that get nothing done stop there. Tokens can grow to five times the usual limit before Vibe pauses.

### Fixed
- Vibe: when a limit you entered yourself stops a run, the message says so, and *Continue without this limit* goes on with one click.
- Vibe: a tool that keeps failing for the same reason is given up after a few tries instead of dozens; Vibe looks for another way.
- Vibe: the AI log says which version and commit each run came from.
- World: Vibe understands sizes written as width and depth, objects without a type whose kind is clear, and lights with an intensity.
- Vibe: a chat that is opened after its job has paused offers to go on.
