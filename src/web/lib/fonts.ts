import { desktopSettingsAvailable } from './desktop';
import sans from '../fonts/Geist-Core.woff2?url';
import mono from '../fonts/GeistMono-Core.woff2?url';

function register(family: string, url: string, options: FontFaceDescriptors) {
  const font = new FontFace(family, `url("${url}")`, {
    weight: '100 900',
    display: 'swap',
    ...options,
  });
  document.fonts.add(font);
  return font;
}

function regular(family: string, url: string, subset: string) {
  const full = register(family, url, {});
  if (desktopSettingsAvailable()) return;
  const initial = register(family, subset, {
    unicodeRange:
      'U+0-7F,U+A0,U+B7,U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026,U+20AC,U+2190-2193,U+21E7,U+2212,U+25CF,U+F8FF,U+FB00-FB04',
  });
  const remove = () => document.fonts.delete(initial);
  void initial.loaded.catch(remove);
  void full.loaded.then(remove, () => {});
}

if (typeof FontFace !== 'undefined' && document.fonts) {
  regular('Geist', '/fonts/Geist-Variable.woff2', sans);
  regular('Geist Mono', '/fonts/GeistMono-Variable.woff2', mono);
  register('Geist', '/fonts/Geist-Italic-Variable.woff2', { style: 'italic' });
}
