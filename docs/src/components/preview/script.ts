export type PreviewChoices = { title: string; options: string[] };
export type PreviewArtifact =
  | { kind?: 'sheet'; name: string; meta: string; columns: string[]; rows: string[][] }
  | { kind: 'doc'; name: string; meta: string; title: string; lines: string[] };

export type PreviewStep =
  | { type: 'compose'; text: string }
  | { type: 'send'; text?: string }
  | { type: 'work'; step: string; chat?: string; sub?: string }
  | {
      type: 'reply';
      text: string;
      chat?: string;
      sub?: string;
      choices?: PreviewChoices;
      artifact?: PreviewArtifact;
    }
  | { type: 'choose'; index: number }
  | { type: 'sub'; chat: string; text: string }
  | { type: 'pause'; ms: number };

export type PreviewScript = {
  steps: PreviewStep[];
  loop?: boolean;
  restartAfter?: number;
};

export type PreviewChat = {
  name: string;
  tone?: string;
  paper: string;
  placeholder: string;
  workingPlaceholder: string;
  script: PreviewScript;
};
