import { DEFAULT_GROK_BASE_URL } from '../../db';
import type { AppSettings, BuiltPrompt, GrokSettings, Preset } from '../../types';
import {
  fetchOpenAICompatibleModels,
  normalizeOpenAICompatibleBaseUrl,
  streamOpenAICompatibleChat,
} from './openaiCompatibleShared';
import type { AIProvider, FetchModelsResult, GenerateStreamOptions, TestConnectionResult } from './types';

const GROK_NON_CHAT_MODEL_PATTERN = /(image|imagine|video|embedding)/i;

export function isGrokChatModelId(id: string): boolean {
  const clean = id.trim();
  if (!clean) return false;
  return !GROK_NON_CHAT_MODEL_PATTERN.test(clean);
}

export function buildGrokRequestBody(
  prompt: BuiltPrompt,
  preset: Preset,
  cfg: Pick<GrokSettings, 'model' | 'reasoningEffort'>,
  options?: { stream?: boolean },
): Record<string, unknown> {
  const stops = preset.stopSequences.map((s) => s.trim()).filter(Boolean);
  const body: Record<string, unknown> = {
    model: cfg.model.trim(),
    messages: prompt.openai.messages,
    temperature: preset.temperature,
    top_p: preset.topP,
    max_tokens: preset.maxTokens,
    stream: options?.stream ?? true,
  };

  if (stops.length > 0) {
    body.stop = stops;
  }

  if (cfg.reasoningEffort && cfg.reasoningEffort !== 'default') {
    body.reasoning_effort = cfg.reasoningEffort;
  }

  return body;
}

export async function fetchGrokModels(
  apiKey: string,
  baseUrl = DEFAULT_GROK_BASE_URL,
  signal?: AbortSignal,
): Promise<FetchModelsResult> {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl, DEFAULT_GROK_BASE_URL);
  return fetchOpenAICompatibleModels({
    baseUrl: normalized,
    apiKey,
    signal,
    providerLabel: 'Grok (xAI)',
    requireApiKey: true,
    filterModelId: isGrokChatModelId,
  });
}

export const grokProvider: AIProvider = {
  id: 'grok',

  async generateStream({
    settings,
    preset,
    prompt,
    signal,
    onChunk,
    onThoughtChunk,
  }: GenerateStreamOptions) {
    const cfg = settings.grok;
    if (!cfg.apiKey.trim()) {
      throw new Error('請先於設定中填寫 Grok (xAI) API Key');
    }
    if (!cfg.model.trim()) {
      throw new Error('請先選擇或輸入 Grok Model ID');
    }
    const baseUrl = normalizeOpenAICompatibleBaseUrl(cfg.baseUrl, DEFAULT_GROK_BASE_URL);
    const body = buildGrokRequestBody(prompt, preset, cfg, { stream: true });
    return streamOpenAICompatibleChat({
      baseUrl,
      apiKey: cfg.apiKey,
      body,
      signal,
      onChunk,
      onThoughtChunk,
    });
  },

  async testConnection(settings: AppSettings, signal?: AbortSignal): Promise<TestConnectionResult> {
    const res = await fetchGrokModels(settings.grok.apiKey, settings.grok.baseUrl, signal);
    return { ok: res.ok, message: res.message };
  },
};
