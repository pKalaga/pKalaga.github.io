# pkalaga.github.io

Personal engineering resume, portfolio, and learnings notebook for **Prashanth Kalaga** — live at **[https://pkalaga.github.io](https://pkalaga.github.io)**.

## Features

- **Living Printable Resume** (`#resume`) with a dedicated `@media print` stylesheet (`Print / Save PDF` button or press `p`)
- **Zero-Build Markdown Notes** (`notes/posts/*.md` + `notes/index.json`) rendered directly in the browser
- **Interactive Terminal** (`#terminal`) with Tab autocomplete, history, and quick-command chips (`whoami`, `resume`, `notes`, `read <slug>`, `projects`, `oss`, `stack`, `print`, `theme`)
- **Tokyo Night Dark & Light Modes** (press `t` to toggle)

## Publishing a New Learning Note

```bash
./scripts/new-note.sh "My Engineering Topic" "Architecture,Go" "One-line summary of the note."
# Edit notes/posts/my-engineering-topic.md, then:
git add . && git commit -m "note: My Engineering Topic" && git push
```

GitHub Pages deploys automatically within ~30 seconds.

## Updating Resume Experience

Edit the `<div class="timeline">` section inside `index.html` to add prior roles, dates, or highlights, then push to `main`.
