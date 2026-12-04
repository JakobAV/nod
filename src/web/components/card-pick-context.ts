import { createContext } from 'react';

export interface CardPick {
  chosen: number[];
  written: string;
  multiple?: boolean;
  disabled: boolean;
  sent: boolean;
  choose(index: number): void;
  write(text: string): void;
  send(fallback?: string): void;
  skip(): void;
}

export const CardPickContext = createContext<CardPick | null>(null);
