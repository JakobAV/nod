import { useState, type CSSProperties } from 'react';
import { Slider } from '@base-ui/react/slider';
import { nodeFamilies, nodeIcons } from '../components/n8n-node-icons';
import * as icons from '../ui/icons';
import { Tooltip } from '../ui/tooltip';
import { iconSizes, type IconComponent } from '../ui/core-icons';

const iconSet = Object.entries(icons)
  .filter((entry): entry is [string, IconComponent] => /^[A-Z]\w*Icon$/.test(entry[0]))
  .map(([label, Icon]) => ({ label: label.replace(/Icon$/, ''), Icon }));
const isNod = (Icon: IconComponent) => Icon({}).props.viewBox === '0 0 16 16';
const workflowIcons = new Set<IconComponent>([
  ...Object.values(nodeIcons),
  ...nodeFamilies.map(([, Icon]) => Icon),
  icons.TreeStructureIcon,
  icons.ScanIcon,
]);
const groups = [
  { title: 'Nod', icons: iconSet.filter(({ Icon }) => isNod(Icon)) },
  { title: 'n8n workflows', icons: iconSet.filter(({ Icon }) => workflowIcons.has(Icon)) },
];
const sizeNames = new Map<number, string>(
  Object.entries(iconSizes).map(([name, pixels]) => [pixels, name]),
);

export function IconsPage() {
  const [size, setSize] = useState<number>(iconSizes.lg);
  const name = sizeNames.get(size);
  return (
    <main id="icons" className="gallery-icons">
      <header className="gallery-icons-header">
        <h1>Icons</h1>
        <Slider.Root
          className="gallery-slider"
          min={12}
          max={64}
          step={2}
          value={size}
          thumbAlignment="edge"
          onValueChange={setSize}
        >
          <Slider.Control className="gallery-slider-control">
            <Slider.Track className="gallery-slider-track">
              <Slider.Indicator className="gallery-slider-fill" />
              <Slider.Thumb className="gallery-slider-thumb" aria-label="Icon size" />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <output className="gallery-icons-size">
          {size}px{name && <span> {name}</span>}
        </output>
      </header>
      <div className="gallery-icons-groups" style={{ '--icon-size': `${size}px` } as CSSProperties}>
        {groups.map((group) => (
          <section key={group.title}>
            <h2>{group.title}</h2>
            <ul className="gallery-icons-grid">
              {group.icons.map(({ label, Icon }) => (
                <Tooltip key={label} content={label} delay={0}>
                  <li tabIndex={0}>
                    <Icon aria-label={label} />
                  </li>
                </Tooltip>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
