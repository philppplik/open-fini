# Changes that wait for the next release

Do not write into `CHANGELOG.md` in a pull request. Add one small file here, named after your change, for example
`changes/pixel-target-layer.md`:

```markdown
### Fixed
- Pixel: tools work on the picture under the pointer.
```

Headings: Added, Changed, Removed, Docs, Fixed, Security. Write for the people who use OpenFini. `npm run changes` checks the
files; `npm run changes:collect` moves them into the changelog when a release is prepared.
