import { useState } from 'react';
import { Button } from '../ui/ui';
import { Switch } from '../ui/check-controls';
import { SettingRow } from '../ui/setting-row';
import { ActionCard } from '../components/action-card';
import { IntegrationCard } from '../components/integration-card';
import { ConnectRow } from '../components/connect-row';
import { ServiceLogo } from '../components/service-logo';
import Select from '../ui/select';
import { Section, Grid, Cell, selectOptions, type Repeat } from './parts';

export function CardsPage() {
  const [repeat, setRepeat] = useState<Repeat | ''>('weekly');
  const [switchOn, setSwitchOn] = useState(true);
  return (
    <>
      <Section id="action-card" source="action-card.tsx">
        <Grid columns={2}>
          <Cell label="Open, with title, logo and footer" wide>
            <ActionCard
              label="Send email"
              title="Send this email?"
              logo={<ServiceLogo slug="gmail" size="md" />}
              footer={
                <div className="action-card-actions">
                  <Button variant="ghost" size="sm">
                    Don’t send
                  </Button>
                  <Button size="sm">Send</Button>
                </div>
              }
            >
              <p>To: alex@example.com · Subject: Friday plans</p>
            </ActionCard>
          </Cell>
          <Cell label="Settled" wide>
            <ActionCard
              label="Sent email"
              title="Email sent"
              logo={<ServiceLogo slug="gmail" size="md" />}
              settled
            >
              <p>To: alex@example.com · Subject: Friday plans</p>
            </ActionCard>
          </Cell>
          <Cell label="Body only" wide>
            <ActionCard label="Note">
              <p>An action card without a header.</p>
            </ActionCard>
          </Cell>
        </Grid>
      </Section>

      <Section id="integration" source="integration-card.tsx">
        <Grid columns={2}>
          <Cell label="Not connected" wide>
            <IntegrationCard
              id="card-calendar"
              name="Google Calendar"
              logo={<ServiceLogo slug="googlecalendar" size="lg" />}
              description="See and plan events on your calendar."
              actions={
                <Button variant="outline" size="sm">
                  Connect
                </Button>
              }
            />
          </Cell>
          <Cell label="Connected with badge and detail" wide>
            <IntegrationCard
              id="card-gmail"
              name="Gmail"
              logo={<ServiceLogo slug="gmail" size="lg" />}
              description="Read, draft and send email."
              badge={
                <span className="work-pill" data-status="done">
                  Connected
                </span>
              }
              detail="owner@example.com"
              actions={
                <Button variant="ghost" size="sm">
                  Manage
                </Button>
              }
            />
          </Cell>
          <Cell label="Long name and description" wide>
            <IntegrationCard
              id="card-long"
              name="A very long integration name that needs truncating"
              logo={<ServiceLogo slug="unknown" size="lg" />}
              description="A description long enough to show the truncation and the tooltip that reveals the full text on hover."
            />
          </Cell>
        </Grid>
      </Section>

      <Section id="connect-row" source="connect-row.tsx">
        <div className="gallery-stack">
          <ConnectRow
            logo={<ServiceLogo slug="googledrive" size="lg" />}
            name="Google Drive"
            actions={
              <Button variant="secondary" size="sm">
                Connect
              </Button>
            }
          />
          <ConnectRow
            logo={<ServiceLogo slug="gmail" size="lg" />}
            name="Gmail"
            details={['owner@example.com', 'Connected 2 days ago']}
            actions={
              <Button variant="ghost" size="sm">
                Disconnect
              </Button>
            }
          />
          <ConnectRow
            logo={<ServiceLogo slug="discord" size="lg" />}
            name="Discord"
            error="Discord refused the token: 401 invalid_grant."
            actions={
              <Button variant="secondary" size="sm">
                Reconnect
              </Button>
            }
          />
          <ConnectRow
            logo={<ServiceLogo slug="googlecalendar" size="lg" />}
            name="Google Calendar"
            actions={
              <div className="connect-row-actions">
                <Button variant="ghost" size="sm">
                  Cancel
                </Button>
                <Button variant="secondary" size="sm" disabled>
                  Connecting…
                </Button>
              </div>
            }
          />
        </div>
      </Section>

      <Section id="setting-row" source="setting-row.tsx">
        <div className="gallery-stack">
          <SettingRow label="Label only" />
          <SettingRow compact label="Compact" description="Keeps a small control beside the text.">
            <Button variant="ghost" size="sm">
              View
            </Button>
          </SettingRow>
          <SettingRow label="Sounds" description="Play a sound when Nod finishes work.">
            <Switch aria-label="Sounds" checked={switchOn} onCheckedChange={setSwitchOn} />
          </SettingRow>
          <SettingRow label="Repeat" description="How often the plan runs.">
            <Select
              aria-label="Repeat setting"
              options={selectOptions}
              value={repeat}
              onValueChange={setRepeat}
            />
          </SettingRow>
          <SettingRow
            label="Quiet hours"
            description="Couldn’t save: 500 database unavailable."
            descriptionRole="alert"
          >
            <Button variant="outline" size="sm">
              Retry
            </Button>
          </SettingRow>
        </div>
      </Section>
    </>
  );
}
