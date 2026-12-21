export type ProviderType = 'gemini' | 'vertex' | 'openai' | 'claude' | 'grok' | 'local';

export type GoogleSafetyMode = 'default' | 'block_none' | 'off';

export type GoogleThinkingMode = 'default' | 'auto' | 'level' | 'budget';

export type GoogleThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export type OpenAIReasoningEffort =
  | 'default'
  | 'none'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export type GrokReasoningEffort = 'default' | 'none' | 'low' | 'medium' | 'high';

export type ClaudeThinkingMode = 'default' | 'adaptive' | 'budget';

export type LocalReasoningEffort = 'default' | 'none' | 'minimal' | 'low' | 'medium' | 'high';

export interface ModelOption {
  id: string;
  displayName?: string;
}

export interface GeminiSettings {
  apiKey: string;
  model: string;
  safetyMode: GoogleSafetyMode;
  thinkingMode: GoogleThinkingMode;
  thinkingLevel: GoogleThinkingLevel;
  thinkingBudget: number | null;
  includeThoughts: boolean;
  cachedModels: ModelOption[];
}

export interface VertexSettings {
  apiKey: string;
  projectId: string;
  region: string;
  model: string;
  safetyMode: GoogleSafetyMode;
  thinkingMode: GoogleThinkingMode;
  thinkingLevel: GoogleThinkingLevel;
  thinkingBudget: number | null;
  includeThoughts: boolean;
  cachedModels: ModelOption[];
  customModels: string[];
}

export interface OpenAISettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  reasoningEffort: OpenAIReasoningEffort;
  cachedModels: ModelOption[];
}

export interface ClaudeSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  thinkingMode: ClaudeThinkingMode;
  thinkingBudget: number;
  includeThoughts: boolean;
  cachedModels: ModelOption[];
}

export interface GrokSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  reasoningEffort: GrokReasoningEffort;
  cachedModels: ModelOption[];
}

export interface LocalSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoningEffort: LocalReasoningEffort;
  useSystemRoleForPhi: boolean;
  strictAlternatingRoles: boolean;
  cachedModels: ModelOption[];
}

export type ReadingThemeId = 'dark' | 'warm-ink' | 'midnight-oled';

export type ReadingFontFamily = 'sans' | 'serif';

export interface DisplaySettings {
  enableRoleplayHighlight: boolean;
  hideHighlightDelimiters: boolean;
  actionTextColor: string;
  emphasisTextColor: string;
  theme: ReadingThemeId;
  fontFamily: ReadingFontFamily;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  /** 桌機版心最大寬度（640–1440 px，0 代表滿寬不限制） */
  contentMaxWidth: number;
}

export interface MemorySettings {
  enabled: boolean;
  autoUpdateEnabled: boolean;
  updateIntervalTurns: number;
  modelMode: 'follow_main' | 'custom';
  customProvider: ProviderType;
  customModel: string;
  archiveTriggerWindow: number;
  maxTriggeredArchives: number;
  /** 是否在主對話送出前啟用 AI 語意智慧挑卡 */
  semanticArchiveSelectionEnabled: boolean;
  /** AI 語意挑卡逾時上限（毫秒，逾時自動無縫退回關鍵字比對） */
  semanticSelectionTimeoutMs: number;
  /** 留空代表使用系統預設 DEFAULT_MEMORY_UPDATER_SYSTEM_PROMPT */
  updaterSystemPrompt?: string;
  /** 留空代表使用系統預設 DEFAULT_MEMORY_RESOLVED_GUARDRAIL */
  resolvedGuardrailPrompt?: string;
  /** 留空代表使用系統預設 DEFAULT_MEMORY_ARCHIVE_GUARDRAIL */
  archiveGuardrailPrompt?: string;
}

export type ArchiveTriggerSource = 'pinned' | 'keyword' | 'semantic';

export interface AppSettings {
  id: 'app';
  activeProvider: ProviderType;
  activePresetId: string;
  activePersonaId: string;
  lorebookTriggerWindow: number;
  gemini: GeminiSettings;
  vertex: VertexSettings;
  openai: OpenAISettings;
  claude: ClaudeSettings;
  grok: GrokSettings;
  local: LocalSettings;
  memory: MemorySettings;
  display: DisplaySettings;
}

export interface LorebookEntry {
  id: string;
  title: string;
  content: string;
  mode: 'constant' | 'keyword';
  keywords: string[];
  enabled: boolean;
  scope: 'global' | 'character';
  characterIds: string[];
  order: number;
  createdAt: number;
  updatedAt: number;
}

