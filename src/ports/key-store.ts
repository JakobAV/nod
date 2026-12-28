export interface CredentialKeyStore {
  configured: boolean;
  getKey(): Promise<Buffer>;
}
