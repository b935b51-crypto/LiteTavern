import { DEFAULT_OPENAI_BASE_URL } from '../../db';
import type { AppSettings, BuiltPrompt, OpenAISettings, Preset } from '../../types';
import {
  fetchOpenAICompatibleModels,
  normalizeOpenAICompatibleBaseUrl,
  streamOpenAICompatibleChat,
} from './openaiCompatibleShared';
import type { AIProvider, FetchModelsResult, GenerateStreamOptions, TestConnectionResult } from './types';

const OPENAI_NON_CHAT_MODEL_PATTERN =
  /(whisper|tts|dall-e|embedding|moderation|sora|realtime|transcribe|babbage|davinci|audio-preview|image-)/i;

/**
 * 2026 OpenAI 推理模型判定（o1 / o3 / o4 / gpt-5 / gpt-6 系列不接受 temperature 與 top_p）。
 */
export function isOpenAIReasoningModel(model: string): boolean {
  return /^(o1|o3|o4|gpt-5|gpt-6)/i.test(model.trim());
}

export function isOpenAIChatModelId(id: string): boolean {
  const clean = id.trim();
  if (!clean) return false;
  return !OPENAI_NON_CHAT_MODEL_PATTERN.test(clean);
}

export function buildOpenAIRequestBody(
  prompt: BuiltPrompt,
  preset: Preset,
  cfg: Pick<OpenAISettings, 'model' | 'reasoningEffort'>,
  options?: { stream?: boolean },
): Record<string, unknown> {
  const model = cfg.model.trim();
  const isReasoning = isOpenAIReasoningModel(model);
  const stops = preset.stopSequences.map((s) => s.trim()).filter(Boolean);

  // 統一送出 max_completion_tokens 以相容新舊模型（避免 o 系列與 GPT-5/6 回傳 400）
  const body: Record<string, unknown> = {
    model,
    messages: prompt.openai.messages,
    max_completion_tokens: preset.maxTokens,
    stream: options?.stream ?? true,
  };

  // 推理模型自動省略 temperature 與 top_p，避免 OpenAI API 報 400
  if (!isReasoning) {
    body.temperature = preset.temperature;
    body.top_p = preset.topP;
  }

  if (stops.length > 0) {
    body.stop = stops;
  }

  // reasoningEffort === 'default' 時完全省略 reasoning_effort
  if (cfg.reasoningEffort && cfg.reasoningEffort !== 'default') {
    body.reasoning_effort = cfg.reasoningEffort;
  }

  return body;
}

export async function fetchOpenAIModels(
  apiKey: string,
  baseUrl = DEFAULT_OPENAI_BASE_URL,
  signal?: AbortSignal,
): Promise<FetchModelsResult> {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl, DEFAULT_OPENAI_BASE_URL);
  return fetchOpenAICompatibleModels({
    baseUrl: normalized,
    apiKey,
    signal,
    providerLabel: 'OpenAI',
    requireApiKey: true,
    filterModelId: isOpenAIChatModelId,
  });
}

export const openaiProvider: AIProvider = {
  id: 'openai',

  async generateStream({
    settings,
    preset,
    prompt,
    signal,
    onChunk,
    onThoughtChunk,
  }: GenerateStreamOptions) {
    const cfg = settings.openai;
    if (!cfg.apiKey.trim()) {
      throw new Error('請先於設定中填寫 OpenAI API Key');
    }
    if (!cfg.model.trim()) {
      throw new Error('請先選擇或輸入 OpenAI Model ID');
    }
    const baseUrl = normalizeOpenAICompatibleBaseUrl(cfg.baseUrl, DEFAULT_OPENAI_BASE_URL);
    const body = buildOpenAIRequestBody(prompt, preset, cfg, { stream: true });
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
    const res = await fetchOpenAIModels(settings.openai.apiKey, settings.openai.baseUrl, signal);
    return { ok: res.ok, message: res.message };
  },
};
