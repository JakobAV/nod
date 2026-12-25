(() => {
  let theme;
  try {
    theme = localStorage.getItem('nod.theme');
  } catch {}
  if (theme !== 'light' && theme !== 'dark')
    theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#1e1b21' : '#fdfcfe');
  const { platform, maxTouchPoints, userAgent } = navigator;
  const ios = /iPhone|iPad|iPod/.test(platform) || (platform === 'MacIntel' && maxTouchPoints > 1);
  if (ios && /\(KHTML, like Gecko\) Version\/\S+ (Mobile\/\S+ )?Safari\/\S+$/.test(userAgent))
    document
      .querySelector('meta[name="viewport"]')
      ?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1');
})();
