import type { AppSettings, BuiltPrompt, LocalSettings, Preset } from '../../types';
import {
  extractOpenAICompatibleStreamDelta,
  fetchOpenAICompatibleModels,
  normalizeOpenAICompatibleBaseUrl,
  streamOpenAICompatibleChat,
  ThinkTagStreamSplitter,
} from './openaiCompatibleShared';
import type { AIProvider, FetchModelsResult, GenerateStreamOptions, TestConnectionResult } from './types';

export { ThinkTagStreamSplitter };

export function buildLocalRequestBody(
  prompt: BuiltPrompt,
  preset: Preset,
  cfg: Pick<LocalSettings, 'model' | 'reasoningEffort'>,
): Record<string, unknown> {
  const stops = preset.stopSequences.map((s) => s.trim()).filter(Boolean);
  const body: Record<string, unknown> = {
    model: cfg.model.trim(),
    messages: prompt.openai.messages,
    temperature: preset.temperature,
    top_p: preset.topP,
    max_tokens: preset.maxTokens,
    stream: true,
  };

  if (stops.length > 0) {
    body.stop = stops;
  }

  // 當 reasoningEffort 為 default 時，完全不送出 reasoning_effort 欄位
  if (cfg.reasoningEffort && cfg.reasoningEffort !== 'default') {
    body.reasoning_effort = cfg.reasoningEffort;
  }

  return body;
}

export async function fetchLocalModels(
  baseUrl: string,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<FetchModelsResult> {
  return fetchOpenAICompatibleModels({
    baseUrl,
    apiKey,
    signal,
    providerLabel: '本地 LLM',
    requireApiKey: false,
  });
}

export const extractLocalStreamDelta = extractOpenAICompatibleStreamDelta;

export const localProvider: AIProvider = {
  id: 'local',

  async generateStream({
    settings,
    preset,
    prompt,
    signal,
    onChunk,
    onThoughtChunk,
  }: GenerateStreamOptions) {
    const cfg = settings.local;
    const normalized = normalizeOpenAICompatibleBaseUrl(cfg.baseUrl);
    if (!normalized) {
      throw new Error('請先於設定中填寫本地 LLM Base URL');
    }
    if (!cfg.model.trim()) {
      throw new Error('請先選擇或輸入本地 LLM Model ID');
    }

    const body = buildLocalRequestBody(prompt, preset, cfg);
    return streamOpenAICompatibleChat({
      baseUrl: normalized,
      apiKey: cfg.apiKey,
      body,
      signal,
      onChunk,
      onThoughtChunk,
    });
  },

  async testConnection(settings: AppSettings, signal?: AbortSignal): Promise<TestConnectionResult> {
    const res = await fetchLocalModels(settings.local.baseUrl, settings.local.apiKey, signal);
    return { ok: res.ok, message: res.message };
  },
};
