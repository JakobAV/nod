import { useRef, useState } from 'react';
import { scheduleRunLate, type ScheduleRunPresentation } from '../../shared/presentation';
import { appPages } from '../../shared/app-links';
import { describeModelFailure, modelFailureAlternative } from '../../shared/model-quota';
import { useAnalyticsView } from '../hooks/use-analytics-view';
import {
  analyticsForCurrentSession,
  captureAnalytics,
  type ScheduleNoticeKind,
} from '../lib/analytics';
import { api, errorMessage } from '../lib/api';
import { browserDateFormat, formatDateTime, formatTime, useDateFormat } from '../lib/date-format';
import { schedulesPath, uncertainScheduleMutation } from '../lib/schedule-reconciliation';
import { Check, CircleAlert, Play, Server } from '../ui/icons';
import { ModelFailureFix, modelFailureBlocksRetry, NoticeDetails } from './model-failure';
import { Button } from '../ui/ui';
import './schedule-run.css';

function runs(count: number) {
  return `${count >= 100 ? '100 or more' : count} ${count === 1 ? 'run' : 'runs'}`;
}

function lateness(run: ScheduleRunPresentation) {
  const minutes = Math.round((Date.parse(run.startedAt) - Date.parse(run.dueAt)) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

function skippedText(run: ScheduleRunPresentation) {
  const stopped = run.skipped.filter((skip) => skip.reason === 'stopped').length;
  const paused = run.skipped.filter((skip) => skip.reason === 'paused').length;
  const incomplete = run.skipped.filter((skip) => skip.reason === 'instruction').length;
  return [
    stopped ? `${runs(stopped)} skipped while Nod was off or this computer was asleep.` : '',
    paused ? `${runs(paused)} skipped while the model was paused after failed requests.` : '',
    incomplete ? `${runs(incomplete)} skipped because the saved instruction was incomplete.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function firstSentence(text: string) {
  const sentence = text.trim().split(/(?<=[.!?])\s/)[0] ?? '';
  return sentence.length > 200 ? '' : /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function noticeKind(run: ScheduleRunPresentation): ScheduleNoticeKind {
  if (run.outcome === 'ran') return scheduleRunLate(run) ? 'ran_late' : 'ran_after_skips';
  return run.link === 'models'
    ? 'failed_model'
    : run.link === 'usage'
      ? 'failed_usage'
      : run.code && run.code !== 'owner_instruction_unavailable'
        ? 'failed_offline'
        : 'failed_other';
}

function RunNow({ run, onStarted }: { run: ScheduleRunPresentation; onStarted: () => void }) {
  const [state, setState] = useState<'idle' | 'busy'>('idle');
  const [error, setError] = useState('');
  const pending = useRef<{ requestId: string; expectedRevision: number } | null>(null);
  async function start() {
    setState('busy');
    setError('');
    const input = (pending.current ??= {
      requestId: crypto.randomUUID(),
      expectedRevision: run.revision,
    });
    const capture = analyticsForCurrentSession();
    try {
      await api(`${schedulesPath}/${encodeURIComponent(run.scheduleId)}/run`, {
        method: 'POST',
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(45_000),
      });
      pending.current = null;
      capture('schedule_notice_action', { kind: noticeKind(run), action: 'run_now' });
      onStarted();
    } catch (cause) {
      const uncertain = uncertainScheduleMutation(cause);
      if (!uncertain) pending.current = null;
      setError(
        uncertain
          ? `Could not confirm that the run started. ${errorMessage(cause)} Select Run now again to check or start the same run.`
          : errorMessage(cause),
      );
      setState('idle');
    }
  }
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={state === 'busy'}
        onClick={() => void start()}
      >
        <Play size={14} aria-hidden="true" />
        {state === 'busy' ? 'Starting…' : 'Run now'}
      </Button>
      {error && (
        <p className="schedule-run-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function ScheduleRunTrack({ run }: { run: ScheduleRunPresentation }) {
  const format = useDateFormat();
  const zoned = browserDateFormat(format, run.timeZone);
  const [restarted, setRestarted] = useState(false);
  const kind = noticeKind(run);
  const root = useAnalyticsView<HTMLElement, 'schedule_notice_viewed'>(
    'schedule_notice_viewed',
    { kind },
    `${run.scheduleId}:${run.dueAt}`,
  );
  const followed = (action: 'models' | 'usage' | 'server') => () =>
    captureAnalytics('schedule_notice_action', { kind, action });
  const failed = run.outcome === 'failed';
  const late = scheduleRunLate(run);
  const day = (value: string | number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zoned.timeZone }).format(new Date(value));
  const time = (value: string) =>
    day(value) === day(Date.now())
      ? formatTime(value, zoned)
      : formatDateTime(value, zoned, { weekday: true });
  const skipped = skippedText(run);
  const settled = !failed || restarted;
  const modelFailure =
    failed && run.link === 'models' && run.reason ? describeModelFailure(run.reason) : undefined;
  const reason = !failed
    ? ''
    : modelFailure
      ? modelFailure.sentence
      : run.link === 'models'
        ? 'The model request failed.'
        : firstSentence(run.reason ?? '') || 'Something went wrong while it ran.';
  const alternative = modelFailure ? modelFailureAlternative(run.reason ?? '') : undefined;
  const stated = run.reason?.trim().replace(/(?<![.!?])$/, '.');
  const needsInstruction = run.code === 'owner_instruction_unavailable';
  const details = modelFailure
    ? modelFailure.details
    : [stated !== reason ? run.reason : '', needsInstruction ? '' : run.code]
        .filter(Boolean)
        .join(' · ');
  const blocked = run.link === 'usage' || needsInstruction || modelFailureBlocksRetry(modelFailure);
  const headline = failed
    ? run.acted
      ? `${run.title} ran at ${time(run.startedAt)} but didn't finish`
      : `${run.title} didn't run at ${time(run.dueAt)}`
    : late
      ? `${run.title} ran late`
      : `${run.title} ran after skipped runs`;
  return (
    <section
      ref={root}
      className="chat-notice"
      data-tone={settled ? 'done' : 'error'}
      aria-label={headline}
    >
      <header className="chat-notice-header">
        {settled ? (
          <Check size={16} className="chat-notice-icon" aria-hidden="true" />
        ) : (
          <CircleAlert size={16} className="chat-notice-icon" aria-hidden="true" />
        )}
        <span className="chat-notice-title">{headline}</span>
      </header>
      {failed ? (
        <p className="chat-notice-text">
          {reason}
          {needsInstruction && ' Review and save the complete instruction in Scheduled.'}
          {alternative ? ` ${alternative}` : ''}
          {run.acted &&
            ' It may already have done something outside Nod, so check that before you run it again.'}
          {late ? ` Tried at ${time(run.startedAt)}, when Nod was running again.` : ''}
        </p>
      ) : (
        late && (
          <p className="chat-notice-text">
            Due {time(run.dueAt)}, started {time(run.startedAt)}, {lateness(run)} late.
          </p>
        )
      )}
      {skipped && <p className="chat-notice-text chat-notice-quiet">{skipped}</p>}
      {settled ? (
        <p className="chat-notice-text chat-notice-quiet" role="status">
          {restarted ? 'It’s running now. ' : ''}You don’t need to do anything.
        </p>
      ) : (
        <div className="chat-notice-actions">
          {modelFailure && <ModelFailureFix failure={modelFailure} onFollow={followed('models')} />}
          {run.link === 'usage' && (
            <a
              className="button button-sm button-primary"
              href="/usage"
              onClick={followed('usage')}
            >
              Raise the limit
            </a>
          )}
          {!blocked && !run.acted && <RunNow run={run} onStarted={() => setRestarted(true)} />}
          {run.link === 'server' && (
            <a
              className="chat-notice-link"
              href="https://nod.n8n.io/docs/deploy/self-host/"
              target="_blank"
              rel="noreferrer"
              onClick={followed('server')}
            >
              <Server size={14} aria-hidden="true" />
              Keep schedules running while this computer sleeps
            </a>
          )}
          {run.link === 'models' && !blocked && (
            <a className="chat-notice-link" href="/settings/models" onClick={followed('models')}>
              {appPages['/settings/models']}
            </a>
          )}
        </div>
      )}
      {failed && !settled && details && <NoticeDetails>{details}</NoticeDetails>}
    </section>
  );
}
