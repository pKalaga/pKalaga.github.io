# pkalaga.github.io

Personal portfolio, interactive resume, and engineering notes for **Prashanth Kalaga**, published at **[https://pkalaga.github.io](https://pkalaga.github.io)**.

## Features

- **Sunset** (`sunset.css`) across the portfolio, interactive resume, text resume navigation and 404 page. The homepage portrait switches between the illustration and two photos.
- **Interactive resume** (`/resume/`) with a scroll-lit career timeline, scroll-spy section rail, print layout, and the latest data and AI pipeline resume (`platform-ai.pdf`).
- **Text-only resume** (`/resume/text/`) with the Staff-focused resume, self-hosted CMU Serif fonts, a two-page print layout, and a PDF download. Switch formats from the homepage or resume navigation; no JavaScript is required for the text view.
- **Scroll choreography** (`motion.js`) with staggered reveals, sticky stacking work cards, continuous skills marquee, reading progress bar, circular scroll-to-top ring, and pointer-spotlight cards, honoring `prefers-reduced-motion`.
- **Zero-build Markdown notes** (`notes/posts/*.md` and `notes/index.json`) rendered directly in the browser.
- **On-demand command shell** (press `/` or `Cmd+K`, or click `Terminal` in the footer) with Tab autocomplete, history, and quick-command chips (`whoami`, `resume`, `notes`, `read <slug>`, `projects`, `oss`, `stack`, `print`, `theme`).
- **Shared dark and light themes** (`theme.js`) persisted across `/` and `/resume/` (press `t` or click the theme icon).

## Publishing a New Learning Note

```bash
./scripts/new-note.sh "My Engineering Topic" "Architecture,Go" "One-line summary of the note."
# Edit notes/posts/my-engineering-topic.md, then:
git add . && git commit -m "note: My Engineering Topic" && git push
```

GitHub Pages deploys from `main`.

## Updating Resume Experience

Update the milestones in `resume/index.html` to match `resume/text/index.html`. Keep the shared header, `theme.js`, and `motion.js` links intact. Change the selected work cards in `index.html` only when a highlight changes.

Keep `resume/text/index.html` and `resume/platform-ai.pdf` in sync when updating the text-only resume. The CMU fonts and their SIL Open Font License are in `resume/text/fonts/`; keep the format navigation out of the print layout.
