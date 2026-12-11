import { useEffect, useRef } from 'react';
import type { ClayAvatarConfig } from '../../shared/clay-avatar';
import {
  createAvatar,
  useClayAvailable,
  type ClayAvatarInstance,
  type ClayAvatarState,
} from '../lib/clay-avatar';

export function ClayAvatar({
  config,
  state = 'idle',
  size = 40,
  animated = true,
  paused = false,
  ground = false,
  ghost = false,
  bleed = 1,
  pokeable = false,
  instant = false,
  className = '',
  title,
}: {
  config: ClayAvatarConfig;
  state?: ClayAvatarState;
  size?: number;
  animated?: boolean;
  paused?: boolean;
  ground?: boolean;
  ghost?: boolean;
  bleed?: number;
  pokeable?: boolean;
  instant?: boolean;
  className?: string;
  title?: string;
}) {
  const available = useClayAvailable();
  const hostRef = useRef<HTMLSpanElement>(null);
  const avatarRef = useRef<ClayAvatarInstance | null>(null);
  const initialConfig = useRef(config);
  const initialState = useRef(state);
  const initialPaused = useRef(paused);
  const prevKey = useRef(
    `${config.character}:${config.color}:${config.head}:${config.face}:${config.body}`,
  );
  initialConfig.current = config;
  initialState.current = state;
  initialPaused.current = paused;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !available) return;
    const current = initialConfig.current;
    prevKey.current = `${current.character}:${current.color}:${current.head}:${current.face}:${current.body}`;
    const instance = createAvatar(
      host,
      { ...current, state: initialState.current },
      { animated, paused: initialPaused.current, ground, ghost, bleed },
    );
    avatarRef.current = instance;
    return () => {
      instance.destroy();
      avatarRef.current = null;
    };
  }, [available, animated, ground, ghost, bleed]);

  useEffect(() => {
    const instance = avatarRef.current;
    if (!instance) return;
    const key = `${config.character}:${config.color}:${config.head}:${config.face}:${config.body}`;
    if (key !== prevKey.current) {
      prevKey.current = key;
      instance.set(config, { instant });
    }
  }, [config.character, config.color, config.head, config.face, config.body, instant]);

  useEffect(() => {
    const instance = avatarRef.current;
    if (!instance) return;
    instance.set({ state });
  }, [state]);

  useEffect(() => {
    const instance = avatarRef.current;
    if (!instance || !animated) return;
    if (paused) instance.pause();
    else instance.play();
  }, [paused, animated]);

  const settle = useRef(0);
  useEffect(() => () => window.clearTimeout(settle.current), []);
  const poke = () => {
    const instance = avatarRef.current;
    if (!instance) return;
    if (paused) {
      instance.play();
      window.clearTimeout(settle.current);
      settle.current = window.setTimeout(() => {
        if (initialPaused.current) instance.pause();
      }, 2500);
    }
    instance.poke();
  };

  return (
    <span
      ref={hostRef}
      className={`clay-avatar${pokeable ? ' clay-avatar-pokeable' : ''}${className ? ` ${className}` : ''}`}
      style={{
        width: size * bleed,
        height: size * bleed,
        margin: bleed === 1 ? undefined : (size * (1 - bleed)) / 2,
      }}
      title={title}
      onPointerDown={pokeable ? poke : undefined}
    />
  );
}
