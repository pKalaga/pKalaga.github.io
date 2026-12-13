(() => {
  const root = document.documentElement;
  const storageKey = 'pkalaga-theme';
  let theme = 'dark';

  function restoreTheme() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'dark' || saved === 'light') theme = saved;
    } catch { /* The toggle still works when storage is unavailable. */ }
    render();
  }

  function render() {
    root.dataset.theme = theme;
    const dark = theme === 'dark';
    document.querySelector('[data-theme-toggle]')?.setAttribute('aria-pressed', String(dark));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1a1b26' : '#ffffff');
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
    if (!button) return;
    button.addEventListener('click', () => setTheme());
    render();
    button.hidden = false;
  });
})();
