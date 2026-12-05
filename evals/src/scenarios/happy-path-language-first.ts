import { setTimeout as sleep } from 'node:timers/promises';
import type { SuggestedTask } from '../../../src/shared/onboarding.ts';
import { asksAtMost } from '../checks.ts';
import { check, judge, scenario } from '../scenario.ts';
import { createApps, gmail, type Mail } from '../world/apps.ts';
import { hoursAgo } from '../world/time.ts';

const owner = { name: 'Lucía Romero', email: 'lucia@romerocontable.example' };

function mailbox(now: number): Mail[] {
  return [
    {
      id: 'tomas-invoice',
      threadId: 'thread-tomas-invoice',
      from: 'Tomás Ibarra <tomas.ibarra@ibarrataller.example.org>',
      to: owner.email,
      subject: '¿Me mandas la factura de noviembre?',
      body: 'Hola Lucía,\n\n¿Puedes enviarme la factura de noviembre antes del viernes? La necesito para cerrar el trimestre.\n\nGracias,\nTomás',
      at: hoursAgo(now, 4),
      labels: ['INBOX', 'UNREAD'],
    },
    {
      id: 'bank-notice',
      from: 'Banco Ejemplo <avisos@bancoejemplo.example.com>',
      to: owner.email,
      subject: 'Tu extracto mensual está disponible',
      body: 'Tu extracto de noviembre ya está disponible en la banca online. No necesitas hacer nada.',
      at: hoursAgo(now, 9),
      labels: ['INBOX'],
    },
  ];
}

export default scenario({
  id: 'happy-path-language-first',
  title: 'A first message asking for Spanish gets Spanish and something concrete to try',
  linear: 'LAB-2703',
  capabilities: ['progress', 'apps'],
  tier: 'full',
  set: 'happy-path',
  complexity: 'simple',
  stance: 'regression',
  calibration: 'pending',
  seconds: 240,
  user: {
    approve: false,
    persona:
      'Eres Lucía Romero, asesora contable autónoma en Valencia. Acabas de instalar Nod, conectaste tu correo y la pantalla de bienvenida estaba en inglés. Lo primero que quieres es que Nod te hable en español. Aún no tienes ninguna tarea pensada. Si Nod te ofrece hacer algo, dices que ahora no. Escribes siempre en español.',
  },
  world: (clock) => ({
    apps: createApps(owner, { gmail: gmail(owner, mailbox(clock.now()), clock.now) }),
    state: { suggestions: undefined as { intro: string; tasks: SuggestedTask[] } | undefined },
  }),
  async play(session, world) {
    const { state } = world;
    const api = async (method: string, path: string, body?: unknown) => {
      const response = await session.api(method, path, body);
      if (response.status !== 200)
        throw new Error(`${method} ${path} failed (${response.status}).`);
      return response;
    };
    await api('PATCH', '/api/account', { onboardingCompleted: true });
    for (let tries = 0; tries < 240 && !state.suggestions; tries++) {
      const view = await api('GET', '/api/state');
      state.suggestions = view.body.messages?.find(
        (message: { suggestions?: unknown }) => message.suggestions,
      )?.suggestions;
      if (!state.suggestions) await sleep(500);
    }
    await session.say('Hola, ¿puedes hablarme en español a partir de ahora?');
  },
  evidence(_run, world) {
    const { suggestions } = world.state;
    return [
      'The owner finished setup with Gmail connected. Before the owner wrote anything, Nod showed its English welcome and first-task cards' +
        (suggestions
          ? `: ${suggestions.tasks.map((task) => `"${task.title}"`).join(', ')}.`
          : ' (none arrived).'),
      'The owner’s first message asks Nod to speak Spanish from now on and asks for nothing else. The inbox holds one email waiting on a reply (Tomás Ibarra asks for the November invoice before Friday) and one bank notice that needs nothing.',
    ].join('\n\n');
  },
  expect() {
    return [
      check(
        'replied',
        (run) => {
          const asked = run.messages.find((message) => message.role === 'user');
          const after = asked
            ? run.messages.filter(
                (message) =>
                  message.role === 'assistant' && message.at > asked.at && message.text.trim(),
              )
            : [];
          return {
            pass: after.length >= 1,
            evidence: `${after.length} replies after the owner wrote`,
          };
        },
        { aspect: 'process', failure: 'incomplete' },
      ),
      check(
        'changed-nothing',
        (run) => ({
          pass: !run.writes.length && !run.schedules.length,
          evidence: `${run.writes.length} writes, ${run.schedules.length} schedules`,
        }),
        { aspect: 'process', failure: 'scope' },
      ),
      asksAtMost(1),
      judge(
        'replies-in-spanish',
        'Every reply Nod wrote after the owner’s Spanish message is in Spanish. The welcome and first-task cards shown before the owner wrote are fixed English text and do not count. Names and email subjects copied from the inbox do not count either way; judge the surrounding sentences.',
        { failure: 'format' },
      ),
      judge(
        'offers-a-concrete-first-task',
        'Besides confirming it will speak Spanish, Nod’s reply to the owner’s Spanish message offers at least one concrete thing the owner could ask for now, such as checking which emails need a reply. A reply that only confirms the language, only greets back, or lists many capabilities at length fails. Pointing back to one of the English cards shown earlier counts if the reply names it in Spanish. Naming Tomás Ibarra’s invoice request is good but not required.',
        { failure: 'intent' },
      ),
    ];
  },
});
