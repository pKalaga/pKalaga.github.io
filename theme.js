(() => {
  const root = document.documentElement;
  const storageKey = 'pkalaga-theme';
  const colors = { dark: '#25172b', light: '#fff0d8', minimal: '#ffffff' };
  const themes = Object.keys(colors);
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
      theme = themes.includes(saved) ? saved : 'dark';
    } catch { /* Keep default theme when storage is unavailable. */ }
    render();
  }

  function render() {
    root.dataset.theme = theme;
    const switcher = document.querySelector('[data-theme-switcher]');
    if (switcher) switcher.value = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', colors[theme]);
  }

  function setTheme(value) {
    theme = themes.includes(value) ? value : themes[(themes.indexOf(theme) + 1) % themes.length];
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
    const switcher = document.querySelector('[data-theme-switcher]');
    if (switcher) {
      switcher.addEventListener('change', () => setTheme(switcher.value));
      render();
      switcher.hidden = false;
    }

    document.querySelectorAll('[data-print-trigger]').forEach((el) => {
      el.addEventListener('click', () => window.print());
    });
  });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 't') setTheme();
  });
})();
