import type { PipelineConfig } from '@shinobu/image-pipeline';
import {
  createDefaultLlmThinkingByModel,
  detectBuiltInProviderByBaseUrl,
  getDefaultModelPreset,
  isBuiltInProvider,
  isLlmProvider,
  llmBuiltInProviderDefinitions,
  llmProviderOptions,
  migrateBuiltInModelPreset,
  normalizeLlmThinkingByModel,
  resolveLlmThinkingLevel,
} from '@shinobu/text-translation';
import type { LlmThinkingByModel } from '@shinobu/text-translation';
import { isOpenCodeGoModelId } from './openCodeGo';

export type ImageEngine = 'local' | 'gemini_app';
export type GeminiAppAuthMode = 'browser_session' | 'cookies_permission';
export type GeminiAppModel = 'nano_banana_2' | 'nano_banana_pro';
export type GeminiImageModel = GeminiAppModel | 'nano_banana_2_1' | 'nano_banana_2_lite' | 'nano_banana_3';

export const extensionSettingsStorageKey = 'mangaTranslate.settings';
export const extensionControlStateStorageKey = 'mangaTranslate.extensionControlState';
export const extensionTranslationDefaultsStorageKey = 'mangaTranslate.translationDefaults';
export const extensionInterfacePreferencesStorageKey = 'mangaTranslate.interfacePreferences';
export const extensionProviderCredentialsStorageKey = 'mangaTranslate.providerCredentials';
export const extensionSettingsRevisionStorageKey = 'mangaTranslate.settingsRevision';

export type LlmProvider = PipelineConfig['llmProvider'];
export type LlmAuthMode = PipelineConfig['llmAuthMode'];
export type BuiltInLlmProvider = Exclude<LlmProvider, 'custom'>;
export { llmBuiltInProviderDefinitions, llmProviderOptions };
export type LlmProviderProfile = {
  apiKey: string;
  authMode: LlmAuthMode;
  modelPreset: string;
  modelCustom: string;
  useCustomModel: boolean;
  customBaseUrl: string;
};

function createDefaultProviderProfile(provider: LlmProvider): LlmProviderProfile {
  if (isBuiltInProvider(provider)) {
    return {
      apiKey: '',
      authMode: llmBuiltInProviderDefinitions[provider].defaultAuthMode,
      modelPreset: getDefaultModelPreset(provider),
      modelCustom: '',
      useCustomModel: false,
      customBaseUrl: '',
    };
  }
  return {
    apiKey: '',
    authMode: 'api_key',
    modelPreset: '',
    modelCustom: '',
    useCustomModel: true,
    customBaseUrl: '',
  };
}

function createDefaultLlmProfiles(): Record<LlmProvider, LlmProviderProfile> {
  return {
    deepseek: createDefaultProviderProfile('deepseek'),
    gemini: createDefaultProviderProfile('gemini'),
    glm: createDefaultProviderProfile('glm'),
    kimi: createDefaultProviderProfile('kimi'),
    alibaba: createDefaultProviderProfile('alibaba'),
    doubao: createDefaultProviderProfile('doubao'),
    minimax: createDefaultProviderProfile('minimax'),
    mimo: createDefaultProviderProfile('mimo'),
    openai: createDefaultProviderProfile('openai'),
    opencode_go: createDefaultProviderProfile('opencode_go'),
    bilibili: createDefaultProviderProfile('bilibili'),
    custom: createDefaultProviderProfile('custom'),
  };
}

export type OcrEngine = 'paddleocr_v6_medium';
export type ProcessMode = 'translate' | 'erase' | 'original';

export const geminiAppModelOptions: Array<{ value: GeminiAppModel; label: string }> = [
  { value: 'nano_banana_2', label: 'Nano Banana 2' },
  { value: 'nano_banana_pro', label: 'Nano Banana Pro' },
];

export const geminiApiModelOptions: Array<{ value: GeminiImageModel; label: string }> = [
  { value: 'nano_banana_3', label: 'Nano Banana 3' },
  { value: 'nano_banana_2_1', label: 'Nano Banana 2.1' },
  { value: 'nano_banana_2', label: 'Nano Banana 2' },
  { value: 'nano_banana_2_lite', label: 'Nano Banana 2 Lite' },
  { value: 'nano_banana_pro', label: 'Nano Banana Pro' },
];

