import { clsx as cn } from 'clsx';
import type { JSX, SVGProps } from 'react';
import { iconSizes, type IconSize } from './icon-scale';
import { arrowUpPath, closePath, eyeOffPath, eyePath } from './nod-icons';

export * from './icon-scale';

export type IconProps = Pick<
  SVGProps<SVGSVGElement>,
  'aria-hidden' | 'aria-label' | 'className' | 'x' | 'y'
> & {
  size?: IconSize;
};

export type IconComponent = (props: IconProps) => JSX.Element;

type Drawing = SVGProps<SVGSVGElement> & { d: string };

function svgIcon({ d, ...drawing }: Drawing): IconComponent {
  return function Icon({ size = 'md', className, ...props }) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden={props['aria-label'] ? undefined : true}
        {...props}
        className={cn('icon', className)}
        width={iconSizes[size]}
        height={iconSizes[size]}
        {...drawing}
      >
        <path d={d} />
      </svg>
    );
  };
}

export function nodIcon(path: string): IconComponent {
  return svgIcon({
    d: path,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.25,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  });
}

export function nodFillIcon(path: string): IconComponent {
  return svgIcon({ d: path, viewBox: '0 0 16 16', fill: 'currentColor' });
}

export function phosphorIcon(path: string): IconComponent {
  return svgIcon({ d: path, viewBox: '0 0 256 256', fill: 'currentColor' });
}

export const ArrowUpIcon = nodIcon(arrowUpPath);
export const EyeIcon = nodIcon(eyePath);
export const EyeSlashIcon = nodIcon(eyeOffPath);
export const XIcon = nodIcon(closePath);
