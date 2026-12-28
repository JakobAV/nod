import { useEffect, type CSSProperties } from 'react';
import { dataSharingDetailsUrl } from '../../../components/data-sharing';
import { LockKeyIcon, CursorIcon, ShieldCheckIcon, PaperPlaneTiltIcon } from '../../../ui/icons';
import { Button } from '../../../ui/button';
import { appPages } from '../../../../shared/app-links';
import { desktopRuntimeAvailable } from '../../../lib/desktop';
import { legalLinks } from '../../../../shared/onboarding';
import type { StepProps } from '..';
import './welcome.css';

function differentiators(local: boolean) {
  return [
    {
      icon: CursorIcon,
      title: 'Gets tasks done',
      text: 'Nod uses your apps and its own browser to complete tasks.',
    },
    {
      icon: PaperPlaneTiltIcon,
      title: 'Works proactively',
      text: `Turn on proactive work in ${appPages['/settings']} > General and Nod prepares useful work when your apps change, within its own monthly limit.`,
    },
    {
      icon: LockKeyIcon,
      title: `Runs on your ${local ? 'computer' : 'server'}`,
      text: 'Nod works in a private workspace. Sign in with your AI provider or use your own key.',
    },
    {
      icon: ShieldCheckIcon,
      title: 'Keeps you in control',
      text: 'Nod asks you before taking potentially dangerous actions.',
    },
  ];
}

export function Welcome({
  onNext,
  actionLabel = 'Get started',
  local = desktopRuntimeAvailable() ||
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname),
  note = true,
}: Omit<StepProps, 'ownerId'> & { actionLabel?: string; local?: boolean; note?: boolean }) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const surface =
        event.target === document.body || event.target === document.querySelector('.ob-main');
      if (event.key !== 'Enter' || !surface || event.repeat) return;
      onNext();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [onNext]);

  return (
    <section className="ob-step ob-welcome">
      <div className="ob-welcome-content">
        <h1 className="ob-welcome-wordmark" aria-label="Nod">
          <img src="/nod-logo.png" alt="" width={48} height={48} className="ob-welcome-mark" />
          <span aria-hidden="true">Nod</span>
        </h1>
        <p className="ob-welcome-copy">An assistant that takes work off your plate.</p>
        <ul className="ob-welcome-points">
          {differentiators(local).map(({ icon: Icon, title, text }, index) => (
            <li
              key={title}
              className="ob-welcome-point"
              style={{ '--point-delay': `${200 + index * 90}ms` } as CSSProperties}
            >
              <span className="ob-welcome-point-icon" aria-hidden="true">
                <Icon />
              </span>
              <span>
                <strong>{title}</strong>
                <span>{text}</span>
              </span>
            </li>
          ))}
        </ul>
        <Button variant="brand" onClick={onNext}>
          {actionLabel}
        </Button>
      </div>
      {note && <WelcomeNote actionLabel={actionLabel} />}
    </section>
  );
}

export function WelcomeNote({ actionLabel = 'Get started' }: { actionLabel?: string }) {
  return (
    <p className="ob-welcome-note">
      By clicking {actionLabel}, you agree to the{' '}
      <a className="text-link" href={legalLinks.terms} target="_blank" rel="noreferrer">
        Nod Terms of Use
      </a>
      . Our{' '}
      <a className="text-link" href={legalLinks.privacy} target="_blank" rel="noreferrer">
        Privacy Policy
      </a>{' '}
      explains{' '}
      <a className="text-link" href={dataSharingDetailsUrl} target="_blank" rel="noreferrer">
        how Nod uses your data
      </a>
      .
    </p>
  );
}