export const defaultGeminiAppPromptTemplate = [
  '请使用 Nano Banana Pro 对这张漫画图片进行端到端翻译和嵌字。',
  '将所有原文翻译为{targetLang}，擦除原字，并在原位置嵌入自然的中文译文。',
  '保持原图画风、分镜、气泡、人物、背景、线稿和颜色不变。',
  '只输出完成后的译图，不要输出解释、前后对比或额外文字。',
].join('\n');

export const optimizedGeminiAppPromptTemplate = [
  '任务：使用生图工具，把这张漫画/插画页面中的所有原文翻译为{targetLang}，擦除原字，并把译文自然嵌回原位置。',
  '严格限制：只修改台词文字/音效文字以及它们所在的气泡、标牌、字幕区域。',
  '不要改变人物、表情、姿势、服装、道具、背景、分镜、线条、色彩、构图、画布尺寸和阅读顺序。',
  '不要新增、删除、替换任何非文字内容。看不清的文字请保留原状或留空，不要猜测剧情、台词、人名或音效。',
  '译文要自然、简洁、适合漫画气泡，必要时自动换行排版。',
  '输出要求：只输出完成后的译图，不要解释、不要对比图、不要额外文字。',
].join('\n');

const previousOptimizedGeminiAppPromptTemplate = [
  '任务：把这张漫画/插画页面中的所有原文翻译为{targetLang}，擦除原字，并把译文自然嵌回原位置。',
  '严格限制：只修改文字以及文字所在的气泡、标牌、字幕区域。',
  '不要改变人物、表情、姿势、服装、道具、背景、分镜、线条、色彩、构图、画布尺寸和阅读顺序。',
  '不要新增、删除、替换任何非文字内容。看不清的文字请保留原状或留空，不要猜测剧情、台词、人名或音效。',
  '译文要自然、简洁、适合漫画气泡，必要时自动换行排版。',
  '输出要求：只输出完成后的译图，不要解释、不要对比图、不要额外文字。',
].join('\n');

export type ExtensionSettings = {
  sourceLang: string;
  targetLang: string;
  imageEngine: ImageEngine;
  geminiAppExperimentalEnabled: boolean;
  geminiAppModel: GeminiImageModel;
  geminiAppPromptTemplate: string;
  geminiAppAuthMode: GeminiAppAuthMode;
  translator: PipelineConfig['translator'];
  llmProvider: LlmProvider;
  llmProfiles: Record<LlmProvider, LlmProviderProfile>;
  llmThinkingByModel: LlmThinkingByModel;
  showElapsedTime: boolean;
  showStageTimingDetails: boolean;
  stageTimingCardExpanded: boolean;
  showTypesetDebug: boolean;
  showEraseDebug: boolean;
  disableOcrPostFilter: boolean;
  debugOptionsExpanded: boolean;
  ocrEngine: OcrEngine;
  processMode: ProcessMode;
  enableDebugLog: boolean;
  autoTranslate: boolean;
  simpleButtons: boolean;
  enableImageEditing: boolean;
  enableLlmOcrFilter: boolean;
};

export const defaultExtensionSettings: ExtensionSettings = {
  sourceLang: 'ja',
  targetLang: 'zh-CHS',
  imageEngine: 'local',
  geminiAppExperimentalEnabled: false,
  geminiAppModel: 'nano_banana_pro',
  geminiAppPromptTemplate: optimizedGeminiAppPromptTemplate,
  geminiAppAuthMode: 'cookies_permission',
  translator: 'google_web',
  llmProvider: 'deepseek',
  llmProfiles: createDefaultLlmProfiles(),
  llmThinkingByModel: createDefaultLlmThinkingByModel(),
  showElapsedTime: false,
  showStageTimingDetails: false,
  stageTimingCardExpanded: true,
  showTypesetDebug: false,
  showEraseDebug: false,
  disableOcrPostFilter: false,
  debugOptionsExpanded: false,
  ocrEngine: 'paddleocr_v6_medium',
  processMode: 'translate',
  enableDebugLog: false,
  autoTranslate: false,
  simpleButtons: false,
  enableImageEditing: false,
  enableLlmOcrFilter: false,
};

