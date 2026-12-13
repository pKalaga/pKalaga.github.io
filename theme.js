(() => {
  const root = document.documentElement;
  const storageKey = 'pkalaga-theme';
  let theme = 'dark';

  try {
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      root.classList.add('js-motion');
      window.setTimeout(() => {
        if (!window.__motionReady) root.classList.remove('js-motion');
      }, 1500);
    }
  } catch { /* Leave content visible when matchMedia is unavailable. */ }

  function restoreTheme() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'dark' || saved === 'light') theme = saved;
    } catch { /* Keep default theme when storage is unavailable. */ }
    render();
  }

  function render() {
    root.dataset.theme = theme;
    const dark = theme === 'dark';
    const button = document.querySelector('[data-theme-toggle]');
    if (button) {
      button.setAttribute('aria-pressed', String(dark));
      button.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
      button.setAttribute('title', dark ? 'Switch to light theme (t)' : 'Switch to dark theme (t)');
    }
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', dark ? '#070d1c' : '#f3f7ff');
  }

  function setTheme(value) {
    theme = value === 'dark' || value === 'light' ? value : theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(storageKey, theme); } catch { /* Keep this page's choice. */ }
    render();
    return theme;
  }

  restoreTheme();
  window.setPortfolioTheme = setTheme;

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) restoreTheme();
  });

  document.addEventListener('DOMContentLoaded', () => {
    const button = document.querySelector('[data-theme-toggle]');
    if (button) {
      button.addEventListener('click', () => setTheme());
      render();
      button.hidden = false;
    }

    document.querySelectorAll('[data-print-trigger]').forEach((el) => {
      el.addEventListener('click', () => window.print());
    });
  });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 't') setTheme();
  });
})();
