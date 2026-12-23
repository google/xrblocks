import type {ToolCall} from '../agent/Tool';

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

export interface GeminiResponse {
  toolCall?: ToolCall;
  text?: string | null;
  usage?: GeminiUsageMetadata;
}