export function targetLanguageLabel(targetLang: string): string {
  return targetLang === 'zh-CHT' ? '繁体中文' : '简体中文';
}

export function buildGeminiImagePrompt(
  settings: Pick<ExtensionSettings, 'geminiAppPromptTemplate' | 'targetLang'>,
): string {
  return settings.geminiAppPromptTemplate.replace(/\{targetLang\}/g, targetLanguageLabel(settings.targetLang));
}

function sanitizeBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value !== 'boolean') {
    return fallback;
  }
  return value;
}

function normalizeOcrEngine(_value: unknown): OcrEngine {
  return 'paddleocr_v6_medium';
}

function normalizeProcessMode(value: unknown): ProcessMode {
  if (value === 'erase') return 'erase';
  if (value === 'original') return 'original';
  return 'translate';
}

function normalizeImageEngine(): ImageEngine {
  return 'local';
}

function normalizeGeminiAppAuthMode(): GeminiAppAuthMode {
  return 'cookies_permission';
}

function normalizeGeminiImageModel(value: unknown): GeminiImageModel {
  if (value === 'nano_banana_3' || value === 'nano-banana-3' || value === 'gemini-nano-banana-3') {
    return 'nano_banana_3';
  }
  if (value === 'nano_banana_2_1' || value === 'nano-banana-2.1' || value === 'gemini-nano-banana-2.1') {
    return 'nano_banana_2_1';
  }
  if (value === 'nano_banana_2_lite' || value === 'nano-banana-2-lite' || value === 'gemini-3.1-flash-lite-image') {
    return 'nano_banana_2_lite';
  }
  if (
    value === 'nano_banana_2' ||
    value === 'nano-banana-2' ||
    value === 'gemini-3.1-flash-image'
  ) {
    return 'nano_banana_2';
  }
  if (value === 'nano_banana_pro' || value === 'nano-banana-pro' || value === 'gemini-3-pro-image') {
    return 'nano_banana_pro';
  }
  return defaultExtensionSettings.geminiAppModel;
}

export function resolveGeminiAppImageModel(model: GeminiImageModel): GeminiAppModel {
  return model === 'nano_banana_pro' ? 'nano_banana_pro' : 'nano_banana_2';
}

export function getGeminiAppModelLabel(model: GeminiImageModel): string {
  return geminiApiModelOptions.find((option) => option.value === model)?.label ?? 'Nano Banana Pro';
}

export function resolveGeminiApiImageModel(model: GeminiImageModel): string {
  if (model === 'nano_banana_3') return 'gemini-nano-banana-3';
  if (model === 'nano_banana_2_1') return 'gemini-nano-banana-2.1';
  if (model === 'nano_banana_2_lite') return 'gemini-3.1-flash-lite-image';
  return model === 'nano_banana_2' ? 'gemini-3.1-flash-image' : 'gemini-3-pro-image';
}

function normalizeTargetLang(value: unknown): string {
  if (typeof value !== 'string') {
    return defaultExtensionSettings.targetLang;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'zh-cht' || normalized === 'zh_tw' || normalized === 'zh-tw' || normalized === 'zh-hant') {
    return 'zh-CHT';
  }
  if (normalized === 'zh-chs' || normalized === 'zh_cn' || normalized === 'zh-cn' || normalized === 'zh' || normalized === 'zh-hans') {
    return 'zh-CHS';
  }
  return defaultExtensionSettings.targetLang;
}

function normalizeProfileString(value: unknown, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }
  return value.trim();
}

function normalizeGeminiAppPromptTemplate(value: unknown): string {
  const normalized = normalizeProfileString(value, optimizedGeminiAppPromptTemplate);
  if (!normalized) {
    return optimizedGeminiAppPromptTemplate;
  }
  if (normalized === defaultGeminiAppPromptTemplate) {
    return optimizedGeminiAppPromptTemplate;
  }
  if (normalized === previousOptimizedGeminiAppPromptTemplate) {
    return optimizedGeminiAppPromptTemplate;
  }
  return normalized;
}

