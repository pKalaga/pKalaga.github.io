# pkalaga.github.io

Personal portfolio, interactive resume, and engineering notes for **Prashanth Kalaga**, published at **[https://pkalaga.github.io](https://pkalaga.github.io)**.

## Features

- **Sunset** (`sunset.css`) across the portfolio, interactive resume, text resume navigation and 404 page.
- **Interactive resume** (`/resume/`) with a scroll-lit career timeline, scroll-spy section rail, print layout, and PDF download.
- **Text-only resume** (`/resume/text/`) with self-hosted CMU Serif fonts, a two-page print layout, and the same PDF download. Switch formats from the homepage or resume navigation; no JavaScript is required for the text view.
- **Selected work** links directly to resume milestones. Project links, expandable contributions and engineering notes follow.
- **Zero-build Markdown notes** (`notes/posts/*.md` and `notes/index.json`) rendered directly in the browser.
- **On-demand command shell** (press `/` or `Cmd+K`, or click `Terminal` in the footer) with Tab autocomplete, history, and quick-command chips (`whoami`, `resume`, `notes`, `read <slug>`, `projects`, `oss`, `stack`, `print`, `theme`).
- **Theme switcher** (`theme.js`) remembers Light, Dark (default) or Minimal across `/` and `/resume/`. Use the header menu, press `t` to cycle, or run `theme minimal` in the portfolio shell.

## Publishing a New Learning Note

```bash
./scripts/new-note.sh "My Engineering Topic" "Architecture,Go" "One-line summary of the note."
# Edit notes/posts/my-engineering-topic.md, then:
git add . && git commit -m "note: My Engineering Topic" && git push
```

GitHub Pages deploys from `main`.

## Updating Resume Experience

Update the milestones in `resume/index.html` to match `resume/text/index.html`. Keep the shared header, `theme.js`, and `motion.js` links intact. Change the selected work cards in `index.html` only when a highlight changes.

Print `resume/text/index.html` to `resume/Prashanth_Kalaga_Resume.pdf` after updating the resume. Use the CSS page size and margins, wait for the CMU fonts to load, and disable browser headers and footers. Both resume views and the portfolio shell link to this one PDF. The fonts and their SIL Open Font License are in `resume/text/fonts/`; keep the format navigation out of the print layout.
