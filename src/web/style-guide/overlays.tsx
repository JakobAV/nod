import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { GearIcon, PencilSimpleIcon } from '../ui/common-icons';
import {
  AlertDialog,
  AlertDialogTrigger,
  Dialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import { Notice } from '../ui/notice';
import { Tooltip } from '../ui/tooltip';
import { Cell, Grid, Section } from './parts';

export function DialogPage() {
  return (
    <Section>
      <Grid>
        <Cell label="Dialog with form">
          <Dialog>
            <DialogTrigger render={<Button variant="secondary" />}>Open dialog</DialogTrigger>
            <DialogContent>
              <DialogTitle>Rename task</DialogTitle>
              <DialogDescription>Give the task a name you’ll recognise later.</DialogDescription>
              <Field label="Name">
                <Input defaultValue="Weekly review" />
              </Field>
              <DialogActions>
                <Button variant="ghost">Cancel</Button>
                <Button>Save</Button>
              </DialogActions>
            </DialogContent>
          </Dialog>
        </Cell>
        <Cell label="Destructive confirmation">
          <AlertDialog>
            <AlertDialogTrigger render={<Button variant="destructive" />}>
              Delete plan
            </AlertDialogTrigger>
            <DialogContent>
              <DialogTitle>Delete this plan?</DialogTitle>
              <DialogDescription>It stops running and can’t be restored.</DialogDescription>
              <DialogActions>
                <Button variant="ghost">Cancel</Button>
                <Button variant="destructive">Delete</Button>
              </DialogActions>
            </DialogContent>
          </AlertDialog>
        </Cell>
        <Cell label="Dialog with error">
          <Dialog>
            <DialogTrigger render={<Button variant="secondary" />}>Open with error</DialogTrigger>
            <DialogContent>
              <DialogTitle>Connect Gmail</DialogTitle>
              <Notice kind="error">Google refused the sign-in: access_denied.</Notice>
              <DialogActions>
                <Button>Try again</Button>
              </DialogActions>
            </DialogContent>
          </Dialog>
        </Cell>
      </Grid>
    </Section>
  );
}

export function TooltipPage() {
  return (
    <Section>
      <p className="gallery-note">Hover or focus each trigger.</p>
      <Grid>
        {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
          <Cell key={side} label={`side ${side}`}>
            <Tooltip content="Tooltip text" side={side}>
              <Button variant="secondary">{side}</Button>
            </Tooltip>
          </Cell>
        ))}
        <Cell label="With detail">
          <Tooltip content="Settings" detail="Models, voice and privacy">
            <Button variant="ghost" square aria-label="Settings">
              <GearIcon />
            </Button>
          </Tooltip>
        </Cell>
        <Cell label="With shortcut">
          <Tooltip content="New chat" shortcut="⌘⇧O">
            <Button variant="ghost" square aria-label="New chat">
              <PencilSimpleIcon />
            </Button>
          </Tooltip>
        </Cell>
        <Cell label="No delay">
          <Tooltip content="Shows at once" delay={0}>
            <Button variant="secondary">Instant</Button>
          </Tooltip>
        </Cell>
      </Grid>
    </Section>
  );
}