function normalizeAuthMode(provider: LlmProvider, value: unknown): LlmAuthMode {
  if (provider === 'openai') {
    return value === 'api_key' ? 'api_key' : 'openai_oauth';
  }
  if (provider === 'gemini') {
    return value === 'api_key' ? 'api_key' : 'gemini_app';
  }
  return 'api_key';
}

function normalizeProviderProfile(
  provider: LlmProvider,
  value: unknown,
  legacy: {
    modelFromLegacy: string;
    modelPresetInput: string;
    modelCustomInput: string;
    modelToggleInput: boolean | null;
    llmCustomBaseUrl: string;
    llmApiKey: string;
    llmAuthMode: unknown;
  } | null
): LlmProviderProfile {
  const defaults = createDefaultProviderProfile(provider);
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  const apiKey = normalizeProfileString(raw?.apiKey, defaults.apiKey);
  let authMode = normalizeAuthMode(provider, raw?.authMode ?? legacy?.llmAuthMode ?? defaults.authMode);
  const modelPresetInput = migrateBuiltInModelPreset(provider, normalizeProfileString(raw?.modelPreset, ''));
  const modelCustomInput = normalizeProfileString(raw?.modelCustom, '');
  const useCustomModelInput = typeof raw?.useCustomModel === 'boolean' ? raw.useCustomModel : null;
  const customBaseUrlInput = normalizeProfileString(raw?.customBaseUrl, '');
  if (
    provider === 'gemini' &&
    authMode === 'api_key' &&
    !apiKey &&
    (modelPresetInput === 'nano-banana-2' ||
      modelPresetInput === 'nano-banana-pro' ||
      legacy?.modelPresetInput === 'nano-banana-2' ||
      legacy?.modelPresetInput === 'nano-banana-pro' ||
      legacy?.modelFromLegacy === 'nano-banana-2' ||
      legacy?.modelFromLegacy === 'nano-banana-pro')
  ) {
    authMode = 'gemini_app';
  }

  if (isBuiltInProvider(provider)) {
    const models = llmBuiltInProviderDefinitions[provider].models;
    const legacyModelPresetInput = migrateBuiltInModelPreset(provider, legacy?.modelPresetInput ?? '');
    const legacyModelFromLegacy = migrateBuiltInModelPreset(provider, legacy?.modelFromLegacy ?? '');
    const candidatePreset = [modelPresetInput, legacyModelPresetInput, legacyModelFromLegacy]
      .find((model) => provider === 'opencode_go'
        ? isOpenCodeGoModelId(model)
        : models.includes(model))
      ?? defaults.modelPreset;

    const useCustomModel =
      provider === 'gemini'
        ? false
        : useCustomModelInput === null ? (legacy?.modelToggleInput === true ? true : defaults.useCustomModel) : useCustomModelInput;
    let modelCustom = provider === 'gemini' ? '' : modelCustomInput || (legacy?.modelCustomInput ?? '');
    if (useCustomModel && !modelCustom && legacy?.modelFromLegacy) {
      modelCustom = legacy.modelFromLegacy;
    }
    const migratedCustomModel = provider === 'kimi' ? migrateBuiltInModelPreset(provider, modelCustom) : modelCustom;
    const customModelWasRetired = migratedCustomModel !== modelCustom;

    return {
      apiKey: apiKey || (legacy?.llmApiKey ?? defaults.apiKey),
      authMode,
      modelPreset: useCustomModel && customModelWasRetired ? migratedCustomModel : candidatePreset,
      modelCustom: customModelWasRetired ? '' : modelCustom,
      useCustomModel: useCustomModel && !customModelWasRetired,
      customBaseUrl: '',
    };
  }

  return {
    apiKey: apiKey || (legacy?.llmApiKey ?? defaults.apiKey),
    authMode,
    modelPreset: '',
    modelCustom: modelCustomInput || (legacy?.modelCustomInput ?? legacy?.modelFromLegacy ?? defaults.modelCustom),
    useCustomModel: true,
    customBaseUrl: customBaseUrlInput || (legacy?.llmCustomBaseUrl ?? defaults.customBaseUrl),
  };
}

