// EM Loyalty: Once-per-load scroll reveals, staggered lists, and realtime value pulses
// Supports body[data-wait-ready] so dashboard animations start AFTER Supabase data loads.
(() => {
    const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const revealedGroups = new Set();
    const pendingStaggers = new Map();
    const STAGGER_MS = 130;
    const MAX_STAGGER_STEPS = 10; // smooth one-by-one pace while capping long lists
    let scrollsStarted = false;
    let readyCalled = false;

    const waitsForData = () => document.body && document.body.hasAttribute('data-wait-ready');
    const isPageReady = () => !waitsForData() || document.body.classList.contains('page-ready');

    function initScrollReveals() {
        if (scrollsStarted) return;
        const targets = document.querySelectorAll('.name-tag, .card, .kpi-card');
        if (!targets.length) return;
        scrollsStarted = true;

        if (REDUCED || typeof IntersectionObserver === 'undefined') {
            targets.forEach((el) => el.classList.add('reveal', 'is-visible'));
            return;
        }

        const observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                entry.target.classList.add('is-visible');
                observer.unobserve(entry.target); // never replay on scroll up/down
            });
        }, {
            threshold: 0.06,
            rootMargin: '0px 0px -20px 0px'
        });

        targets.forEach((el, idx) => {
            el.classList.add('reveal');
            const rect = el.getBoundingClientRect();
            const inViewNow = rect.top < window.innerHeight && rect.bottom > 0;
            if (inViewNow) {
                const delay = Math.min(idx, 6) * 120;
                setTimeout(() => el.classList.add('is-visible'), delay);
            } else {
                observer.observe(el);
            }
        });
    }

    function runStagger(container, selector, key) {
        const items = Array.from(container.querySelectorAll(selector))
            .filter((el) => !el.classList.contains('empty-state'));
        if (!items.length) return;

        const alreadySettled = key && revealedGroups.has(key);
        if (REDUCED || alreadySettled) {
            items.forEach((el) => {
                el.classList.add('stagger-item', 'is-revealed');
                el.style.removeProperty('--stagger-delay');
            });
            return;
        }

        if (key) revealedGroups.add(key);

        items.forEach((el, idx) => {
            const delay = Math.min(idx, MAX_STAGGER_STEPS) * STAGGER_MS;
            el.style.setProperty('--stagger-delay', `${delay}ms`);
            el.classList.add('stagger-item');
        });

        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                items.forEach((el, idx) => {
                    const delay = Math.min(idx, MAX_STAGGER_STEPS) * STAGGER_MS;
                    el.classList.add('is-revealed');
                    setTimeout(() => el.style.removeProperty('--stagger-delay'), delay + 950);
                });
            });
        });
    }

    // One-by-one staggered reveal; waits until page-ready if data-wait-ready is set
    window.revealStagger = function revealStagger(container, selector = ':scope > *', groupKey = '') {
        if (!container) return;
        const key = groupKey || container.id || '';

        if (!isPageReady()) {
            // Prep items in hidden state and queue until markPageReady() fires
            const items = Array.from(container.querySelectorAll(selector))
                .filter((el) => !el.classList.contains('empty-state'));
            items.forEach((el) => el.classList.add('stagger-item'));
            if (key) pendingStaggers.set(key, { container, selector, key });
            return;
        }

        runStagger(container, selector, key);
    };

    // Call once after initial Supabase data finishes rendering
    window.markPageReady = function markPageReady() {
        if (readyCalled) return;
        readyCalled = true;
        if (!document.body) return;

        document.body.classList.add('page-ready');
        initScrollReveals();

        // Flush any staggers queued while data was loading
        requestAnimationFrame(() => {
            pendingStaggers.forEach(({ container, selector, key }) => {
                runStagger(container, selector, key);
            });
            pendingStaggers.clear();
        });
    };

    // Subtle single pulse only when a tracked value changes AFTER the first render
    window.pulseOnChange = function pulseOnChange(el, nextValue) {
        if (!el || REDUCED) return;
        const val = String(nextValue ?? '');
        const prev = el.dataset.animPrev;
        el.dataset.animPrev = val;
        if (prev === undefined || prev === val) return;

        el.classList.remove('value-pulse');
        void el.offsetWidth;
        el.classList.add('value-pulse');
        el.addEventListener('animationend', () => el.classList.remove('value-pulse'), { once: true });
    };

    function boot() {
        if (waitsForData()) {
            // Safety fallback so a slow/failed request can never leave the page hidden
            setTimeout(() => {
                if (!readyCalled) window.markPageReady();
            }, 4500);
        } else {
            initScrollReveals();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        boot();
    }
})();
