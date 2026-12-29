### Changed

- **Small jobs for the assistant send far less.** For “change this headline and resolve the comment”, the assistant now needs 2 requests instead of 7, and about 7,500 tokens instead of 89,300 (748,000 in 1.4.0-beta.3). It starts with a few tools of the open studio and already knows the open page, the selection and the comments you mention. Free and local models profit most.
- *Settings ▸ Artificial intelligence ▸ Tools*: choose for each group of tools whether the assistant gets it when needed, always, or never.
- The chat shows what a small request took along ("Sent along: index.html, 1 comment"), word for word when you open it. You can switch it off there or in the settings of the tools.

### Security

- When a comment points at a file that usually holds keys or passwords, the assistant reads the comment but no longer the lines of the file. This follows the same setting as reading such a file.