export type GroupMemberRole = 'lead' | 'secondary' | 'support';

export type GroupReplyMode = 'single_auto' | 'dual_relay' | 'manual';

export type GroupPresetMode = 'lead_and_secondary' | 'dual_leads' | 'custom';

export interface GroupMemberConfig {
  characterId: string;
  castRole: GroupMemberRole;
  order: number;
  /** 暫離場：不參與自動回應與同台合演，隨時可取消靜音 */
  muted?: boolean;
}

export interface GroupChatConfig {
  members: GroupMemberConfig[];
  presetMode: GroupPresetMode;
  relationshipNote: string;
  replyMode: GroupReplyMode;
  /** 隨時可開關的「同台合演」模式（false = 獨立氣泡） */
  ensembleMode: boolean;
}

export interface CharacterDynamicProfile {
  name: string;
  relationshipToUser: string;
  personalityEvolution: string;
  currentEmotionalState: string;
  knownFactsAboutUser: string;
  /** 群組模式：記錄該角色對其他同組角色的關係與態度演變 */
  relationshipsWithOthers?: string;
  locked?: boolean;
}

export interface ActivePlotArc {
  id: string;
  title: string;
  status: string;
  locked?: boolean;
}

export interface ResolvedMilestone {
  id: string;
  summary: string;
  impact: string;
  locked?: boolean;
}

export interface EpisodicArchiveEntry {
  id: string;
  title: string;
  keywords: string[];
  summary: string;
  createdAtOrder: number;
  pinned?: boolean;
  locked?: boolean;
}

export interface DynamicMemoryState {
  currentScene: {
    time: string;
    location: string;
    situation: string;
  };
  characters: CharacterDynamicProfile[];
  activeArcs: ActivePlotArc[];
  resolvedMilestones: ResolvedMilestone[];
  archive: EpisodicArchiveEntry[];
}

export interface MemorySnapshot {
  id: string;
  chatId: string;
  anchorMessageId: string;
  anchorSwipeIndex: number;
  anchorOrder: number;
  source: 'auto' | 'manual';
  state: DynamicMemoryState;
  createdAt: number;
  updatedAt: number;
}

export interface Character {
  id: string;
  name: string;
  avatar?: string;
  description: string;
  personality: string;
  scenario: string;
  firstMes: string;
  alternateGreetings: string[];
  mesExample: string;
  creatorNotes: string;
  specVersion?: 'v2' | 'v3' | 'manual';
  createdAt: number;
  updatedAt: number;
}

export interface Chat {
  id: string;
  characterId: string;
  title: string;
  /** undefined 表示跟隨全域動態記憶設定，boolean 表示單一對話覆寫 */
  memoryEnabled?: boolean;
  /** Phase 4 群組劇場標記與陣容設定（單人對話留空，100% 向下相容） */
  isGroup?: boolean;
  groupConfig?: GroupChatConfig;
  createdAt: number;
  updatedAt: number;
}

export type MessageRole = 'user' | 'assistant';

export interface Message {
  id: string;
  chatId: string;
  role: MessageRole;
  swipes: string[];
  /** 與 swipes 索引對應的思考過程文字（不送回模型對話歷史） */
  swipeThoughts?: Array<string | undefined>;
  activeSwipeIndex: number;
  createdAt: number;
  order: number;
  /** Phase 1 留空，預留給 Phase 2 綁定記憶回溯快照 */
  memorySnapshotId?: string;
  /** 群組獨立氣泡發言者角色 ID */
  speakerCharacterId?: string;
  /** 是否為群組多角色同台合演氣泡 */
  isEnsembleReply?: boolean;
}

export interface Preset {
  id: string;
  name: string;
  mainPrompt: string;
  postHistoryInstructions: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  contextWindowMessages: number;
  stopSequences: string[];
  createdAt: number;
  updatedAt: number;
}

export interface UserPersona {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
}

export interface GoogleContentPart {
  text: string;
}

export interface GoogleContent {
  role: 'user' | 'model';
  parts: GoogleContentPart[];
}

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface BuiltPrompt {
  sections: {
    staticPrefix: string;
    dynamicContext: string;
    history: Array<{ order?: number; role: MessageRole; content: string }>;
    postHistoryInstructions: string;
  };
  google: {
    systemInstruction: string;
    contents: GoogleContent[];
  };
  openai: {
    messages: OpenAIMessage[];
  };
}
