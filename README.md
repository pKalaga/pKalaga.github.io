# pkalaga.github.io

Personal portfolio, interactive resume, and engineering notes for **Prashanth Kalaga**, published at **[https://pkalaga.github.io](https://pkalaga.github.io)**.

## Features

- **Interactive resume** (`/resume/`) with a scroll-lit career timeline, scroll-spy section rail, print layout, and PDF downloads (`Prashanth_Kalaga_Resume_V2.pdf` and `ai-agents.pdf`).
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

Update `resume/index.html` and the two public PDFs in `resume/` from the [profile resume files](https://github.com/pKalaga/pKalaga/tree/main/resume). Keep the shared header, `theme.js`, and `motion.js` links intact. Change the selected work cards in `index.html` only when a highlight changes.
