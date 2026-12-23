(() => {
  const root = document.documentElement;
  const storageKey = 'pkalaga-theme';
  const choices = {
    dark: { label: 'Sunset dark', color: '#25172b' },
    light: { label: 'Sunset light', color: '#fff0d8' },
    minimal: { label: 'Minimalism', color: '#ffffff' },
  };
  const themes = Object.keys(choices);
  let theme = 'dark';
  let trigger;
  let items = [];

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
    const { label, color } = choices[theme];
    if (trigger) {
      trigger.textContent = label;
      trigger.setAttribute('aria-label', `Theme: ${label}`);
      trigger.dataset.preview = theme;
      items.forEach(item => item.setAttribute('aria-checked', String(item.value === theme)));
    }
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', color);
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

  function initSwitcher(switcher) {
    switcher.innerHTML = `
      <button type="button" class="theme-trigger" aria-haspopup="menu" aria-expanded="false"
        aria-controls="theme-menu" title="Change theme (t)"></button>
      <div id="theme-menu" role="menu" aria-label="Theme" hidden>
        ${themes.map(key => `
          <button type="button" role="menuitemradio" tabindex="-1" value="${key}"
            data-preview="${key}">${choices[key].label}</button>`).join('')}
      </div>`;
    trigger = switcher.querySelector('.theme-trigger');
    const menu = switcher.querySelector('[role="menu"]');
    items = Array.from(menu.querySelectorAll('button'));

    function open(index = themes.indexOf(theme)) {
      menu.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      items[index].focus({ preventScroll: true });
    }

    function close(restoreFocus = false) {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    trigger.addEventListener('click', () => menu.hidden ? open() : close(true));
    items.forEach(item => item.addEventListener('click', () => {
      setTheme(item.value);
      close(true);
    }));
    switcher.addEventListener('keydown', event => {
      const index = items.indexOf(event.target);
      const last = items.length - 1;
      switch (event.key) {
        case 'ArrowDown': open(index === last ? 0 : index + 1); break;
        case 'ArrowUp': open(index <= 0 ? last : index - 1); break;
        case 'Home': if (menu.hidden) return; open(0); break;
        case 'End': if (menu.hidden) return; open(last); break;
        case 'Escape': if (menu.hidden) return; close(true); break;
        case 'Tab': if (!menu.hidden) close(true); return;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
    const dismiss = event => {
      if (!menu.hidden && !switcher.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    render();
    switcher.hidden = false;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const switcher = document.querySelector('[data-theme-switcher]');
    if (switcher) initSwitcher(switcher);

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
