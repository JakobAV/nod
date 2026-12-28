import type { ReactNode, Ref } from 'react';
import { Button } from '../ui/button';
import { ArrowLeftIcon, CaretRightIcon } from '../ui/icons';
import { navigate } from '../lib/navigation';
import './settings-subpage.css';

export function SubpageHeading({
  title,
  titleId,
  titleRef,
  parent,
  parentPath,
  children,
}: {
  title: string;
  titleId?: string;
  titleRef?: Ref<HTMLHeadingElement>;
  parent: string;
  parentPath: string;
  children?: ReactNode;
}) {
  return (
    <header className="settings-subpage-heading">
      <Button
        type="button"
        variant="ghost"
        square
        aria-label={`Back to ${parent}`}
        onClick={() => navigate(parentPath)}
      >
        <ArrowLeftIcon aria-hidden="true" />
      </Button>
      <h2 ref={titleRef} className="settings-page-title" id={titleId} tabIndex={-1}>
        {title}
      </h2>
      {children}
    </header>
  );
}

export function SubpageLink({
  label,
  description,
  value,
  path,
}: {
  label: string;
  description: string;
  value: string;
  path: string;
}) {
  return (
    <button
      type="button"
      className="setting-row settings-subpage-link"
      data-subpage={path}
      onClick={() => navigate(path)}
    >
      <span className="setting-row-text">
        <span className="setting-row-label">{label}</span>
        <span className="setting-row-description">{description}</span>
      </span>
      <span className="setting-row-control">
        {value}
        <CaretRightIcon aria-hidden="true" />
      </span>
    </button>
  );
}