export function normalizeSettings(value: unknown): ExtensionSettings {
  if (!value || typeof value !== 'object') {
    return { ...defaultExtensionSettings };
  }
  const raw = value as Record<string, unknown>;
  const legacyTranslator = raw.translator;
  const legacyGeminiAppEnabled = raw.imageEngine === 'gemini_app' && raw.geminiAppExperimentalEnabled === true;
  const translator = legacyGeminiAppEnabled || legacyTranslator === 'llm' ? 'llm' : 'google_web';
  const legacyBaseUrl = typeof raw.llmBaseUrl === 'string' ? raw.llmBaseUrl.trim() : '';
  const providerFromBaseUrl = detectBuiltInProviderByBaseUrl(legacyBaseUrl);
  const provider = raw.llmProvider === 'gemini_api'
    ? 'gemini'
    : isLlmProvider(raw.llmProvider)
      ? raw.llmProvider
      : legacyGeminiAppEnabled
        ? 'gemini'
        : providerFromBaseUrl
          ? providerFromBaseUrl
          : defaultExtensionSettings.llmProvider;

  const legacy = {
    modelFromLegacy: typeof raw.llmModel === 'string' ? raw.llmModel.trim() : '',
    modelCustomInput: typeof raw.llmModelCustom === 'string' ? raw.llmModelCustom.trim() : '',
    modelPresetInput: typeof raw.llmModelPreset === 'string' ? raw.llmModelPreset.trim() : '',
    modelToggleInput: typeof raw.llmUseCustomModel === 'boolean' ? raw.llmUseCustomModel : null,
    llmCustomBaseUrl: typeof raw.llmCustomBaseUrl === 'string' ? raw.llmCustomBaseUrl.trim() : '',
    llmApiKey: typeof raw.llmApiKey === 'string' ? raw.llmApiKey.trim() : defaultExtensionSettings.llmProfiles[provider].apiKey,
    llmAuthMode: raw.llmAuthMode,
  };
  const rawProfiles = raw.llmProfiles && typeof raw.llmProfiles === 'object' ? (raw.llmProfiles as Record<string, unknown>) : {};
  const rawGeminiProfile = rawProfiles.gemini ?? rawProfiles.gemini_api;

  const llmProfiles: Record<LlmProvider, LlmProviderProfile> = {
    deepseek: normalizeProviderProfile('deepseek', rawProfiles.deepseek, provider === 'deepseek' ? legacy : null),
    gemini: normalizeProviderProfile('gemini', rawGeminiProfile, provider === 'gemini' ? legacy : null),
    glm: normalizeProviderProfile('glm', rawProfiles.glm, provider === 'glm' ? legacy : null),
    kimi: normalizeProviderProfile('kimi', rawProfiles.kimi, provider === 'kimi' ? legacy : null),
    alibaba: normalizeProviderProfile('alibaba', rawProfiles.alibaba, provider === 'alibaba' ? legacy : null),
    doubao: normalizeProviderProfile('doubao', rawProfiles.doubao, provider === 'doubao' ? legacy : null),
    minimax: normalizeProviderProfile('minimax', rawProfiles.minimax, provider === 'minimax' ? legacy : null),
    mimo: normalizeProviderProfile('mimo', rawProfiles.mimo, provider === 'mimo' ? legacy : null),
    openai: normalizeProviderProfile('openai', rawProfiles.openai, provider === 'openai' ? legacy : null),
    opencode_go: normalizeProviderProfile('opencode_go', rawProfiles.opencode_go, provider === 'opencode_go' ? legacy : null),
    bilibili: createDefaultProviderProfile('bilibili'),
    custom: normalizeProviderProfile('custom', rawProfiles.custom, provider === 'custom' ? legacy : null),
  };
  const llmThinkingByModel = normalizeLlmThinkingByModel(raw.llmThinkingByModel);
  const rawMiMoProfile = rawProfiles.mimo && typeof rawProfiles.mimo === 'object'
    ? rawProfiles.mimo as Record<string, unknown>
    : null;
  const previousMiMoModel = normalizeProfileString(rawMiMoProfile?.modelPreset, '')
    || (provider === 'mimo' ? legacy.modelPresetInput || legacy.modelFromLegacy : '');
  if (!llmProfiles.mimo.useCustomModel && migrateBuiltInModelPreset('mimo', previousMiMoModel) !== previousMiMoModel) {
    const rawThinking = raw.llmThinkingByModel && typeof raw.llmThinkingByModel === 'object'
      ? raw.llmThinkingByModel as Record<string, unknown>
      : {};
    const previousLevel = rawThinking[`mimo/${previousMiMoModel}`] ?? rawThinking[`mimo/${previousMiMoModel.toLowerCase()}`];
    if (previousLevel === 'off' || previousLevel === 'on') {
      llmThinkingByModel[`mimo/${llmProfiles.mimo.modelPreset}`] = previousLevel;
    }
  }
  const geminiImageModel = normalizeGeminiImageModel(raw.geminiAppModel);
  const showElapsedTime = sanitizeBoolean(raw.showElapsedTime, defaultExtensionSettings.showElapsedTime);
  const showTypesetDebug = sanitizeBoolean(raw.showTypesetDebug, defaultExtensionSettings.showTypesetDebug);
  const usesNanoBanana = usesNanoBananaImagePipeline({ translator, llmProvider: provider });
  const geminiAppExperimentalEnabled = sanitizeBoolean(
    raw.geminiAppExperimentalEnabled,
    defaultExtensionSettings.geminiAppExperimentalEnabled,
  );
  return {
    sourceLang: defaultExtensionSettings.sourceLang,
    targetLang: normalizeTargetLang(raw.targetLang),
    imageEngine: normalizeImageEngine(),
    geminiAppExperimentalEnabled,
    geminiAppModel: llmProfiles.gemini.authMode === 'api_key'
      ? geminiImageModel
      : resolveGeminiAppImageModel(geminiImageModel),
    geminiAppPromptTemplate: normalizeGeminiAppPromptTemplate(raw.geminiAppPromptTemplate),
    geminiAppAuthMode: normalizeGeminiAppAuthMode(),
    translator,
    llmProvider: provider,
    llmProfiles,
    llmThinkingByModel,
    showElapsedTime,
    showStageTimingDetails:
      usesNanoBanana
        ? false
        : showElapsedTime
          ? sanitizeBoolean(raw.showStageTimingDetails, defaultExtensionSettings.showStageTimingDetails)
          : false,
    stageTimingCardExpanded: sanitizeBoolean(raw.stageTimingCardExpanded, defaultExtensionSettings.stageTimingCardExpanded),
    showTypesetDebug: usesNanoBanana ? false : showTypesetDebug,
    showEraseDebug: usesNanoBanana
      ? false
      : sanitizeBoolean(raw.showEraseDebug, defaultExtensionSettings.showEraseDebug),
    disableOcrPostFilter: usesNanoBanana
      ? false
      : sanitizeBoolean(raw.disableOcrPostFilter, defaultExtensionSettings.disableOcrPostFilter),
    debugOptionsExpanded: sanitizeBoolean(raw.debugOptionsExpanded, defaultExtensionSettings.debugOptionsExpanded),
    ocrEngine: normalizeOcrEngine(raw.ocrEngine),
    processMode: normalizeProcessMode(raw.processMode),
    enableDebugLog: sanitizeBoolean(raw.enableDebugLog, defaultExtensionSettings.enableDebugLog),
    autoTranslate: sanitizeBoolean(raw.autoTranslate, defaultExtensionSettings.autoTranslate),
    simpleButtons: sanitizeBoolean(raw.simpleButtons, defaultExtensionSettings.simpleButtons),
    enableImageEditing: sanitizeBoolean(raw.enableImageEditing, defaultExtensionSettings.enableImageEditing),
    enableLlmOcrFilter: sanitizeBoolean(raw.enableLlmOcrFilter, defaultExtensionSettings.enableLlmOcrFilter),
  };
}

