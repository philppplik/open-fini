### Added

- **You always see what the assistant is waiting for.** The line above the message box now names it: the model that has not begun to answer yet, a local program that loads the model into memory, an AI service that limits the requests (with the seconds until the next try), or a step that takes longer.
- **Another model**: when a service refuses twice or makes you wait long, one click shows other models, free ones first, and says which may cost money. The job goes on where it was. OpenFini does not switch by itself (only the fallback chain does, if you set one up).
- Under each answer: how long it took and what took longest. Open the line for all parts and the tokens.

### Fixed

- When today's free requests of an AI service are used up, the assistant says so at once and when new ones come, instead of trying again for a long time.
- With free models, helpers of the assistant work one after the other, so the service refuses fewer requests.
