(() => {
  const root = document.documentElement;
  const themeToggle = document.getElementById('theme-toggle');
  const themeIcon = document.getElementById('theme-icon');
  const themeLabel = document.getElementById('theme-label');
  const focusShellBtn = document.getElementById('focus-shell-btn');
  const printButtons = [
    document.getElementById('print-btn'),
    document.getElementById('hero-print-btn'),
    document.getElementById('section-print-btn'),
  ].filter(Boolean);

  const termForm = document.getElementById('term-form');
  const termInput = document.getElementById('term-input');
  const termOutput = document.getElementById('term-output');

  const notesListEl = document.getElementById('notes-list');
  const noteReaderEl = document.getElementById('note-reader');
  const readerFilenameEl = document.getElementById('reader-filename');
  const readerMetaEl = document.getElementById('reader-meta');
  const readerBodyEl = document.getElementById('reader-body');
  const closeNoteBtn = document.getElementById('close-note-btn');

  let notesIndex = [];

  // -------------------------------------------------------------------------
  // Theme Management
  // -------------------------------------------------------------------------
  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    localStorage.setItem('pkalaga-theme', theme);
    const isDark = theme === 'dark';
    themeIcon.textContent = isDark ? '☀' : '☾';
    themeLabel.textContent = isDark ? 'light' : 'dark';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#1a1b26' : '#f4f6fb');
  }

  function toggleTheme() {
    const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    return next;
  }

  applyTheme(localStorage.getItem('pkalaga-theme') || 'dark');
  themeToggle.addEventListener('click', toggleTheme);
  printButtons.forEach((btn) => btn.addEventListener('click', () => window.print()));

  // -------------------------------------------------------------------------
  // Lightweight Safe Markdown Renderer (zero dependencies)
  // -------------------------------------------------------------------------
  function escapeHtml(str) {
    return str
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function formatInline(text) {
    let out = escapeHtml(text);
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1 ↗</a>');
    return out;
  }

  function renderMarkdown(md) {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code blocks
      if (line.trim().startsWith('```')) {
        const codeLines = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        continue;
      }

      // Skip top-level H1 (already shown in reader header)
      if (/^#\s+/.test(line)) {
        i += 1;
        continue;
      }

      if (/^###\s+/.test(line)) {
        html.push(`<h3>${formatInline(line.replace(/^###\s+/, ''))}</h3>`);
        i += 1;
        continue;
      }

      if (/^##\s+/.test(line)) {
        html.push(`<h2>${formatInline(line.replace(/^##\s+/, ''))}</h2>`);
        i += 1;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          q.push(formatInline(lines[i].replace(/^>\s?/, '')));
          i += 1;
        }
        html.push(`<blockquote>${q.join('<br />')}</blockquote>`);
        continue;
      }

      // Markdown tables
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
        const parseRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`).join('')}</tbody>`;
        html.push(`<table>${thead}${tbody}</table>`);
        continue;
      }

      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(`<li>${formatInline(lines[i].replace(/^\s*[-*]\s+/, ''))}</li>`);
          i += 1;
        }
        html.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      if (line.trim() === '' || /^---+$/.test(line.trim())) {
        i += 1;
        continue;
      }

      // Paragraph
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !lines[i].trim().startsWith('```') &&
        !/^#{1,3}\s+/.test(lines[i]) &&
        !/^>\s?/.test(lines[i]) &&
        !/^\s*[-*]\s+/.test(lines[i])
      ) {
        para.push(formatInline(lines[i]));
        i += 1;
      }
      html.push(`<p>${para.join(' ')}</p>`);
    }

    return html.join('\n');
  }

  // -------------------------------------------------------------------------
  // Notes / Learnings Loader
  // -------------------------------------------------------------------------
  async function loadNotesIndex() {
    try {
      const res = await fetch('notes/index.json');
      if (!res.ok) throw new Error('Failed to load notes index');
      notesIndex = await res.json();
      renderNotesList();

      // Open note if URL hash specifies #note=<slug>
      const hashMatch = window.location.hash.match(/^#note=([a-z0-9-]+)$/i);
      if (hashMatch) {
        openNote(hashMatch[1], false);
      }
    } catch {
      notesListEl.innerHTML = '<p class="dim mono">No notes loaded yet.</p>';
    }
  }

  function renderNotesList(activeSlug = null) {
    if (!notesIndex.length) {
      notesListEl.innerHTML = '<p class="dim mono">No notes published yet.</p>';
      return;
    }

    notesListEl.innerHTML = notesIndex
      .map((note) => {
        const tags = (note.tags || []).map((t) => `<span class="badge badge-blue">${escapeHtml(t)}</span>`).join('');
        const isActive = note.slug === activeSlug ? ' active' : '';
        return `
          <article class="note-item${isActive}" data-slug="${escapeHtml(note.slug)}" tabindex="0" role="button">
            <div class="note-item-top">
              <span class="note-date">${escapeHtml(note.date)} · ${escapeHtml(note.readingTime || '3 min read')}</span>
              <span class="accent-cyan">cat notes/posts/${escapeHtml(note.slug)}.md →</span>
            </div>
            <h3 class="note-title">${escapeHtml(note.title)}</h3>
            <p class="note-summary">${escapeHtml(note.summary)}</p>
            <div class="note-tags">${tags}</div>
          </article>
        `;
      })
      .join('');

    notesListEl.querySelectorAll('.note-item').forEach((el) => {
      const trigger = () => openNote(el.getAttribute('data-slug'), true);
      el.addEventListener('click', trigger);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          trigger();
        }
      });
    });
  }

  async function openNote(slug, scroll = true) {
    const meta = notesIndex.find((n) => n.slug === slug);
    if (!meta) return false;

    renderNotesList(slug);
    noteReaderEl.classList.remove('hidden');
    readerFilenameEl.textContent = `notes/posts/${slug}.md`;
    readerMetaEl.innerHTML = `
      <h3>${escapeHtml(meta.title)}</h3>
      <div class="reader-meta-sub">
        <span>${escapeHtml(meta.date)}</span>
        <span>·</span>
        <span>${escapeHtml(meta.readingTime || '3 min read')}</span>
        <span>·</span>
        <span>${(meta.tags || []).map((t) => `#${escapeHtml(t)}`).join(' ')}</span>
      </div>
    `;
    readerBodyEl.innerHTML = '<p class="dim mono">Loading…</p>';

    try {
      const res = await fetch(`notes/posts/${slug}.md`);
      if (!res.ok) throw new Error('Not found');
      const md = await res.text();
      readerBodyEl.innerHTML = renderMarkdown(md);
      history.replaceState(null, '', `#note=${slug}`);
      if (scroll) {
        noteReaderEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return true;
    } catch {
      readerBodyEl.innerHTML = '<p class="accent-amber mono">Unable to load markdown file.</p>';
      return false;
    }
  }

  closeNoteBtn.addEventListener('click', () => {
    noteReaderEl.classList.add('hidden');
    renderNotesList(null);
    history.replaceState(null, '', '#notes');
  });

  document.querySelectorAll('[data-open-note]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      openNote(el.getAttribute('data-open-note'), true);
    });
  });

  loadNotesIndex();

  // -------------------------------------------------------------------------
  // Interactive Terminal
  // -------------------------------------------------------------------------
  const COMMAND_NAMES = ['help', 'whoami', 'resume', 'notes', 'read', 'projects', 'oss', 'stack', 'print', 'links', 'theme', 'clear'];
  const cmdHistory = [];
  let historyIdx = -1;

  function appendLine(html, className = '') {
    const div = document.createElement('div');
    div.className = `term-line ${className}`.trim();
    div.innerHTML = html;
    termOutput.appendChild(div);
  }

  const handlers = {
    help() {
      appendLine('<span class="accent-amber">Available commands:</span>');
      appendLine('  <span class="accent-cyan">whoami</span>       — profile summary');
      appendLine('  <span class="accent-cyan">resume</span>       — jump to full printable resume');
      appendLine('  <span class="accent-cyan">print</span>        — open print / save PDF dialog for resume');
      appendLine('  <span class="accent-cyan">notes</span>        — list published engineering learnings');
      appendLine('  <span class="accent-cyan">read &lt;slug&gt;</span>  — open a markdown engineering note');
      appendLine('  <span class="accent-cyan">projects</span>     — featured engineering work');
      appendLine('  <span class="accent-cyan">oss</span>          — merged upstream open-source PRs');
      appendLine('  <span class="accent-cyan">stack</span>        — languages, UI, CI/CD &amp; architecture stack');
      appendLine('  <span class="accent-cyan">links</span>        — GitHub &amp; repository links');
      appendLine('  <span class="accent-cyan">theme</span>        — toggle dark / light theme');
      appendLine('  <span class="accent-cyan">clear</span>        — clear terminal output');
    },
    whoami() {
      appendLine('<span class="accent-blue">Prashanth Kalaga</span> — Senior Software Engineer @ Microsoft');
      appendLine('Experience : 14+ years in software engineering');
      appendLine('Location   : India');
      appendLine('Focus      : Architecture, Full-Stack Systems, UI Platforms &amp; CI/CD Tooling');
    },
    resume() {
      appendLine('Jumping to <span class="accent-cyan">#resume</span>… (tip: run <span class="accent-green">print</span> to export as PDF)');
      document.getElementById('resume')?.scrollIntoView({ behavior: 'smooth' });
    },
    print() {
      appendLine('Opening print / Save as PDF dialog…');
      setTimeout(() => window.print(), 150);
    },
    notes() {
      if (!notesIndex.length) {
        appendLine('No notes published yet.');
        return;
      }
      appendLine('<span class="accent-amber">Published Engineering Notes:</span>');
      notesIndex.forEach((n) => {
        appendLine(`  <span class="dim">${escapeHtml(n.date)}</span>  <span class="accent-cyan">${escapeHtml(n.slug)}</span> — ${escapeHtml(n.title)}`);
      });
      appendLine('Run <span class="accent-green">read &lt;slug&gt;</span> to open any note.');
    },
    read(slug) {
      if (!slug) {
        appendLine('Usage: <span class="accent-cyan">read &lt;slug&gt;</span> (run <span class="accent-cyan">notes</span> to see available slugs)');
        return;
      }
      const match = notesIndex.find((n) => n.slug === slug);
      if (!match) {
        appendLine(`<span class="accent-amber">not found:</span> ${escapeHtml(slug)}. Run <span class="accent-cyan">notes</span> to list slugs.`);
        return;
      }
      appendLine(`Opening <span class="accent-cyan">notes/posts/${escapeHtml(slug)}.md</span>…`);
      openNote(slug, true);
    },
    projects() {
      appendLine('<span class="accent-amber">1. bitrise-azure-devops-status</span> <span class="dim">(Go · Entra ID OAuth · 24 tests)</span>');
      appendLine('   → <a href="https://github.com/pKalaga/bitrise-azure-devops-status" target="_blank" rel="noopener noreferrer">github.com/pKalaga/bitrise-azure-devops-status ↗</a>');
      appendLine('<span class="accent-amber">2. HTML-to-Formatter Generator</span> <span class="dim">(TypeScript · PnP PR #263)</span>');
      appendLine('   → <a href="https://github.com/pnp/List-Formatting/pull/263" target="_blank" rel="noopener noreferrer">github.com/pnp/List-Formatting/pull/263 ↗</a>');
    },
    oss() {
      appendLine('<span class="accent-green">MERGED</span>  microsoft/fluentui       <a href="https://github.com/microsoft/fluentui/pull/28064" target="_blank" rel="noopener noreferrer">#28064 ↗</a>  SwatchColorPicker cell-content render prop');
      appendLine('<span class="accent-green">MERGED</span>  SharePoint/sp-dev-docs   <a href="https://github.com/SharePoint/sp-dev-docs/pull/8872" target="_blank" rel="noopener noreferrer">#8872 ↗</a>   HTML Field Security &amp; img src docs');
      appendLine('<span class="accent-green">MERGED</span>  SharePoint/sp-dev-docs   <a href="https://github.com/SharePoint/sp-dev-docs/pull/8747" target="_blank" rel="noopener noreferrer">#8747 ↗</a>   Formatter view-column prerequisites');
      appendLine('<span class="accent-green">MERGED</span>  pnp/List-Formatting      <a href="https://github.com/pnp/List-Formatting/pull/263" target="_blank" rel="noopener noreferrer">#263 ↗</a>    HTML-to-Formatter Generator tool');
      appendLine('<span class="accent-green">MERGED</span>  microsoft/fluentui       <a href="https://github.com/microsoft/fluentui/pull/10866" target="_blank" rel="noopener noreferrer">#10866 ↗</a>  Dropdown ARIA keyboard-nav fix');
    },
    stack() {
      appendLine('<span class="accent-amber">LANGUAGES</span>    : TypeScript, JavaScript, Go, HTML5/CSS3, Bash');
      appendLine('<span class="accent-amber">FRONTEND</span>     : React, Fluent UI, Component API Design, ARIA Accessibility');
      appendLine('<span class="accent-amber">SYSTEMS/CICD</span> : Node.js, REST APIs, Azure DevOps, Bitrise CI, Entra ID OAuth');
      appendLine('<span class="accent-amber">ARCHITECTURE</span> : System Design, Low-Level Design (LLD), DevEx, Automated Testing');
    },
    links() {
      appendLine('GitHub : <a href="https://github.com/pKalaga" target="_blank" rel="noopener noreferrer">https://github.com/pKalaga ↗</a>');
      appendLine('Site   : <a href="https://pkalaga.github.io" target="_blank" rel="noopener noreferrer">https://pkalaga.github.io ↗</a>');
      appendLine('Source : <a href="https://github.com/pKalaga/pKalaga.github.io" target="_blank" rel="noopener noreferrer">https://github.com/pKalaga/pKalaga.github.io ↗</a>');
    },
    theme(arg) {
      if (arg === 'dark' || arg === 'light') {
        applyTheme(arg);
        appendLine(`Theme set to <span class="accent-cyan">${arg}</span>.`);
      } else {
        appendLine(`Switched theme to <span class="accent-cyan">${toggleTheme()}</span>.`);
      }
    },
    clear() {
      termOutput.innerHTML = '';
    },
  };

  function runCommand(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    cmdHistory.unshift(trimmed);
    historyIdx = -1;

    const [cmd, ...args] = trimmed.split(/\s+/);
    const key = cmd.toLowerCase();

    if (key !== 'clear') {
      appendLine(`<span class="p-dir">~</span> <span class="p-sym">❯</span> ${escapeHtml(trimmed)}`, 'term-cmd-echo');
    }

    if (Object.prototype.hasOwnProperty.call(handlers, key)) {
      handlers[key](args[0]);
    } else {
      appendLine(`<span class="accent-amber">zsh: command not found:</span> ${escapeHtml(cmd)}. Type <span class="accent-cyan">help</span>.`);
    }
    termOutput.scrollTop = termOutput.scrollHeight;
  }

  termForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runCommand(termInput.value);
    termInput.value = '';
  });

  termInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
      e.preventDefault();
      historyIdx = Math.min(historyIdx + 1, cmdHistory.length - 1);
      termInput.value = cmdHistory[historyIdx];
    } else if (e.key === 'ArrowDown') {
      if (historyIdx > 0) {
        e.preventDefault();
        historyIdx -= 1;
        termInput.value = cmdHistory[historyIdx];
      } else {
        historyIdx = -1;
        termInput.value = '';
      }
    } else if (e.key === 'Tab') {
      const val = termInput.value.trim().toLowerCase();
      if (!val) return;
      const match = COMMAND_NAMES.find((c) => c.startsWith(val));
      if (match) {
        e.preventDefault();
        termInput.value = match;
      }
    }
  });

  document.querySelectorAll('.chip[data-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      runCommand(btn.getAttribute('data-cmd'));
      termInput.focus({ preventScroll: true });
    });
  });

  function focusShell() {
    document.getElementById('terminal').scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => termInput.focus(), 250);
  }
  focusShellBtn.addEventListener('click', focusShell);

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '/') { e.preventDefault(); focusShell(); }
    else if (e.key === 't') { toggleTheme(); }
    else if (e.key === 'p') { e.preventDefault(); window.print(); }
    else if (e.key === '1') { document.getElementById('resume')?.scrollIntoView({ behavior: 'smooth' }); }
    else if (e.key === '2') { document.getElementById('work')?.scrollIntoView({ behavior: 'smooth' }); }
    else if (e.key === '3') { document.getElementById('notes')?.scrollIntoView({ behavior: 'smooth' }); }
    else if (e.key === '4') { document.getElementById('oss')?.scrollIntoView({ behavior: 'smooth' }); }
    else if (e.key === '5') { focusShell(); }
  });

  const sections = ['resume', 'work', 'notes', 'oss', 'terminal'].map((id) => document.getElementById(id)).filter(Boolean);
  const tabs = new Map(Array.from(document.querySelectorAll('.tmux-tab')).map((el) => [el.getAttribute('href')?.slice(1), el]));

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            tabs.forEach((t) => t.classList.remove('active'));
            tabs.get(entry.target.id)?.classList.add('active');
          }
        });
      },
      { rootMargin: '-28% 0px -58% 0px' }
    );
    sections.forEach((sec) => observer.observe(sec));
  }
})();
