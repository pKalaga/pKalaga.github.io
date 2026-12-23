(() => {
  window.__motionReady = true;

  const root = document.documentElement;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const progressBar = document.querySelector('.scroll-progress');
  const topbar = document.querySelector('.topbar');
  const heroName = document.querySelector('.hero-name');
  const nextPortrait = document.querySelector('[data-next-portrait]');
  if (nextPortrait) {
    const image = nextPortrait.parentElement.querySelector('img');
    const portraits = [
      [image.src, image.alt],
      ['portraits/park.webp', 'Prashanth Kalaga outdoors'],
      ['portraits/studio.webp', 'Prashanth Kalaga indoors'],
    ];
    let current = 0;
    nextPortrait.hidden = false;
    nextPortrait.addEventListener('click', () => {
      current = (current + 1) % portraits.length;
      [image.src, image.alt] = portraits[current];
    });
  }
  const ambient = document.querySelector('.ambient');
  const scrollCue = document.querySelector('.scroll-cue');
  const stackItems = Array.from(document.querySelectorAll('.stack-item'));
  const timeline = document.querySelector('.timeline');
  const timelineItems = Array.from(document.querySelectorAll('.timeline-item'));
  const initiatives = Array.from(document.querySelectorAll('.initiative'));
  const bokehNodes = Array.from(document.querySelectorAll('[data-bokeh]'));
  const bokehOrbs = Array.from(document.querySelectorAll('.bokeh-orb'));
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
      if (heroName) {
        const topbarBottom = topbar.getBoundingClientRect().bottom;
        const heroRect = heroName.getBoundingClientRect();
        topbar.classList.toggle('is-brand-visible', heroRect.bottom <= topbarBottom + 4);
      } else {
        topbar.classList.add('is-brand-visible');
      }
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
        if (item.classList.contains('is-filtered-out')) {
          item.classList.remove('is-active', 'is-passed');
          return;
        }
        const itemRect = item.getBoundingClientRect();
        const active = itemRect.top <= focusLine && itemRect.bottom >= 96;
        const passed = itemRect.top <= focusLine;
        item.classList.toggle('is-active', active);
        item.classList.toggle('is-passed', passed);
      });

      if (initiatives.length) {
        const initFocusLine = window.innerHeight * 0.44;
        let activeInit = null;
        let closestDist = Infinity;
        for (const el of initiatives) {
          if (el.classList.contains('is-filtered-out')) continue;
          const r = el.getBoundingClientRect();
          if (r.height === 0) continue;
          if (r.top <= window.innerHeight * 0.68 && r.bottom >= 96) {
            const center = (r.top + r.bottom) * 0.5;
            const dist = Math.abs(center - initFocusLine);
            if (dist < closestDist) {
              closestDist = dist;
              activeInit = el;
            }
          }
        }
        initiatives.forEach((el) => {
          el.classList.toggle('is-focus', el === activeInit);
        });
      }
    }

    // Continuous bokeh depth-of-field focus & rolling parallax orbs (/resume/)
    if (bokehNodes.length) {
      if (reducedMotion) {
        bokehNodes.forEach((el) => {
          el.style.setProperty('--bokeh-focus', '1');
          el.style.setProperty('--bokeh-shift', '0');
          el.classList.add('is-sharp');
        });
      } else {
        const vh = window.innerHeight || 800;
        const bandTop = vh * 0.04;
        const bandBottom = vh * 0.96;
        const falloff = Math.max(180, vh * 0.32);
        const docBottomDist = Math.max(0, document.documentElement.scrollHeight - (scrollY + vh));
        const topBoost = Math.max(0, Math.min(1, 1 - scrollY / 160));
        const bottomBoost = Math.max(0, Math.min(1, 1 - docBottomDist / 240));

        bokehNodes.forEach((el) => {
          const r = el.getBoundingClientRect();
          const center = r.top + Math.min(r.height * 0.5, vh * 0.28);
          let focus = 1;
          let shift = 0;

          if (center < bandTop) {
            const dist = (bandTop - center) / falloff;
            focus = Math.max(0, 1 - dist);
            shift = -Math.min(1, dist);
          } else if (center > bandBottom) {
            const dist = (center - bandBottom) / falloff;
            focus = Math.max(0, 1 - dist);
            shift = Math.min(1, dist);
          }

          // Smooth continuous edge ramps so first/last visible sections stay sharp on load and at page bottom
          if (topBoost > 0 && r.top >= -20 && r.top < vh * 1.08) {
            focus = Math.max(focus, topBoost);
            shift *= 1 - topBoost;
          }
          if (bottomBoost > 0 && r.bottom <= vh + 40 && r.top > vh * 0.1) {
            focus = Math.max(focus, bottomBoost);
            shift *= 1 - bottomBoost;
          }

          // Smoothstep easing for photographic rack-focus snap
          const eased = focus * focus * (3 - 2 * focus);
          el.style.setProperty('--bokeh-focus', eased.toFixed(4));
          el.style.setProperty('--bokeh-shift', shift.toFixed(4));
          el.classList.toggle('is-sharp', eased >= 0.82);
        });
      }
    }

    if (bokehOrbs.length && !reducedMotion) {
      const speeds = [0.22, -0.16, 0.3, -0.24, 0.18];
      const sways = [42, -56, 36, -48, 52];
      const angle = ratio * Math.PI * 2.4;
      bokehOrbs.forEach((orb, idx) => {
        const y = -scrollY * speeds[idx % speeds.length] * 0.55;
        const x = Math.sin(angle + idx * 1.35) * sways[idx % sways.length];
        const s = 0.94 + Math.cos(angle * 0.8 + idx) * 0.1;
        orb.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
      });
    }

    if (timeline && !reducedMotion) {
      timeline.style.setProperty('--aurora-scroll', `${(ratio * 180).toFixed(1)}%`);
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
    const visibleTargets = spyTargets.filter(({ target }) => !target.classList.contains('is-filtered-out'));
    if (!visibleTargets.length) return;
    const anchorY = 148;
    let current = visibleTargets[0];

    for (const pair of visibleTargets) {
      if (pair.target.getBoundingClientRect().top <= anchorY) {
        current = pair;
      }
    }

    // Highlight last section when scrolled to bottom
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24) {
      current = visibleTargets[visibleTargets.length - 1];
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

  // -------------------------------------------------------------------------
  // 4. Interactive Resume Experience (View Switcher, Pattern Cards, Filters)
  // -------------------------------------------------------------------------
  const experienceViews = document.querySelector('[data-exp-view]');
  const viewTabs = Array.from(document.querySelectorAll('.view-tab[data-view-mode]'));
  const tlEntries = Array.from(document.querySelectorAll('.tl-entry[data-domains]'));
  const tlCompanies = Array.from(document.querySelectorAll('.tl-company[data-company]'));
  const filterPills = Array.from(document.querySelectorAll('.filter-pill[data-filter]'));
  const domainCards = Array.from(document.querySelectorAll('.domain-card[data-domain-card]'));
  const filterStatusEl = document.querySelector('[data-filter-status]');
  const expandAllBtn = document.querySelector('[data-expand-all]');
  const tlDetails = Array.from(document.querySelectorAll('.tl-details'));

  if (tlEntries.length) {
    const VALID_VIEWS = new Set(viewTabs.map((tab) => tab.dataset.viewMode).filter(Boolean));
    const DOMAIN_LABELS = {
      all: 'All patterns',
      platform: 'Multi-Tenant APIs',
      lists: 'Extensible UI & Flows',
      ai: 'AI & Agents',
      data: 'Data Pipelines',
    };

    const domainCounts = {};
    let activeDomain = 'all';
    let activeView = (experienceViews && experienceViews.dataset.expView) || 'timeline';

    // Sync exact counts dynamically from DOM so counts never drift
    const countEls = Array.from(document.querySelectorAll('[data-count-for]'));
    countEls.forEach((el) => {
      const key = el.getAttribute('data-count-for');
      const count = key === 'all'
        ? tlEntries.length
        : tlEntries.filter((entry) => (entry.dataset.domains || '').split(/\s+/).includes(key)).length;
      domainCounts[key] = count;
      el.textContent = String(count);
    });

    function formatCountLabel(key) {
      const n = domainCounts[key] ?? 0;
      return `${n} ${n === 1 ? 'milestone' : 'milestones'}`;
    }

    document.querySelectorAll('[data-count-label]').forEach((el) => {
      const key = el.getAttribute('data-count-label');
      if (key) el.textContent = formatCountLabel(key);
    });

    function setExperienceView(nextView, { updateUrl = false } = {}) {
      if (!experienceViews || !VALID_VIEWS.has(nextView)) return;
      activeView = nextView;
      experienceViews.dataset.expView = nextView;

      viewTabs.forEach((tab) => {
        const isSelected = tab.dataset.viewMode === nextView;
        tab.classList.toggle('is-active', isSelected);
        tab.setAttribute('aria-selected', String(isSelected));
        tab.tabIndex = isSelected ? 0 : -1;
      });

      if (updateUrl && window.history && window.history.replaceState) {
        const url = new URL(window.location.href);
        if (nextView === 'timeline') {
          url.searchParams.delete('view');
        } else {
          url.searchParams.set('view', nextView);
        }
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }

      requestScrollTick();
    }

    viewTabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => {
        const requested = tab.dataset.viewMode;
        if (requested && requested !== activeView) {
          setExperienceView(requested, { updateUrl: true });
        }
      });

      tab.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        let targetIdx = idx;
        if (e.key === 'ArrowRight') targetIdx = (idx + 1) % viewTabs.length;
        if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + viewTabs.length) % viewTabs.length;
        if (e.key === 'Home') targetIdx = 0;
        if (e.key === 'End') targetIdx = viewTabs.length - 1;
        const targetTab = viewTabs[targetIdx];
        if (targetTab) {
          targetTab.focus();
          setExperienceView(targetTab.dataset.viewMode, { updateUrl: true });
        }
      });
    });

    const initialViewParam = new URLSearchParams(window.location.search).get('view');
    if (initialViewParam && VALID_VIEWS.has(initialViewParam)) {
      setExperienceView(initialViewParam);
    } else if (window.location.hash === '#domains' && VALID_VIEWS.has('cards')) {
      setExperienceView('cards');
    } else {
      setExperienceView(activeView);
    }

    function syncExpandButton() {
      if (!expandAllBtn) return;
      const visibleDetails = tlDetails.filter((d) => {
        const entry = d.closest('.tl-entry');
        return !entry || !entry.classList.contains('is-filtered-out');
      });
      const allOpen = visibleDetails.length > 0 && visibleDetails.every((d) => d.open);
      expandAllBtn.setAttribute('aria-expanded', String(allOpen));
      expandAllBtn.textContent = allOpen ? 'Collapse all' : 'Expand all';
    }

    function applyDomainFilter(nextDomain) {
      const domain = nextDomain || 'all';
      activeDomain = domain;
      if (timeline) {
        timeline.classList.toggle('is-filtered', domain !== 'all');
      }
      let visibleCount = 0;

      tlEntries.forEach((entry) => {
        const domains = (entry.dataset.domains || '').split(/\s+/).filter(Boolean);
        const match = domain === 'all' || domains.includes(domain);
        entry.classList.toggle('is-filtered-out', !match);
        if (match) visibleCount += 1;
      });

      tlCompanies.forEach((company) => {
        const visibleInCompany = company.querySelectorAll('.tl-entry:not(.is-filtered-out)').length;
        company.classList.toggle('is-filtered-out', visibleInCompany === 0);
        company.classList.toggle('has-single-entry', visibleInCompany === 1);
      });

      filterPills.forEach((pill) => {
        const isSelected = pill.dataset.filter === domain;
        pill.classList.toggle('is-active', isSelected);
        pill.setAttribute('aria-pressed', String(isSelected));
      });

      domainCards.forEach((card) => {
        const key = card.dataset.domainCard;
        const isSelected = key === domain;
        const isDimmed = domain !== 'all' && !isSelected;
        card.classList.toggle('is-active', isSelected);
        card.classList.toggle('is-dimmed', isDimmed);
        card.setAttribute('aria-pressed', String(isSelected));
        const statusBadge = card.querySelector('[data-domain-status]');
        if (statusBadge) {
          statusBadge.textContent = isSelected ? 'Active · Clear' : formatCountLabel(key);
        }
      });

      if (filterStatusEl) {
        const total = tlEntries.length;
        filterStatusEl.textContent = domain === 'all'
          ? `${total} of ${total}`
          : `${visibleCount} of ${total} · ${DOMAIN_LABELS[domain] || domain}`;
      }

      syncExpandButton();
      requestScrollTick();
    }

    filterPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const requested = pill.dataset.filter || 'all';
        const next = requested !== 'all' && requested === activeDomain ? 'all' : requested;
        applyDomainFilter(next);
      });
    });

    domainCards.forEach((card) => {
      const toggleCard = () => {
        const requested = card.dataset.domainCard || 'all';
        const next = requested === activeDomain ? 'all' : requested;
        applyDomainFilter(next);
      };

      card.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        toggleCard();
      });

      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleCard();
        }
      });
    });

    if (expandAllBtn) {
      expandAllBtn.addEventListener('click', () => {
        const visibleDetails = tlDetails.filter((d) => {
          const entry = d.closest('.tl-entry');
          return !entry || !entry.classList.contains('is-filtered-out');
        });
        const shouldOpen = !visibleDetails.every((d) => d.open);
        visibleDetails.forEach((d) => {
          d.open = shouldOpen;
        });
        syncExpandButton();
        requestScrollTick();
      });
    }

    tlDetails.forEach((d) => {
      d.addEventListener('toggle', () => {
        syncExpandButton();
        requestScrollTick();
      });
    });

    function pulseTarget(target) {
      const entry = target.classList.contains('tl-entry')
        ? target
        : target.querySelector('.tl-entry:not(.is-filtered-out)');
      if (!entry) return;
      entry.classList.remove('is-jumped');
      void entry.offsetWidth;
      entry.classList.add('is-jumped');
      window.setTimeout(() => entry.classList.remove('is-jumped'), 1350);
    }

    function jumpToMilestone(id) {
      const target = document.getElementById(id);
      if (!target) return;
      if (id === 'domains' && VALID_VIEWS.has('cards')) {
        setExperienceView('cards', { updateUrl: true });
      }
      const hidden = target.classList.contains('is-filtered-out') || Boolean(target.closest('.is-filtered-out'));
      if (hidden) {
        applyDomainFilter('all');
      }
      if (window.history && window.history.replaceState) {
        const url = new URL(window.location.href);
        window.history.replaceState(null, '', `${url.pathname}${url.search}#${encodeURIComponent(id)}`);
      }
      target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
      pulseTarget(target);
      requestScrollTick();
    }

    document.querySelectorAll('[data-jump-target]').forEach((link) => {
      link.addEventListener('click', (e) => {
        const id = link.getAttribute('data-jump-target');
        if (!id) return;
        e.preventDefault();
        jumpToMilestone(id);
      });
    });

    // Clear active domain filter if user deep-links into a hidden milestone
    function ensureHashVisible() {
      const raw = window.location.hash;
      if (!raw || raw.length < 2) return;
      const id = decodeURIComponent(raw.slice(1));
      if (id === 'domains' && VALID_VIEWS.has('cards')) {
        setExperienceView('cards');
        return;
      }
      const target = document.getElementById(id);
      if (!target) return;
      if (target.classList.contains('is-filtered-out') || target.closest('.is-filtered-out')) {
        applyDomainFilter('all');
      }
      pulseTarget(target);
    }
    window.addEventListener('hashchange', ensureHashVisible);

    // Initialize company single-entry classes cleanly for Cards view
    applyDomainFilter('all');

    // Escape clears an active filter
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || activeDomain === 'all') return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      applyDomainFilter('all');
    });

    // Ensure print expands all details and restores state after printing
    let closedBeforePrint = [];
    window.addEventListener('beforeprint', () => {
      closedBeforePrint = tlDetails.filter((d) => !d.open);
      closedBeforePrint.forEach((d) => {
        d.open = true;
      });
    });
    window.addEventListener('afterprint', () => {
      closedBeforePrint.forEach((d) => {
        d.open = false;
      });
      closedBeforePrint = [];
      syncExpandButton();
    });

    // Optional live GitHub star badge (graceful silent fallback)
    document.querySelectorAll('.tl-stars[data-repo]').forEach((el) => {
      const repo = el.dataset.repo;
      if (!repo) return;
      const cacheKey = `gh-stars:${repo}`;
      const formatStars = (n) => `★ ${n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : n}`;
      try {
        const cached = window.sessionStorage && window.sessionStorage.getItem(cacheKey);
        if (cached) {
          el.textContent = cached;
          return;
        }
      } catch (_) {}
      window.fetch(`https://api.github.com/repos/${repo}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && typeof data.stargazers_count === 'number') {
            const label = formatStars(data.stargazers_count);
            el.textContent = label;
            try {
              if (window.sessionStorage) window.sessionStorage.setItem(cacheKey, label);
            } catch (_) {}
          }
        })
        .catch(() => {});
    });

    syncExpandButton();
  }

  window.addEventListener('scroll', requestScrollTick, { passive: true });
  window.addEventListener('resize', requestScrollTick, { passive: true });
  updateScrollEffects();

  // -------------------------------------------------------------------------
  // 5. Subtle Pointer Spotlight on Cards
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