export function resolveLlmBaseUrl(settings: ExtensionSettings): string {
  const profile = settings.llmProfiles[settings.llmProvider];
  if (settings.llmProvider === 'custom') {
    return profile.customBaseUrl.trim();
  }
  return llmBuiltInProviderDefinitions[settings.llmProvider].baseUrl;
}

export function resolveLlmModel(settings: ExtensionSettings): string {
  const profile = settings.llmProfiles[settings.llmProvider];
  if (settings.llmProvider === 'custom') {
    return profile.modelCustom.trim();
  }
  if (!profile.useCustomModel) {
    return profile.modelPreset.trim();
  }
  const customModel = profile.modelCustom.trim();
  return customModel;
}

export function requiresLlmApiKey(settings: ExtensionSettings): boolean {
  const profile = settings.llmProfiles[settings.llmProvider];
  return (
    settings.llmProvider !== 'bilibili' &&
    !(settings.llmProvider === 'gemini' && profile.authMode === 'gemini_app') &&
    !(settings.llmProvider === 'openai' && profile.authMode === 'openai_oauth')
  );
}

export function usesNanoBananaImagePipeline(settings: Pick<ExtensionSettings, 'translator' | 'llmProvider'>): boolean {
  return settings.translator === 'llm' && settings.llmProvider === 'gemini';
}

