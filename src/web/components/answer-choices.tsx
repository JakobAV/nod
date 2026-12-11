import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import {
  choiceAnswerText,
  type AnswerChoices as AnswerChoicesValue,
  type QuestionAnswer,
} from '../../shared/answer-choices';
import type { Message } from '../../shared/contracts';
import { errorMessage } from '../lib/api';
import { analyticsForCurrentSession, observeAnalyticsView } from '../lib/analytics';
import { Check, PenLine } from './icons';

export interface AnswerChoicesProps {
  choices: AnswerChoicesValue;
  question: { id: string; text: string };
  title: ReactNode;
  disabled?: boolean;
  onAnswer(
    text: string,
    answer: QuestionAnswer,
    displayText?: string,
  ): Promise<boolean | 'unavailable'>;
  onDismiss?(): Promise<boolean>;
}

type GivenAnswer = NonNullable<Message['choiceAnswer']>;

export function ChoiceBadge({
  index,
  on = false,
  children,
}: {
  index?: number;
  on?: boolean;
  children?: ReactNode;
}) {
  return (
    <span className="choice-card-badge" data-on={on || undefined} aria-hidden="true">
      {children ?? (index === undefined ? null : String.fromCharCode(65 + index))}
    </span>
  );
}

export function ChoiceCopy({ label }: { label: string }) {
  return (
    <span className="choice-card-copy" title={label}>
      {label}
    </span>
  );
}

