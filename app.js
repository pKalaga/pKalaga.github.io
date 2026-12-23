(() => {
  const shellBackdrop = document.getElementById('terminal');
  const closeShellBtn = document.getElementById('close-shell-btn');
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
  let lastFocusedEl = null;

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
    out = out.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1 ↗</a>'
    );
    return out;
  }

  function renderMarkdown(md) {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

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

      if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          q.push(formatInline(lines[i].replace(/^>\s?/, '')));
          i += 1;
        }
        html.push(`<blockquote>${q.join('<br />')}</blockquote>`);
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
        const parseRow = (row) =>
          row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody>`;
        html.push(`<table>${thead}${tbody}</table>`);
        continue;
      }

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
        const tags = (note.tags || []).map((t) => `<span class="pill">${escapeHtml(t)}</span>`).join('');
        const isActive = note.slug === activeSlug ? ' active' : '';
        return `
          <article class="note-row${isActive}" data-slug="${escapeHtml(note.slug)}" tabindex="0" role="button">
            <span class="note-date">${escapeHtml(note.date)} · ${escapeHtml(note.readingTime || '3 min read')}</span>
            <div class="note-main">
              <h3 class="note-title">${escapeHtml(note.title)}</h3>
              <p class="note-summary">${escapeHtml(note.summary)}</p>
              <div class="note-tags">${tags}</div>
            </div>
            <span class="note-cta">Read →</span>
          </article>
        `;
      })
      .join('');

    notesListEl.querySelectorAll('.note-row').forEach((el) => {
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
  // Interactive Command Shell Drawer
  // -------------------------------------------------------------------------
  function isShellOpen() {
    return shellBackdrop && !shellBackdrop.hidden && shellBackdrop.classList.contains('is-open');
  }

  function openShell() {
    if (!shellBackdrop) return;
    lastFocusedEl = document.activeElement;
    shellBackdrop.hidden = false;
    window.requestAnimationFrame(() => {
      shellBackdrop.classList.add('is-open');
      termInput?.focus();
    });
  }

  function closeShell() {
    if (!shellBackdrop || shellBackdrop.hidden) return;
    shellBackdrop.classList.remove('is-open');
    window.setTimeout(() => {
      if (!shellBackdrop.classList.contains('is-open')) {
        shellBackdrop.hidden = true;
      }
    }, 220);
    if (window.location.hash === '#terminal') {
      history.replaceState(null, '', window.location.pathname);
    }
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
    }
  }

  document.querySelectorAll('[data-open-shell]').forEach((btn) => {
    btn.addEventListener('click', openShell);
  });

  closeShellBtn?.addEventListener('click', closeShell);

  shellBackdrop?.addEventListener('click', (e) => {
    if (e.target === shellBackdrop) closeShell();
  });

  if (window.location.hash === '#terminal') {
    openShell();
  }
  window.addEventListener('hashchange', () => {
    if (window.location.hash === '#terminal') openShell();
  });

  // -------------------------------------------------------------------------
  // Terminal Commands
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
      appendLine('  <span class="accent-cyan">resume</span>       — link to the interactive resume');
      appendLine('  <span class="accent-cyan">print</span>        — link to the printable resume PDF');
      appendLine('  <span class="accent-cyan">notes</span>        — list published engineering learnings');
      appendLine('  <span class="accent-cyan">read &lt;slug&gt;</span>  — open a markdown engineering note');
      appendLine('  <span class="accent-cyan">projects</span>     — featured engineering work');
      appendLine('  <span class="accent-cyan">oss</span>          — merged upstream open-source PRs');
      appendLine('  <span class="accent-cyan">stack</span>        — platform, cloud, distributed systems &amp; languages');
      appendLine('  <span class="accent-cyan">links</span>        — GitHub &amp; repository links');
      appendLine('  <span class="accent-cyan">theme</span>        — toggle dark / light theme');
      appendLine('  <span class="accent-cyan">clear</span>        — clear terminal output');
    },
    whoami() {
      appendLine('<span class="accent-blue">Prashanth Kalaga</span> — Senior Software Engineer @ Microsoft');
      appendLine('Location   : Hyderabad, India');
      appendLine('Focus      : Data pipelines, document retrieval and AI agents');
    },
    resume() {
      appendLine('<a href="resume/">Open the interactive resume →</a>');
    },
    print() {
      appendLine('<a href="resume/platform-ai.pdf?v=20261224" download="Prashanth_Kalaga_Staff_Resume.pdf">Download latest resume (PDF)</a>');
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
      closeShell();
      openNote(slug, true);
    },
    projects() {
      appendLine('<span class="accent-amber">1. tinkerbox</span> <span class="dim">(Go &amp; Python · Mini-Redis WAL, Resilience Kit, Token Bucket)</span>');
      appendLine('   → <a href="https://github.com/pKalaga/tinkerbox" target="_blank" rel="noopener noreferrer">github.com/pKalaga/tinkerbox ↗</a>');
      appendLine('<span class="accent-amber">2. EngineeringJudgement</span> <span class="dim">(Go &amp; Python · 9 deterministic engineering CLIs)</span>');
      appendLine('   → <a href="https://github.com/pKalaga/EngineeringJudgement" target="_blank" rel="noopener noreferrer">github.com/pKalaga/EngineeringJudgement ↗</a>');
      appendLine('<span class="accent-amber">3. Upstream OSS</span> <span class="dim">(microsoft/fluentui #28064, #10866 · pnp/List-Formatting #263)</span>');
      appendLine('   → <a href="https://github.com/microsoft/fluentui/pull/28064" target="_blank" rel="noopener noreferrer">github.com/microsoft/fluentui/pull/28064 ↗</a>');
    },
    oss() {
      appendLine('<span class="accent-green">MERGED</span>  microsoft/fluentui       <a href="https://github.com/microsoft/fluentui/pull/28064" target="_blank" rel="noopener noreferrer">#28064 ↗</a>  SwatchColorPicker cell-content render prop');
      appendLine('<span class="accent-green">MERGED</span>  SharePoint/sp-dev-docs   <a href="https://github.com/SharePoint/sp-dev-docs/pull/8872" target="_blank" rel="noopener noreferrer">#8872 ↗</a>   HTML Field Security &amp; img src docs');
      appendLine('<span class="accent-green">MERGED</span>  SharePoint/sp-dev-docs   <a href="https://github.com/SharePoint/sp-dev-docs/pull/8747" target="_blank" rel="noopener noreferrer">#8747 ↗</a>   Formatter view-column prerequisites');
      appendLine('<span class="accent-green">MERGED</span>  pnp/List-Formatting      <a href="https://github.com/pnp/List-Formatting/pull/263" target="_blank" rel="noopener noreferrer">#263 ↗</a>    HTML-to-Formatter Generator tool');
      appendLine('<span class="accent-green">MERGED</span>  microsoft/fluentui       <a href="https://github.com/microsoft/fluentui/pull/10866" target="_blank" rel="noopener noreferrer">#10866 ↗</a>  Dropdown ARIA keyboard-nav fix');
    },
    stack() {
      appendLine('<span class="accent-amber">PLATFORM</span>   : Multi-tenant REST/event APIs, throttling, quotas, Kusto observability');
      appendLine('<span class="accent-amber">SYSTEMS</span>    : Kafka, RabbitMQ, Redis, MongoDB, Google Cloud, BigQuery');
      appendLine('<span class="accent-amber">LANGUAGES</span>  : Go, C#/.NET Core, TypeScript, Node.js, Python, Java, SQL');
      appendLine('<span class="accent-amber">AI &amp; TOOLS</span> : Model Context Protocol (MCP), hybrid retrieval, LLM evals');
    },
    links() {
      appendLine('GitHub : <a href="https://github.com/pKalaga" target="_blank" rel="noopener noreferrer">https://github.com/pKalaga ↗</a>');
      appendLine('Site   : <a href="https://pkalaga.github.io" target="_blank" rel="noopener noreferrer">https://pkalaga.github.io ↗</a>');
      appendLine('Source : <a href="https://github.com/pKalaga/pKalaga.github.io" target="_blank" rel="noopener noreferrer">https://github.com/pKalaga/pKalaga.github.io ↗</a>');
    },
    theme(arg) {
      if (arg === 'dark' || arg === 'light') {
        window.setPortfolioTheme(arg);
        appendLine(`Theme set to <span class="accent-cyan">${arg}</span>.`);
      } else {
        appendLine(`Switched theme to <span class="accent-cyan">${window.setPortfolioTheme()}</span>.`);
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
      appendLine(`<span class="accent-cyan">❯</span> ${escapeHtml(trimmed)}`, 'term-cmd-echo');
    }

    if (Object.prototype.hasOwnProperty.call(handlers, key)) {
      handlers[key](args[0]);
    } else {
      appendLine(`<span class="accent-amber">command not found:</span> ${escapeHtml(cmd)}. Type <span class="accent-cyan">help</span>.`);
    }
    termOutput.scrollTop = termOutput.scrollHeight;
  }

  termForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    runCommand(termInput.value);
    termInput.value = '';
  });

  termInput?.addEventListener('keydown', (e) => {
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
      termInput?.focus({ preventScroll: true });
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isShellOpen()) {
      e.preventDefault();
      closeShell();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (isShellOpen()) closeShell();
      else openShell();
      return;
    }

    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '/') {
      e.preventDefault();
      openShell();
    } else if (e.key === 'p') {
      e.preventDefault();
      window.location.assign('resume/platform-ai.pdf?v=20261224');
    } else if (e.key === '1') {
      document.getElementById('work')?.scrollIntoView({ behavior: 'smooth' });
    } else if (e.key === '2') {
      document.getElementById('projects')?.scrollIntoView({ behavior: 'smooth' });
    } else if (e.key === '3') {
      document.getElementById('notes')?.scrollIntoView({ behavior: 'smooth' });
    } else if (e.key === '4') {
      document.getElementById('oss')?.scrollIntoView({ behavior: 'smooth' });
    }
  });
})();
