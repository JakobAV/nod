const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function startCtaNod() {
  const wrap = document.querySelector('.lp-cta-nod-wrap');
  const host = wrap?.querySelector('.lp-cta-nod');
  const button = wrap?.querySelector('.lp-final-cta-btn');
  if (!wrap || !host || !button) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let avatar = null;
  let spot = 0.78;
  let wanderTimer = 0;

  const place = (to) => {
    spot = clamp(to, 0.12, 0.88);
    host.style.setProperty('--spot', String(spot));
  };

  let inView = !('IntersectionObserver' in window);
  const wander = () => {
    window.clearTimeout(wanderTimer);
    if (reduced || !inView) return;
    wanderTimer = window.setTimeout(
      () => {
        if (inView && !wrap.matches(':hover')) {
          place(spot > 0.5 ? 0.15 + Math.random() * 0.3 : 0.55 + Math.random() * 0.3);
          window.setTimeout(() => inView && avatar?.poke(), 520);
        }
        wander();
      },
      3800 + Math.random() * 2600,
    );
  };

  const lookAt = (event) => {
    if (!avatar) return;
    const box = host.getBoundingClientRect();
    const x = (event.clientX - (box.left + box.width / 2)) / 260;
    const y = (event.clientY - (box.top + box.height / 2)) / 260;
    avatar.look([clamp(x, -0.7, 0.7), clamp(y, -0.3, 0.3)]);
  };

  let target = null;
  let frame = 0;
  let last = 0;
  const follow = (now) => {
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    if (target === null) {
      frame = 0;
      last = 0;
      host.classList.remove('is-following');
      return;
    }
    place(spot + (target - spot) * (1 - Math.exp(-12 * dt)));
    frame = requestAnimationFrame(follow);
  };

  wrap.addEventListener('pointermove', (event) => {
    lookAt(event);
    if (reduced) return;
    const box = button.getBoundingClientRect();
    target = clamp((event.clientX - box.left) / box.width, 0.12, 0.88);
    host.classList.add('is-following');
    if (!frame) frame = requestAnimationFrame(follow);
  });
  wrap.addEventListener('pointerleave', () => {
    target = null;
    avatar?.look(null);
  });
  button.addEventListener('pointerenter', () => avatar?.poke());
  button.addEventListener('focus', () => avatar?.poke());

  place(spot);

  let loaded = false;
  let loadTimer = 0;
  const load = () => {
    if (loaded) return;
    loaded = true;
    import('../../../src/web/lib/clay/avatar.js').then((module) => {
      const mount = () => {
        if (avatar || !module.clayAvailable()) return;
        avatar = module.createAvatar(
          host,
          { character: 'nod', color: 'pink', state: 'idle' },
          { arrive: true },
        );
        host.classList.add('is-live');
        wander();
      };
      const schedule = () => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(mount, { timeout: 600 });
        else setTimeout(mount, 120);
      };
      schedule();
      module.subscribeClayAvailability(mount);
    });
  };
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        inView = entries.some((entry) => entry.isIntersecting);
        clearTimeout(loadTimer);
        if (inView) {
          loadTimer = setTimeout(load, 180);
          if (avatar) wander();
        } else {
          window.clearTimeout(wanderTimer);
        }
      },
      { rootMargin: '300px' },
    ).observe(wrap);
  } else {
    load();
  }
}
