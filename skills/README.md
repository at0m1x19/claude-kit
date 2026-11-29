# Skills

Each folder here is a Claude Code skill. `install.sh` symlinks it to `~/.claude/skills/<name>`, so it is called by its own name (`/grill-me`), without a plugin prefix.

## Source of the copies

| Skill | Upstream path |
| --- | --- |
| `grill-me` | `skills/productivity/grill-me/SKILL.md` |
| `grilling` | `skills/productivity/grilling/SKILL.md` (`grill-me` calls it, so it is needed too) |

- Repository: https://github.com/mattpocock/skills
- Commit: `255351f0a1d3a3a1b6fcf87200c1110f5e8c5777` (2026-11-29)
- Copied on: 2026-11-29
- License: MIT
- The `SKILL.md` files are copied byte for byte. The upstream `agents/openai.yaml` files are not copied: they are metadata for other agents and Claude Code does not read them.

These are frozen copies: they change only when someone updates them here on purpose. To update, fetch the files at a newer commit, read the diff, and change the commit and date above.

## License

```
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
