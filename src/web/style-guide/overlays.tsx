import { useState } from 'react';
import { Button } from '../ui/button';
import {
  AlertDialog,
  AlertDialogTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import { Tooltip } from '../ui/tooltip';
import { Menu } from '@base-ui/react/menu';
import { ActionMenu, ActionMenuItem, ActionMenuRadioItem } from '../ui/action-menu';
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
                <Button variant="ghost" square>
                  <DotsThreeIcon />
                </Button>
              }
            >
              <ActionMenuItem>Rename</ActionMenuItem>
              <ActionMenuItem>Duplicate</ActionMenuItem>
              <ActionMenuItem disabled>Share (unavailable)</ActionMenuItem>
              <ActionMenuItem destructive>Delete</ActionMenuItem>
            </ActionMenu>
          </Cell>
          <Cell label="Checked items">
            <ActionMenu
              label="Sort"
              align="start"
              trigger={<Button variant="outline">Sort: {menuChoice}</Button>}
            >
              <Menu.RadioGroup value={menuChoice} onValueChange={setMenuChoice}>
                {['newest', 'oldest', 'name'].map((choice) => (
                  <ActionMenuRadioItem key={choice} value={choice}>
                    {choice}
                  </ActionMenuRadioItem>
                ))}
              </Menu.RadioGroup>
            </ActionMenu>
          </Cell>
          <Cell label="Disabled trigger">
            <ActionMenu
              label="Disabled menu"
              trigger={
                <Button variant="outline" disabled>
                  Menu
                </Button>
              }
            >
              <ActionMenuItem>Never shown</ActionMenuItem>
            </ActionMenu>
          </Cell>
        </Grid>
      </Section>

      <Section id="dialogs" source="dialog.tsx">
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

      <Section id="tooltips" source="tooltip.tsx">
        <p className="gallery-note">Hover or focus each trigger.</p>
        <Grid>
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <Cell key={side} label={`side ${side}`}>
              <Tooltip content="Tooltip text" side={side}>
                <Button variant="outline">{side}</Button>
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
              <Button variant="outline">Instant</Button>
            </Tooltip>
          </Cell>
        </Grid>
      </Section>
    </>
  );
}
