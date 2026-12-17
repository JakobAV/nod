export function startHeroVideo() {
  const play = document.getElementById('heroPlayBtn');
  const slot = document.getElementById('heroVideo');
  if (!play || !slot) return;

  play.addEventListener('click', () => {
    const frame = document.createElement('iframe');
    frame.src = `https://www.youtube-nocookie.com/embed/${slot.dataset.youtube}?autoplay=1&rel=0&playsinline=1`;
    frame.title = "Nod: What's New";
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    slot.replaceWith(frame);
    play.remove();
    frame.closest('.lp-demo-photo')?.classList.add('is-playing');
    frame.focus();
  });
}
