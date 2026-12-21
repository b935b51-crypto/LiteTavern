import type { AppSettings } from '../../types';
import {
  buildGoogleRequestBody,
  buildVertexEndpoint,
  streamGoogleGenerate,
  testGoogleConnection,
} from './googleShared';
import type { AIProvider, GenerateStreamOptions, TestConnectionResult } from './types';

export const vertexProvider: AIProvider = {
  id: 'vertex',

  async generateStream({
    settings,
    preset,
    prompt,
    signal,
    onChunk,
    onThoughtChunk,
  }: GenerateStreamOptions) {
    const cfg = settings.vertex;
    if (!cfg.model.trim()) {
      throw new Error('請先於設定中填寫 Vertex AI Model ID');
    }
    const url = buildVertexEndpoint({
      projectId: cfg.projectId,
      region: cfg.region,
      model: cfg.model,
      stream: true,
    });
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
    const cfg = settings.vertex;
    if (!cfg.model.trim()) {
      return { ok: false, message: '請先填寫 Model ID。' };
    }
    const url = buildVertexEndpoint({
      projectId: cfg.projectId,
      region: cfg.region,
      model: cfg.model,
      stream: false,
    });
    return testGoogleConnection({ url, apiKey: cfg.apiKey, signal });
  },
};
