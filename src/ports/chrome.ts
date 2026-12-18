export type ChromeBridgeRequest = { op: string } & Record<string, unknown>;

export interface ChromeBridge {
  request(request: ChromeBridgeRequest, signal?: AbortSignal): Promise<Record<string, unknown>>;
}
