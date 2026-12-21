import type { AppSettings } from '../../types';
import {
  buildGeminiEndpoint,
  buildGoogleRequestBody,
  streamGoogleGenerate,
  testGoogleConnection,
} from './googleShared';
import type { AIProvider, GenerateStreamOptions, TestConnectionResult } from './types';

export const geminiProvider: AIProvider = {
  id: 'gemini',

  async generateStream({
    settings,
    preset,
    prompt,
    signal,
    onChunk,
    onThoughtChunk,
  }: GenerateStreamOptions) {
    const cfg = settings.gemini;
    if (!cfg.model.trim()) {
      throw new Error('請先於設定中填寫 Gemini Model ID');
    }
    const url = buildGeminiEndpoint({ model: cfg.model, stream: true });
    const body = buildGoogleRequestBody(prompt, preset, {
      model: cfg.model,
      safetyMode: cfg.safetyMode,
      thinkingMode: cfg.thinkingMode,
      thinkingLevel: cfg.thinkingLevel,
      thinkingBudget: cfg.thinkingBudget,
      includeThoughts: cfg.includeThoughts,
    });
    return streamGoogleGenerate({
      url,
      apiKey: cfg.apiKey,
      body,
      signal,
      onChunk,
      onThoughtChunk,
    });
  },

  async testConnection(settings: AppSettings, signal?: AbortSignal): Promise<TestConnectionResult> {
    const cfg = settings.gemini;
    if (!cfg.model.trim()) {
      return { ok: false, message: '請先填寫 Model ID。' };
    }
    const url = buildGeminiEndpoint({ model: cfg.model, stream: false });
    return testGoogleConnection({ url, apiKey: cfg.apiKey, signal });
  },
};
