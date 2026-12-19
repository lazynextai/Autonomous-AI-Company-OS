export interface LazynextOptions { apiKey?: string; baseUrl?: string; }

export declare class Lazynext {
  constructor(opts?: LazynextOptions);
  apiKey: string;
  baseUrl: string;
  status(): Promise<Record<string, unknown>>;
  health(): Promise<{ ok: boolean }>;
  /** @deprecated The hosted waiting list is closed. For independent installations only. */
  joinWaitlist(email: string): Promise<{ ok: boolean }>;
  listBriefings(limit?: number): Promise<unknown[]>;
  getBriefing(id: number): Promise<unknown>;
  listTasks(limit?: number): Promise<unknown[]>;
  createTask(description: string, opts?: { channel?: string; priority?: number; acceptanceCriteria?: string[] }): Promise<unknown>;
  searchKnowledge(query: string, topK?: number, vector?: number[]): Promise<unknown[]>;
  listAgents(): Promise<unknown[]>;
  mcpTools(): Promise<unknown[]>;
  mcpCall(name: string, args?: Record<string, unknown>): Promise<unknown>;
  mcpToolCall(name: string, args?: Record<string, unknown>): Promise<unknown>;
}
export default Lazynext;
