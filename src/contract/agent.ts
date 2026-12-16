export const modelId = "anthropic/claude-haiku-5.5";
export const modelName = "Claude Haiku 5.5";
export const hourlyTurns = 12;
export type AgentStep = "extract" | "question" | "purchase";
export type RunInfo = {
  model: string;
  tools: string[];
  inputTokens: number;
  outputTokens: number;
  turnsLeft: number;
};
export type AgentStatus = {
  available: boolean;
  model: string;
  remaining: number;
  limit: number;
  expiresAt: number;
};
export type LiveOrLocal =
  | { mode:"live"; run:RunInfo }
  | { mode:"local"; reason:string };
