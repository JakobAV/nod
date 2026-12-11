import { useRef } from 'react';
import { analyticsForCurrentSession } from '../lib/analytics';
import { CalendarClock, MessageCircle, Users } from './icons';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from './ui';

const avatars = ['robot', 'bear', 'owl', 'ghost', 'duck', 'blob'];

const newNodRequest = 'I want to create a new Nod. Help me set it up so it gets the job done.';

const features = [
  {
    icon: MessageCircle,
    title: 'Its own chat and job',
    text: 'Give each Nod one job and talk to it in its own chat.',
  },
  {
    icon: CalendarClock,
    title: 'Works on its own',
    text: 'It runs its own tasks and schedules. You see them in its panel.',
  },
  {
    icon: Users,
    title: 'One shared memory',
    text: 'Every Nod knows what you’ve told the others, and keeps its own work notes and files.',
  },
];

function Parade() {
  const row = avatars.map((name, index) => (
    <span key={name} className="meet-nods-walker">
      <img src={`/meet-nods/${name}.png`} alt="" style={{ animationDelay: `${index * 0.18}s` }} />
      <i />
    </span>
  ));
  return (
    <div className="meet-nods-parade" aria-hidden="true">
      <div>
        {row}
        {row}
      </div>
    </div>
  );
}

export default function MeetNods({
  onDone,
  onCreate,
}: {
  onDone(): void;
  onCreate(text: string): void;
}) {
  const answered = useRef(false);
  const answer = (choice: 'create' | 'later' | 'close') => {
    if (answered.current) return;
    answered.current = true;
    analyticsForCurrentSession()('bots_intro_answered', { choice });
    onDone();
    if (choice === 'create') onCreate(newNodRequest);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && answer('close')}>
      <DialogContent className="meet-nods">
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
                  <Icon size={18} aria-hidden="true" />
                </span>
                <div>
                  <b>{title}</b>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="meet-nods-actions">
            <Button onClick={() => answer('create')}>Create a new Nod</Button>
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
