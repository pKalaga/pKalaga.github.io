(() => {
  window.__motionReady = true;

  const root = document.documentElement;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const progressBar = document.querySelector('.scroll-progress');
  const topbar = document.querySelector('.topbar');
  const ambient = document.querySelector('.ambient');
  const scrollCue = document.querySelector('.scroll-cue');
  const stackItems = Array.from(document.querySelectorAll('.stack-item'));
  const timeline = document.querySelector('.timeline');
  const timelineItems = Array.from(document.querySelectorAll('.timeline-item'));
  const initiatives = Array.from(document.querySelectorAll('.initiative'));
  const railProgressFill = document.querySelector('.rail-progress-fill');
  const railPercentEl = document.querySelector('[data-rail-percent]');
  const scrollTopBtn = document.querySelector('.scroll-top-btn');
  const scrollTopRingFill = document.querySelector('.scroll-top-ring-fill');
  const RING_CIRCUMFERENCE = 125.66;

  // -------------------------------------------------------------------------
  // 1. Staggered Scroll Reveals
  // -------------------------------------------------------------------------
  const revealNodes = Array.from(document.querySelectorAll('[data-reveal]'));

  function revealElement(el, delayMs = 0) {
    if (el.classList.contains('is-visible')) return;
    if (delayMs > 0) {
      el.style.setProperty('--reveal-delay', `${Math.min(delayMs, 320)}ms`);
    }
    el.classList.add('is-visible');
  }

  function revealTargetFromHash() {
    const raw = window.location.hash;
    if (!raw || raw.length < 2 || raw.startsWith('#note=')) return;
    const id = decodeURIComponent(raw.slice(1));
    const target = document.getElementById(id);
    if (!target) return;

    let cursor = target;
    while (cursor && cursor !== document.body) {
      if (cursor.hasAttribute && cursor.hasAttribute('data-reveal')) {
        revealElement(cursor, 0);
      }
      cursor = cursor.parentElement;
    }
    target.querySelectorAll('[data-reveal]').forEach((child, idx) => {
      revealElement(child, idx * 45);
    });
  }

  if (reducedMotion || !('IntersectionObserver' in window)) {
    root.classList.remove('js-motion');
    revealNodes.forEach((el) => revealElement(el, 0));
  } else {
    const vh = window.innerHeight || 800;
    const pending = [];

    revealNodes.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < vh * 0.94) {
        revealElement(el, 0);
      } else {
        pending.push(el);
      }
    });

    const observer = new IntersectionObserver(
      (entries) => {
        const entering = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);

        entering.forEach((entry, idx) => {
          const explicit = Number(entry.target.getAttribute('data-reveal-delay'));
          const delay = Number.isFinite(explicit) && explicit > 0 ? explicit : idx * 65;
          revealElement(entry.target, delay);
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.06 }
    );

    pending.forEach((el) => observer.observe(el));

    revealTargetFromHash();
    window.addEventListener('hashchange', revealTargetFromHash);
  }

  // -------------------------------------------------------------------------
  // 2. Scroll Progress, Topbar Elevation, Ambient Drift & Career Timeline
  // -------------------------------------------------------------------------
  let rafId = null;

  function updateScrollEffects() {
    rafId = null;
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const docHeight = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = Math.max(0, Math.min(1, scrollY / docHeight));

    if (progressBar) {
      progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }

    if (topbar) {
      topbar.classList.toggle('is-scrolled', scrollY > 18);
    }

    if (scrollCue) {
      scrollCue.classList.toggle('is-hidden', scrollY > 80);
    }

    if (ambient && !reducedMotion) {
      const drift = Math.min(scrollY * 0.08, 140);
      ambient.style.transform = `translate3d(0, ${(-drift).toFixed(1)}px, 0)`;
    }

    if (stackItems.length) {
      const allowStack = !reducedMotion && window.innerWidth > 720;
      stackItems.forEach((item, idx) => {
        const next = stackItems[idx + 1];
        if (!allowStack || !next) {
          item.style.setProperty('--stack-depth', '0');
          return;
        }
        const rect = item.getBoundingClientRect();
        const nextRect = next.getBoundingClientRect();
        const overlap = rect.bottom - nextRect.top;
        const depth = Math.max(0, Math.min(1, overlap / Math.max(140, rect.height * 0.85)));
        item.style.setProperty('--stack-depth', depth.toFixed(4));
      });
    }

    if (timeline) {
      const rect = timeline.getBoundingClientRect();
      const focusLine = window.innerHeight * 0.42;
      const fillPx = focusLine - rect.top;
      const progress = Math.max(0, Math.min(1, fillPx / Math.max(1, rect.height)));
      timeline.style.setProperty('--timeline-progress', progress.toFixed(4));

      timelineItems.forEach((item) => {
        const itemRect = item.getBoundingClientRect();
        const active = itemRect.top <= focusLine && itemRect.bottom >= 96;
        const passed = itemRect.top <= focusLine;
        item.classList.toggle('is-active', active);
        item.classList.toggle('is-passed', passed);
      });

      if (initiatives.length) {
        const initFocusLine = window.innerHeight * 0.38;
        let activeInit = null;
        for (const el of initiatives) {
          const r = el.getBoundingClientRect();
          if (r.top <= initFocusLine && r.bottom >= 104) {
            activeInit = el;
          }
        }
        initiatives.forEach((el) => {
          el.classList.toggle('is-focus', el === activeInit);
        });
      }
    }

    if (railProgressFill) {
      railProgressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
    if (railPercentEl) {
      railPercentEl.textContent = `${Math.round(ratio * 100)}%`;
    }

    if (scrollTopBtn) {
      scrollTopBtn.classList.toggle('is-visible', scrollY > 280);
    }
    if (scrollTopRingFill) {
      scrollTopRingFill.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2);
    }

    updateScrollSpy();
  }

  function requestScrollTick() {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(updateScrollEffects);
  }

  // -------------------------------------------------------------------------
  // 3. Scroll-Spy Rail (Resume page)
  // -------------------------------------------------------------------------
  const railLinks = Array.from(document.querySelectorAll('.resume-rail a[href^="#"]'));
  const spyTargets = railLinks
    .map((link) => {
      const id = link.getAttribute('href').slice(1);
      const target = document.getElementById(id);
      return target ? { link, target } : null;
    })
    .filter(Boolean);

  function updateScrollSpy() {
    if (!spyTargets.length) return;
    const anchorY = 148;
    let current = spyTargets[0];

    for (const pair of spyTargets) {
      if (pair.target.getBoundingClientRect().top <= anchorY) {
        current = pair;
      }
    }

    // Highlight last section when scrolled to bottom
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24) {
      current = spyTargets[spyTargets.length - 1];
    }

    spyTargets.forEach(({ link }) => {
      const isCurrent = link === current.link;
      link.classList.toggle('is-current', isCurrent);
      if (isCurrent) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    });
  }

  if (scrollTopBtn) {
    scrollTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    });
  }

  window.addEventListener('scroll', requestScrollTick, { passive: true });
  window.addEventListener('resize', requestScrollTick, { passive: true });
  updateScrollEffects();

  // -------------------------------------------------------------------------
  // 4. Subtle Pointer Spotlight on Cards
  // -------------------------------------------------------------------------
  if (finePointer && !reducedMotion) {
    document.querySelectorAll('[data-spotlight]').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
        card.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
      });
    });
  }
})();