export function AnswerChoices({
  choices,
  question,
  title,
  disabled = false,
  onAnswer,
  onDismiss,
}: AnswerChoicesProps) {
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const mounted = useRef(true);
  const pending = useRef(false);
  const unavailable = useRef(disabled);
  unavailable.current = disabled;
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<GivenAnswer | 'unavailable' | null>(null);
  const [error, setError] = useState('');
  const { multiple, options } = choices;
  const locked = disabled || busy;
  const typed = text.trim();
  const picked = options.filter((option) => selected.includes(option.id) && (multiple || !typed));
  const count = picked.length + (typed ? 1 : 0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (submitted || !root.current) return;
    return observeAnalyticsView(root.current, question.id, 'answer_choices_viewed', {
      multiple,
      option_count: options.length,
    });
  }, [multiple, options.length, question.id, submitted]);

  async function answer(chosen: typeof options, written: string) {
    if (!mounted.current || unavailable.current || pending.current) return;
    if (!chosen.length && !written) return;
    const choiceIds = chosen.map((option) => option.id);
    const selection: QuestionAnswer = !chosen.length
      ? { custom: true }
      : written
        ? { choiceIds, custom: true }
        : { choiceIds };
    const value = [...(chosen.length ? [choiceAnswerText(chosen)] : []), written]
      .filter(Boolean)
      .join('\n');
    const capture = analyticsForCurrentSession();
    pending.current = true;
    setBusy(true);
    setError('');
    const focused = document.activeElement;
    const message = root.current?.closest<HTMLElement>('[data-message-id]');
    try {
      const outcome = await onAnswer(value, selection);
      if (outcome === true && chosen.length)
        capture('answer_choices_selected', {
          multiple,
          option_count: options.length,
          selected_count: chosen.length,
        });
      if (outcome === true || outcome === 'unavailable') {
        if (
          message?.isConnected &&
          (root.current?.contains(document.activeElement) ||
            (document.activeElement === document.body && focused && !focused.isConnected))
        )
          message.focus({ preventScroll: true });
        if (mounted.current)
          setSubmitted(
            outcome === 'unavailable'
              ? 'unavailable'
              : { choiceIds, ...(written ? { text: written } : {}) },
          );
        return;
      }
      if (mounted.current) setError('Your answer could not be sent. Try again.');
    } catch (cause) {
      if (mounted.current) setError(errorMessage(cause));
    }
    pending.current = false;
    if (mounted.current) setBusy(false);
  }

  function finish() {
    void answer(picked, typed);
  }

  async function dismiss() {
    if (locked || pending.current) return;
    const focused = document.activeElement;
    const message = root.current?.closest<HTMLElement>('[data-message-id]');
    const restoreFocus = () => {
      if (
        message?.isConnected &&
        (root.current?.contains(document.activeElement) ||
          (document.activeElement === document.body && focused && !focused.isConnected))
      )
        message.focus({ preventScroll: true });
    };
    if (!onDismiss) {
      restoreFocus();
      setSubmitted('unavailable');
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const ok = await onDismiss();
      if (ok) {
        restoreFocus();
        if (mounted.current) setSubmitted('unavailable');
        return;
      }
      if (mounted.current) setError('Could not dismiss this prompt. Try again.');
    } catch (cause) {
      if (mounted.current) setError(errorMessage(cause));
    }
    pending.current = false;
    if (mounted.current) setBusy(false);
  }

  if (submitted === 'unavailable' || !options.length) return <>{title}</>;
  if (submitted) return <ChoiceAnswer choices={choices} answer={submitted} title={title} />;

  return (
    <section
      ref={root}
      className="action-card answer-choices choice-card"
      data-analytics-private
      data-question-id={question.id}
      aria-labelledby={`${id}-question`}
      aria-busy={busy}
    >
      {(title || multiple) && (
        <div className="choice-card-heading">
          {title && (
            <div id={`${id}-question`} className="choice-card-title">
              {title}
            </div>
          )}
          {multiple && (
            <p className="choice-card-count" aria-live="polite">
              {count ? `${count} selected` : 'Pick one or more'}
            </p>
          )}
        </div>
      )}
      <div
        className="choice-card-list"
        role={multiple ? 'group' : undefined}
        aria-labelledby={multiple && title ? `${id}-question` : undefined}
      >
        {multiple ? (
          options.map((option) => {
            const on = picked.includes(option);
            return (
              <button
                key={option.id}
                type="button"
                className="answer-choice choice-card-row"
                data-chosen={on || undefined}
                aria-pressed={on}
                aria-disabled={locked}
                onClick={() => {
                  if (unavailable.current || pending.current) return;
                  setError('');
                  setSelected((current) =>
                    on ? current.filter((value) => value !== option.id) : [...current, option.id],
                  );
                }}
              >
                <ChoiceMark multiple on={on} />
                <ChoiceCopy label={choiceAnswerText([option])} />
              </button>
            );
          })
        ) : (
          <RadioGroup
            className="choice-card-options"
            aria-labelledby={title ? `${id}-question` : undefined}
            value={picked[0]?.id ?? null}
            readOnly={locked}
            onValueChange={(value: string | null) => {
              if (!value || unavailable.current || pending.current) return;
              setError('');
              setText('');
              setSelected([value]);
            }}
          >
            {options.map((option) => {
              const on = picked.includes(option);
              return (
                <Radio.Root
                  key={option.id}
                  value={option.id}
                  nativeButton
                  render={<button type="button" />}
                  className="answer-choice choice-card-row"
                  data-chosen={on || undefined}
                >
                  <ChoiceMark on={on} />
                  <ChoiceCopy label={choiceAnswerText([option])} />
                </Radio.Root>
              );
            })}
          </RadioGroup>
        )}
        <div className="choice-card-row choice-card-input">
          <span
            className="choice-card-pen"
            data-on={Boolean(typed) || undefined}
            aria-hidden="true"
          >
            <PenLine size={14} />
          </span>
          <input
            className="answer-choices-write"
            value={text}
            maxLength={4000}
            placeholder="Type your own answer"
            aria-label="Type your own answer"
            readOnly={locked}
            onChange={(event) => {
              setText(event.target.value);
              setError('');
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              finish();
            }}
          />
        </div>
      </div>
      <div className="choice-card-footer">
        {error && (
          <p className="choice-card-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="choice-card-skip"
          aria-disabled={locked || undefined}
          onClick={() => void dismiss()}
        >
          Dismiss
        </button>
        <button
          type="button"
          className="answer-choices-done choice-card-done"
          aria-disabled={locked || !count}
          onClick={finish}
        >
          Send
        </button>
      </div>
    </section>
  );
}

function ChoiceMark({ multiple, on }: { multiple?: boolean; on: boolean }) {
  return (
    <span
      className="card-radio"
      data-multiple={multiple || undefined}
      data-on={on || undefined}
      aria-hidden="true"
    >
      {on && <Check size={11} />}
    </span>
  );
}

export function ChoiceAnswer({
  choices,
  answer,
  title,
}: {
  choices: AnswerChoicesValue;
  answer: GivenAnswer;
  title: ReactNode;
}) {
  return (
    <section className="action-card action-card-settled choice-card" data-analytics-private>
      {title && (
        <div className="choice-card-heading">
          <div className="choice-card-title">{title}</div>
        </div>
      )}
      <div className="choice-card-list" role="group" aria-label="Your answer">
        {choices.options.map(
          (option) =>
            answer.choiceIds.includes(option.id) && (
              <div key={option.id} className="choice-card-row choice-card-chosen">
                <span
                  className="choice-card-radio"
                  data-multiple={choices.multiple || undefined}
                  data-on
                  aria-hidden="true"
                >
                  <Check size={11} />
                </span>
                <ChoiceCopy label={choiceAnswerText([option])} />
              </div>
            ),
        )}
        {answer.text && (
          <div className="choice-card-row choice-card-chosen">
            <span className="choice-card-pen" data-on aria-hidden="true">
              <PenLine size={14} />
            </span>
            <span className="choice-card-written">{answer.text}</span>
          </div>
        )}
      </div>
    </section>
  );
}
