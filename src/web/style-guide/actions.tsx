import { useState } from 'react';
import { Button, ButtonLink } from '../ui/button';
import {
  CopyIcon,
  DotsThreeIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  TrashIcon,
} from '../ui/common-icons';
import { Menu } from '@base-ui/react/menu';
import { ActionMenu, ActionMenuItem, ActionMenuRadioItem } from '../ui/action-menu';
import { Cell, Grid, Section, StateRow, controlSizes, stateClass } from './parts';

const buttonVariants = ['brand', 'primary', 'secondary', 'ghost', 'destructive'] as const;
const iconSizes = { sm: 'sm', md: 'nav', lg: 'md' } as const;

export function ButtonPage() {
  return (
    <>
      <Section title="Variants × sizes">
        <div className="gallery-matrix">
          <span />
          {controlSizes.map((size) => (
            <span key={size} className="gallery-row-label">
              {size}
            </span>
          ))}
          {buttonVariants.map((variant) => (
            <div key={variant} className="gallery-matrix-row">
              <span className="gallery-row-label">{variant}</span>
              {controlSizes.map((size) => (
                <div key={size} className="gallery-stage" data-size={size}>
                  <Button variant={variant}>Save</Button>
                  <Button variant={variant} square aria-label="Copy">
                    <CopyIcon size={iconSizes[size]} />
                  </Button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </Section>
      <Section title="States">
        {buttonVariants.map((variant) => (
          <StateRow
            key={variant}
            label={variant}
            render={(state) => (
              <Button
                variant={variant}
                className={stateClass[state]}
                disabled={state === 'disabled'}
              >
                Save changes
              </Button>
            )}
          />
        ))}
      </Section>
      <Section title="Content">
        <Grid>
          <Cell label="Leading icon">
            <Button>
              <PlusIcon /> New task
            </Button>
          </Cell>
          <Cell label="Busy">
            <Button disabled>Saving…</Button>
          </Cell>
          <Cell label="Rendered as link">
            <ButtonLink variant="secondary" href="#buttons">
              Open docs
            </ButtonLink>
          </Cell>
          <Cell label="With tooltip and shortcut">
            <Button variant="ghost" square title="Search" shortcut="⌘K" aria-label="Search">
              <MagnifyingGlassIcon size="nav" />
            </Button>
          </Cell>
          <Cell label="Disabled with tooltip">
            <Button disabled title="Connect an app first">
              Send
            </Button>
          </Cell>
          <Cell label="Destructive icon">
            <Button variant="destructive" square aria-label="Delete">
              <TrashIcon size="nav" />
            </Button>
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

export function TextLinkPage() {
  return (
    <Section>
      <Grid>
        <Cell label="In text">
          <p>
            Talk with other Nod users on <a href="#links">Discord</a>.
          </p>
        </Cell>
        <Cell label="In secondary text">
          <p style={{ color: 'var(--color-text-tertiary)' }}>
            Talk with other Nod users on <a href="#links">Discord</a>.
          </p>
        </Cell>
        <Cell label="Button as link">
          <button type="button" className="text-link">
            Show all
          </button>
        </Cell>
        <Cell label="Disabled button">
          <button type="button" className="text-link" disabled>
            Show all
          </button>
        </Cell>
      </Grid>
    </Section>
  );
}

export function ActionMenuPage() {
  const [menuChoice, setMenuChoice] = useState('newest');
  return (
    <Section>
      <Grid>
        <Cell label="Actions, disabled and destructive items">
          <ActionMenu
            label="Task actions"
            trigger={
              <Button variant="ghost" square>
                <DotsThreeIcon size="nav" />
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
            trigger={<Button variant="secondary">Sort: {menuChoice}</Button>}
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
              <Button variant="secondary" disabled>
                Menu
              </Button>
            }
          >
            <ActionMenuItem>Never shown</ActionMenuItem>
          </ActionMenu>
        </Cell>
      </Grid>
    </Section>
  );
}
