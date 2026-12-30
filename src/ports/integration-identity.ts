export interface IntegrationIdentityCheckpoint {
  read(): Promise<string | undefined>;
  commit(publicKey: string): Promise<void>;
  clear(): Promise<void>;
}

const problems = {
  MISSING: 'Nod’s saved app identity is missing.',
  INVALID: 'Nod’s saved app identity is invalid.',
  CHANGED: 'Nod’s saved app identity changed.',
  UNREADABLE: 'Nod could not unlock its saved app identity.',
};

export class LostIdentityError extends Error {
  readonly code: string;
  constructor(problem: keyof typeof problems) {
    super(`${problems[problem]} Connect your apps again in Apps.`);
    this.code = `APP_IDENTITY_${problem}`;
  }
}
