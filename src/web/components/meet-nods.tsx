import { useRef } from 'react';
import type { ClayAvatarConfig } from '../../shared/clay-avatar';
import { analyticsForCurrentSession } from '../lib/analytics';
import { useClayAvailable } from '../lib/clay-avatar';
import { ClayAvatar } from './clay-avatar';
import { BrainIcon, CalendarDotsIcon, ChatCircleIcon } from '../ui/icons';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import './meet-nods.css';

const avatars: ClayAvatarConfig[] = [
  { character: 'nod', color: 'pink' },
  { character: 'owl', color: 'mint' },
  { character: 'fox', color: 'tangerine' },
  { character: 'duck', color: 'butter' },
  { character: 'cat', color: 'iris' },
  { character: 'frog', color: 'leaf' },
];

const features = [
  {
    icon: ChatCircleIcon,
    title: 'Its own chat and job',
    text: 'Give each Nod one job and talk to it in its own chat.',
  },
  {
    icon: CalendarDotsIcon,
    title: 'Works on its own',
    text: 'It runs its own tasks and schedules. You see them in its panel.',
  },
  {
    icon: BrainIcon,
    title: 'One shared memory',
    text: 'Every Nod knows what you’ve told the others, and keeps its own work notes and files.',
  },
];

function Parade() {
  const available = useClayAvailable();
  if (!available) return null;
  const row = (copy: number) =>
    avatars.map((config, index) => (
      <span key={`${copy}-${config.character}`} className="meet-nods-walker">
        <span style={{ animationDelay: `${index * 0.18}s` }}>
          <ClayAvatar config={config} animated={false} size={76} />
        </span>
        <i />
      </span>
    ));
  return (
    <div className="meet-nods-parade" aria-hidden="true">
      <div>
        {row(0)}
        {row(1)}
      </div>
    </div>
  );
}

export default function MeetNods({ onDone, onCreate }: { onDone(): void; onCreate(): void }) {
  const answered = useRef(false);
  const answer = (choice: 'create' | 'later' | 'close') => {
    if (answered.current) return;
    answered.current = true;
    analyticsForCurrentSession()('bots_intro_answered', { choice });
    onDone();
    if (choice === 'create') onCreate();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && answer('close')}>
      <DialogContent bare className="meet-nods">
        <Parade />
        <div className="meet-nods-body">
          <div className="meet-nods-head">
            <span className="meet-nods-new">New</span>
            <DialogTitle>Meet your Nods</DialogTitle>
            <DialogDescription>
              Now every job can have its own Nod, so more gets done without more on your plate.
            </DialogDescription>
          </div>
          <ul className="meet-nods-features">
            {features.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <span>
                  <Icon aria-hidden="true" />
                </span>
                <div>
                  <b>{title}</b>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="meet-nods-actions" data-size="lg">
            <Button variant="brand" onClick={() => answer('create')}>
              Create a new Nod
            </Button>
            <Button variant="ghost" onClick={() => answer('later')}>
              Maybe later
            </Button>
          </div>
          <p className="meet-nods-note">The avatars are an early look and will change.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
