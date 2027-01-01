import type { AppSettings, ProviderType } from '../../types';
import { claudeProvider } from './claudeProvider';
import { geminiProvider } from './geminiProvider';
import { grokProvider } from './grokProvider';
import { localProvider } from './localProvider';
import { openaiProvider } from './openaiProvider';
import type { AIProvider, FetchModelsResult, GenerateStreamOptions, TestConnectionResult } from './types';
import { vertexProvider } from './vertexProvider';

const PROVIDERS: Record<ProviderType, AIProvider> = {
  gemini: geminiProvider,
  vertex: vertexProvider,
  openai: openaiProvider,
  claude: claudeProvider,
  grok: grokProvider,
  local: localProvider,
};

export function getProvider(type: ProviderType): AIProvider {
  return PROVIDERS[type];
}

export async function generateStreamWithActiveProvider(
  options: GenerateStreamOptions,
): Promise<string> {
  const provider = getProvider(options.settings.activeProvider);
  return provider.generateStream(options);
}

export async function testProviderConnection(
  providerType: ProviderType,
  settings: AppSettings,
  signal?: AbortSignal,
): Promise<TestConnectionResult> {
  return getProvider(providerType).testConnection(settings, signal);
}

export {
  buildGeminiEndpoint,
  buildGoogleRequestBody,
  buildGoogleThinkingConfig,
  buildVertexEndpoint,
  buildVertexModelsListEndpoint,
  extractGoogleDelta,
  fetchGeminiModels,
  fetchVertexModels,
  formatGoogleBlockDiagnostic,
  getDefaultVertexModelOptions,
  isGemini25Model,
  isGemini3Or4Model,
  isGeminiThinkingLevelModel,
  isLegacyNonThinkingGoogleModel,
  isMinimalThinkingUnsupportedModel,
  parseGeminiModelsPage,
  streamGoogleGenerate,
} from './googleShared';
export {
  buildBearerHeaders,
  extractOpenAICompatibleStreamDelta,
  fetchOpenAICompatibleModels,
  normalizeOpenAICompatibleBaseUrl,
  requestOpenAICompatibleText,
  streamOpenAICompatibleChat,
  ThinkTagStreamSplitter,
} from './openaiCompatibleShared';
export {
  buildOpenAIRequestBody,
  fetchOpenAIModels,
  isOpenAIChatModelId,
  isOpenAIReasoningModel,
} from './openaiProvider';
export {
  buildGrokRequestBody,
  fetchGrokModels,
  isGrokChatModelId,
} from './grokProvider';
export {
  ANTHROPIC_VERSION,
  buildClaudeHeaders,
  buildClaudeMessagesFromPrompt,
  buildClaudeRequestBody,
  CLAUDE_REFUSAL_DIAGNOSTIC,
  extractClaudeStreamEvent,
  fetchClaudeModels,
  isClaudeSamplingRestrictedModel,
  normalizeClaudeBaseUrl,
  requestClaudeText,
} from './claudeProvider';
export {
  buildLocalRequestBody,
  extractLocalStreamDelta,
  fetchLocalModels,
} from './localProvider';
export type { FetchModelsResult, GenerateStreamOptions, TestConnectionResult };
