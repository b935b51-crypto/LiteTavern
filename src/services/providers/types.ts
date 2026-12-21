import type { AppSettings, BuiltPrompt, ModelOption, Preset, ProviderType } from '../../types';

export interface GenerateStreamOptions {
  settings: AppSettings;
  preset: Preset;
  prompt: BuiltPrompt;
  signal?: AbortSignal;
  onChunk: (deltaText: string) => void;
  onThoughtChunk?: (deltaThought: string) => void;
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
}

export interface FetchModelsResult {
  ok: boolean;
  models: ModelOption[];
  message: string;
  fallbackUsed?: boolean;
}

export interface AIProvider {
  readonly id: ProviderType;
  generateStream(options: GenerateStreamOptions): Promise<string>;
  testConnection(settings: AppSettings, signal?: AbortSignal): Promise<TestConnectionResult>;
}
