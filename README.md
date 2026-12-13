# pkalaga.github.io

Personal engineering resume, portfolio, and learnings notebook for **Prashanth Kalaga** — live at **[https://pkalaga.github.io](https://pkalaga.github.io)**.

## Features

- **Interactive resume** (`/resume/`) with section links, a print layout, and PDFs for the Platform & AI and AI Agents editions.
- **Zero-Build Markdown Notes** (`notes/posts/*.md` + `notes/index.json`) rendered directly in the browser
- **Interactive Terminal** (`#terminal`) with Tab autocomplete, history, and quick-command chips (`whoami`, `resume`, `notes`, `read <slug>`, `projects`, `oss`, `stack`, `print`, `theme`)
- **Shared dark and light themes** across the portfolio and resume (press `t` on the homepage or use the theme button).

## Publishing a New Learning Note

```bash
./scripts/new-note.sh "My Engineering Topic" "Architecture,Go" "One-line summary of the note."
# Edit notes/posts/my-engineering-topic.md, then:
git add . && git commit -m "note: My Engineering Topic" && git push
```

GitHub Pages deploys from `main`.

## Updating Resume Experience

Update `resume/index.html` and the two public PDFs in `resume/` from the [profile resume files](https://github.com/pKalaga/pKalaga/tree/main/resume). Keep the site header and theme links in the HTML. Change the selected work cards in `index.html` only when a highlight changes.