type GeminiImagePipelineSelection = Pick<
  ExtensionSettings,
  'translator' | 'llmProvider'
> & {
  llmProfiles: { gemini: Pick<LlmProviderProfile, 'authMode'> };
};

export function usesGeminiAppImagePipeline(settings: GeminiImagePipelineSelection): boolean {
  return usesNanoBananaImagePipeline(settings) && settings.llmProfiles.gemini.authMode === 'gemini_app';
}

export function usesGeminiApiImagePipeline(settings: GeminiImagePipelineSelection): boolean {
  return usesNanoBananaImagePipeline(settings) && settings.llmProfiles.gemini.authMode === 'api_key';
}

export function validateSettings(settings: ExtensionSettings): string | null {
  if (usesNanoBananaImagePipeline(settings)) {
    if (!settings.geminiAppPromptTemplate.trim()) {
      return 'Nano Banana 提示词不能为空';
    }
    if (usesGeminiApiImagePipeline(settings)) {
      const profile = settings.llmProfiles[settings.llmProvider];
      if (!profile.apiKey.trim()) {
        return 'Nano Banana API Key 不能为空';
      }
    }
    return null;
  }

  if (settings.translator !== 'llm') {
    return null;
  }

  const model = resolveLlmModel(settings);
  if (!model) {
    return settings.llmProvider === 'opencode_go' ? '请选择 OpenCode Go 模型' : 'LLM 模型不能为空';
  }

  const profile = settings.llmProfiles[settings.llmProvider];
  if (settings.llmProvider === 'custom' && !profile.customBaseUrl.trim()) {
    return '自定义提供商 Base URL 不能为空';
  }
  if (requiresLlmApiKey(settings) && !profile.apiKey.trim()) {
    return 'LLM 模式需要填写 API Key';
  }

  return null;
}

export function toPipelineConfig(settings: ExtensionSettings): PipelineConfig {
  const profile = settings.llmProfiles[settings.llmProvider];
  return {
    sourceLang: 'ja',
    targetLang: settings.targetLang,
    translator: settings.translator,
    llmProvider: settings.llmProvider,
    llmAuthMode: profile.authMode,
    llmBaseUrl: resolveLlmBaseUrl(settings),
    llmModel: resolveLlmModel(settings),
    llmUseCustomModel: settings.llmProvider === 'custom' || profile.useCustomModel,
    llmThinkingLevel: settings.llmProvider === 'custom' || profile.useCustomModel
      ? undefined
      : resolveLlmThinkingLevel(
          settings.llmThinkingByModel,
          settings.llmProvider,
          resolveLlmModel(settings),
        ),
    typesetDebug: settings.showTypesetDebug,
    eraseDebug: settings.showEraseDebug,
    collectDebugLog: settings.showTypesetDebug || settings.enableDebugLog,
    ocrEngine: settings.ocrEngine,
    ocrPostFilter: settings.disableOcrPostFilter ? 'off' : 'balanced',
    llmOcrFilter: settings.enableLlmOcrFilter && settings.translator === 'llm'
      && settings.llmProvider !== 'bilibili' && !usesNanoBananaImagePipeline(settings),
    processMode: settings.processMode,
  };
}
