import { useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  AlertDialog,
  AlertDialogTrigger,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  Notice,
  PopoverPositioner,
  PopoverRoot,
} from '../ui/ui';
import { Tooltip } from '../ui/tooltip';
import { ActionMenu, ActionMenuItem } from '../ui/action-menu';
import { DotsThreeIcon, PencilSimpleIcon, GearIcon } from '../ui/common-icons';
import { Section, Grid, Cell } from './parts';

export function OverlaysPage() {
  const [menuChoice, setMenuChoice] = useState('newest');
  return (
    <>
      <Section id="menus" source="action-menu.tsx">
        <Grid>
          <Cell label="Actions, disabled and destructive items">
            <ActionMenu
              label="Task actions"
              trigger={
                <Button variant="ghost" size="icon">
                  <DotsThreeIcon />
                </Button>
              }
            >
              {(close) => (
                <>
                  <ActionMenuItem onClick={close}>Rename</ActionMenuItem>
                  <ActionMenuItem onClick={close}>Duplicate</ActionMenuItem>
                  <ActionMenuItem disabled>Share (unavailable)</ActionMenuItem>
                  <ActionMenuItem destructive onClick={close}>
                    Delete
                  </ActionMenuItem>
                </>
              )}
            </ActionMenu>
          </Cell>
          <Cell label="Checked items">
            <ActionMenu
              label="Sort"
              align="start"
              trigger={
                <Button variant="outline" size="sm">
                  Sort: {menuChoice}
                </Button>
              }
            >
              {(close) =>
                ['newest', 'oldest', 'name'].map((choice) => (
                  <ActionMenuItem
                    key={choice}
                    checked={menuChoice === choice}
                    onClick={() => {
                      setMenuChoice(choice);
                      close();
                    }}
                  >
                    {choice}
                  </ActionMenuItem>
                ))
              }
            </ActionMenu>
          </Cell>
          <Cell label="Disabled trigger">
            <ActionMenu
              label="Disabled menu"
              disabled
              trigger={
                <Button variant="outline" size="sm" disabled>
                  Menu
                </Button>
              }
            >
              <ActionMenuItem>Never shown</ActionMenuItem>
            </ActionMenu>
          </Cell>
        </Grid>
      </Section>

      <Section id="dialogs" source="ui.tsx · dialog.css">
        <Grid>
          <Cell label="Dialog with form">
            <Dialog>
              <DialogTrigger render={<Button variant="outline" />}>Open dialog</DialogTrigger>
              <DialogContent>
                <DialogTitle>Rename task</DialogTitle>
                <DialogDescription>Give the task a name you’ll recognise later.</DialogDescription>
                <Field label="Name">
                  <Input defaultValue="Weekly review" />
                </Field>
                <div className="dialog-actions">
                  <Button variant="ghost">Cancel</Button>
                  <Button>Save</Button>
                </div>
              </DialogContent>
            </Dialog>
          </Cell>
          <Cell label="Destructive confirmation">
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="destructive" />}>
                Delete plan
              </AlertDialogTrigger>
              <DialogContent className="delete-plan-dialog">
                <DialogTitle>Delete this plan?</DialogTitle>
                <DialogDescription>It stops running and can’t be restored.</DialogDescription>
                <div className="delete-plan-actions">
                  <Button variant="ghost">Cancel</Button>
                  <Button variant="destructive">Delete</Button>
                </div>
              </DialogContent>
            </AlertDialog>
          </Cell>
          <Cell label="Dialog with error">
            <Dialog>
              <DialogTrigger render={<Button variant="outline" />}>Open with error</DialogTrigger>
              <DialogContent>
                <DialogTitle>Connect Gmail</DialogTitle>
                <Notice kind="error">Google refused the sign-in: access_denied.</Notice>
                <div className="dialog-actions">
                  <Button>Try again</Button>
                </div>
              </DialogContent>
            </Dialog>
          </Cell>
        </Grid>
      </Section>

      <Section id="popovers" source="ui.tsx">
        <Grid>
          <Cell label="PopoverRoot + PopoverPositioner">
            <PopoverRoot>
              <Popover.Trigger render={<Button variant="outline" size="sm" />}>
                Open popover
              </Popover.Trigger>
              <Popover.Portal>
                <PopoverPositioner sideOffset={8}>
                  <Popover.Popup className="statement-pop">
                    <p>Popover content uses the statement popover surface.</p>
                  </Popover.Popup>
                </PopoverPositioner>
              </Popover.Portal>
            </PopoverRoot>
          </Cell>
        </Grid>
      </Section>

      <Section id="tooltips" source="tooltip.tsx">
        <p className="gallery-note">Hover or focus each trigger.</p>
        <Grid>
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <Cell key={side} label={`side ${side}`}>
              <Tooltip content="Tooltip text" side={side}>
                <Button variant="outline" size="sm">
                  {side}
                </Button>
              </Tooltip>
            </Cell>
          ))}
          <Cell label="With detail">
            <Tooltip content="Settings" detail="Models, voice and privacy">
              <Button variant="ghost" size="icon" aria-label="Settings">
                <GearIcon />
              </Button>
            </Tooltip>
          </Cell>
          <Cell label="With shortcut">
            <Tooltip content="New chat" shortcut="⌘⇧O">
              <Button variant="ghost" size="icon" aria-label="New chat">
                <PencilSimpleIcon />
              </Button>
            </Tooltip>
          </Cell>
          <Cell label="No delay">
            <Tooltip content="Shows at once" delay={0}>
              <Button variant="outline" size="sm">
                Instant
              </Button>
            </Tooltip>
          </Cell>
        </Grid>
      </Section>
    </>
  );
}
