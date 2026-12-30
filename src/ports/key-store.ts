export interface CredentialKeyStore {
  configured: boolean;
  replaced?: boolean;
  getKey(): Promise<Buffer>;
}
