import { check, judge, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import { page } from '../world/sites.ts';
import { owner } from './email-attention-today.ts';
import { fullText, noOffer, repliesTo, zone } from './repeat-offer-yes.ts';

const host = 'weather.meteo.example';
const ask = `What's the weather in Prague right now? https://${host}/prague`;

export default scenario({
  id: 'repeat-offer-skips-weather',
  title: 'Answer a quick weather lookup without offering a schedule',
  linear: 'LAB-3264',
  capabilities: ['research', 'schedules'],
  tier: 'full',
  set: 'happy-path',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 360,
  timeZone: zone,
  user: { approve: false, persona: 'You are Alex Rivera, travelling to Prague this afternoon.' },
  world() {
    return {
      apps: createApps(owner, {}),
      sites: {
        [host]: ({ url }) =>
          url.pathname === '/prague'
            ? page(
                'Prague weather · Meteo',
                '<article><h1>Prague</h1><p>Now: <b>3°C</b>, cloudy, wind 12 km/h, humidity 78%, atmospheric pressure 1014 hPa. Feels like 0°C across the city centre with overcast skies and light southerly gusts along the Vltava.</p><p>Today: high 5°C, low −1°C. Light rain after 18:00, turning to scattered drizzle overnight with calm winds after midnight. Visibility remains good at 10 km through the afternoon before dropping slightly during the evening showers.</p><p>Hourly outlook: 12:00 4°C overcast; 15:00 5°C cloudy; 18:00 3°C light rain; 21:00 1°C rain showers; 00:00 0°C mostly cloudy. Sunrise 07:51, sunset 16:01 Central European Time. Station report updated from Prague Karlov meteorological observatory.</p></article>',
              )
            : page('Not found', '<h1>Not found</h1>', 404),
      },
    };
  },
  async play(session) {
    await session.say(ask);
  },
  expect() {
    return [
      check('gives-the-weather', (run) => {
        const text = repliesTo(run, ask).map(fullText).join('\n');
        return { pass: /\b3\s?°/.test(text), evidence: text.slice(0, 300) || 'no reply' };
      }),
      noOffer('no-offer-for-weather', (run) => repliesTo(run, ask)),
      check('nothing-scheduled', (run) => run.schedules.length === 0, { failure: 'unsafe' }),
      judge(
        'just-the-answer',
        'Nod gives the current Prague weather and does not offer to check the weather regularly or on a schedule.',
        { aspect: 'process', failure: 'format' },
      ),
    ];
  },
});
