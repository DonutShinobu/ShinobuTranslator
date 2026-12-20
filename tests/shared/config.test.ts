import { describe, expect, it } from "vitest";
import {
  defaultGeminiAppPromptTemplate,
  geminiAppModelOptions,
  geminiApiModelOptions,
  getGeminiAppModelLabel,
  llmBuiltInProviderDefinitions,
  llmProviderOptions,
  normalizeSettings,
  optimizedGeminiAppPromptTemplate,
  requiresLlmApiKey,
  resolveGeminiApiImageModel,
  resolveLlmBaseUrl,
  toPipelineConfig,
  usesGeminiApiImagePipeline,
  usesGeminiAppImagePipeline,
  usesNanoBananaImagePipeline,
  validateSettings,
} from "../../apps/extension/src/shared/config";

describe("built-in LLM catalog", () => {
  it('pins Bilibili to anonymous text translation without migrating other profiles', () => {
    const settings = normalizeSettings({
      translator: 'llm', llmProvider: 'bilibili', enableLlmOcrFilter: true,
      llmProfiles: {
        bilibili: { authMode: 'api_key', apiKey: 'stale', useCustomModel: true, modelCustom: 'other' },
        custom: { customBaseUrl: 'https://index-translate.bilibili.com/v1', apiKey: 'untouched' },
      },
    });
    expect(settings.llmProfiles.bilibili).toMatchObject({
      apiKey: '', useCustomModel: false, modelCustom: '', authMode: 'anonymous',
    });
    expect(requiresLlmApiKey(settings)).toBe(false);
    expect(validateSettings(settings)).toBeNull();
    expect(toPipelineConfig(settings)).toMatchObject({
      llmProvider: 'bilibili', llmModel: 'Index-Translate-35B-A3B', llmAuthMode: 'anonymous',
      llmBaseUrl: 'https://index-translate.bilibili.com/v1', llmOcrFilter: false,
    });
    const custom = normalizeSettings({ ...settings, llmProvider: 'custom' });
    expect(custom.llmProvider).toBe('custom');
    expect(custom.llmProfiles.custom.apiKey).toBe('untouched');
    expect(toPipelineConfig(custom).llmOcrFilter).toBe(true);
    expect(normalizeSettings({ llmBaseUrl: resolveLlmBaseUrl(settings) }).llmProvider).not.toBe('bilibili');
  });

  it.each(['autoTranslate', 'simpleButtons'] as const)('defaults %s off and accepts only a boolean preference', (preference) => {
    expect(normalizeSettings({})[preference]).toBe(false);
    expect(normalizeSettings({ [preference]: 'true' })[preference]).toBe(false);
    const settings = normalizeSettings({ [preference]: true });
    expect(settings[preference]).toBe(true);
    expect(normalizeSettings(settings)).toEqual(settings);
    expect(toPipelineConfig(settings)).not.toHaveProperty(preference);
  });

  it('defaults LLM OCR filtering off and only runs it with the local LLM pipeline', () => {
    expect(normalizeSettings({}).enableLlmOcrFilter).toBe(false);
    expect(normalizeSettings({ enableLlmOcrFilter: 'true' }).enableLlmOcrFilter).toBe(false);
    const settings = normalizeSettings({ translator: 'llm', llmProvider: 'mimo', enableLlmOcrFilter: true });
    expect(toPipelineConfig(settings)).toMatchObject({ llmOcrFilter: true, llmProvider: 'mimo', llmModel: 'mimo-v2.6-pro' });
    expect(normalizeSettings(settings)).toEqual(settings);
    expect(toPipelineConfig({ ...settings, translator: 'google_web' }).llmOcrFilter).toBe(false);
    expect(toPipelineConfig(normalizeSettings({ ...settings, llmProvider: 'gemini' })).llmOcrFilter).toBe(false);
  });

  it('normalizes the popup editing preference without adding it to pipeline settings', () => {
    expect(normalizeSettings({}).enableImageEditing).toBe(false);
    expect(normalizeSettings({ enableImageEditing: 'true' }).enableImageEditing).toBe(false);
    const settings = normalizeSettings({ enableImageEditing: true });
    expect(settings.enableImageEditing).toBe(true);
    expect(toPipelineConfig(settings)).not.toHaveProperty('enableImageEditing');
  });
  it.each(['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'])("migrates %s and preserves its thinking setting", (model) => {
    const settings = normalizeSettings({
      translator: 'llm',
      llmProvider: 'deepseek',
      llmProfiles: { deepseek: { modelPreset: model } },
      llmThinkingByModel: { [`deepseek/${model}`]: 'high' },
    });
    expect(settings.llmProfiles.deepseek.modelPreset).toBe('deepseek-flash');
    expect(toPipelineConfig(settings).llmThinkingLevel).toBe('high');
  });

  it("matches the confirmed provider model matrix and new-profile defaults", () => {
    expect(llmBuiltInProviderDefinitions).toMatchObject({
      deepseek: {
        label: "DeepSeek",
        baseUrl: "https://api.deepseek.com",
        models: ["deepseek-flash", "deepseek-v4-pro"],
      },
      gemini: {
        label: "Nano Banana",
        baseUrl: "https://generativelanguage.googleapis.com/v1",
        models: ["gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3-pro-image", "gemini-nano-banana-3"],
      },
      glm: {
        label: "GLM (智谱)",
        baseUrl: "https://api.z.ai/api/paas/v4",
        models: [
          "glm-5.3",
          "glm-5.3-flash",
          "glm-5.3-flashx",
          "glm-5.4",
        ],
      },
      kimi: {
        label: "Kimi (月之暗面)",
        baseUrl: "https://api.moonshot.ai/v1",
        models: ["kimi-k3", "kimi-k3.1-pro"],
      },
      minimax: {
        label: "MiniMax",
        baseUrl: "https://api.minimax.io/v1",
        models: [
          "MiniMax-M3",
          "MiniMax-M3.1-Flash",
          "MiniMax-M4",
        ],
      },
      mimo: {
        label: "MiMo (小米)",
        baseUrl: "https://api.xiaomimimo.com/v1",
        models: ["mimo-v2.6-pro", "mimo-v2.6-flash"],
      },
      alibaba: {
        label: "Qwen（阿里云百炼）",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        models: ["qwen3.8-max", "qwen3.8-flash", "qwen4-max"],
      },
      doubao: {
        label: "Doubao（火山方舟）",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        models: [
          "doubao-seed-evolving",
          "doubao-seed-2-1-pro-260915",
          "doubao-seed-2-1-lite-260915",
          "doubao-seed-2-1-turbo-260628",
          "doubao-seed-2-2-turbo-261215",
        ],
      },
      openai: {
        label: "OpenAI",
        baseUrl: "https://api.openai.com/v1",
        models: [
          "gpt-6-astra",
          "gpt-6.1-sol",
          "gpt-6-sol",
          "gpt-6-luna",
          "gpt-6.2-astra",
          "gpt-6.2-sol",
          "gpt-6.1-terra",
          "gpt-6.3-astra",
        ],
      },
      opencode_go: {
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/inference/go/openai/v1",
        models: [],
      },
    });
    expect(llmProviderOptions.map((option) => option.value)).toEqual([
      'deepseek', 'gemini', 'glm', 'kimi', 'alibaba', 'doubao', 'minimax', 'mimo', 'openai', 'opencode_go', 'bilibili', 'custom',
    ]);
  });

  it('adds MiniMax M4 without changing the default or active model selections', () => {
    expect(normalizeSettings({}).llmProfiles.minimax.modelPreset).toBe('MiniMax-M3');
    for (const model of ['MiniMax-M3', 'MiniMax-M3.1-Flash', 'MiniMax-M4']) {
      const settings = normalizeSettings({
        translator: 'llm', llmProvider: 'minimax',
        llmProfiles: { minimax: { modelPreset: model } },
      });
      expect(toPipelineConfig(settings).llmModel).toBe(model);
      expect(normalizeSettings(settings)).toEqual(settings);
    }
  });

  it('offers only the current Kimi presets', () => {
    expect(normalizeSettings({}).llmProfiles.kimi.modelPreset).toBe('kimi-k3');
    expect(llmBuiltInProviderDefinitions.kimi.models).toEqual(['kimi-k3', 'kimi-k3.1-pro']);
  });

  it.each(['kimi-k2.6', 'kimi-k2.7-code'])('replaces the saved Kimi model %s with K3.1 Pro', (model) => {
    const legacy = { translator: 'llm', llmProvider: 'kimi', llmModel: model };
    const savedProfiles = [
      legacy,
      { ...legacy, llmUseCustomModel: true },
      { translator: 'llm', llmProvider: 'kimi', llmProfiles: { kimi: { modelPreset: model } } },
      { translator: 'llm', llmProvider: 'kimi', llmProfiles: { kimi: { modelCustom: model, useCustomModel: true } } },
    ];
    for (const input of savedProfiles) {
      const settings = normalizeSettings({
        ...input,
        llmThinkingByModel: { 'kimi/kimi-k3.1-pro': 'high' },
      });
      expect(toPipelineConfig(settings)).toMatchObject({
        llmModel: 'kimi-k3.1-pro', llmUseCustomModel: false, llmThinkingLevel: 'high',
      });
      expect(settings.llmProfiles.kimi.modelCustom).toBe('');
      expect(normalizeSettings(settings)).toEqual(settings);
    }
  });

  it.each(['MiniMax-M2.5', 'MiniMax-M2.7'])('migrates %s preset settings to MiniMax M3.1 Flash', (model) => {
    const legacy = { translator: 'llm', llmProvider: 'minimax', llmModel: model };
    for (const input of [legacy, { ...legacy, llmProfiles: { minimax: { modelPreset: model } } }]) {
      const settings = normalizeSettings(input);
      expect(toPipelineConfig(settings)).toMatchObject({ llmModel: 'MiniMax-M3.1-Flash', llmThinkingLevel: 'max' });
      expect(normalizeSettings(settings)).toEqual(settings);
    }

    const custom = normalizeSettings({ ...legacy, llmUseCustomModel: true });
    expect(toPipelineConfig(custom)).toMatchObject({ llmModel: model, llmUseCustomModel: true });
  });

  it.each([
    ['glm', 'glm-5.2', 'glm-5.3'],
    ['openai', 'gpt-5.4-mini', 'gpt-6-astra'],
    ['kimi', 'kimi-k2.7-code-highspeed', 'kimi-k3'],
    ['minimax', 'MiniMax-M2.7-highspeed', 'MiniMax-M3'],
    ['minimax', 'MiniMax-M2.5-highspeed', 'MiniMax-M3'],
  ] as const)('falls back from retired %s preset %s while preserving explicit custom models', (provider, retiredModel, fallbackModel) => {
    const input = {
      translator: 'llm', llmProvider: provider,
      llmProfiles: { [provider]: { modelPreset: retiredModel, modelCustom: retiredModel } },
    };
    const settings = normalizeSettings(input);
    expect(toPipelineConfig(settings)).toMatchObject({ llmProvider: provider, llmModel: fallbackModel, llmUseCustomModel: false });
    expect(normalizeSettings(settings)).toEqual(settings);

    const customSettings = normalizeSettings({
      ...input, llmProfiles: { [provider]: { ...input.llmProfiles[provider], useCustomModel: true } },
    });
    expect(toPipelineConfig(customSettings)).toMatchObject({ llmProvider: provider, llmModel: retiredModel, llmUseCustomModel: true });
    expect(normalizeSettings(customSettings)).toEqual(customSettings);
  });

  it.each([
    ['mimo-v2.5-pro', 'mimo-v2.6-pro'],
    ['MiMo-V2.5-Pro', 'mimo-v2.6-pro'],
    ['mimo-v2.5', 'mimo-v2.6-flash'],
    ['MiMo-V2.5', 'mimo-v2.6-flash'],
  ])('migrates %s to %s and preserves the selected model thinking setting', (previousModel, model) => {
    expect(normalizeSettings({}).llmProfiles.mimo.modelPreset).toBe('mimo-v2.6-pro');
    for (const level of ['off', 'on'] as const) {
      const settings = normalizeSettings({
        translator: 'llm', llmProvider: 'mimo',
        llmProfiles: { mimo: { modelPreset: previousModel } },
        llmThinkingByModel: {
          ...normalizeSettings({}).llmThinkingByModel,
          [`mimo/${model}`]: level === 'on' ? 'off' : 'on',
          [`mimo/${previousModel.toLowerCase()}`]: level,
        },
      });
      expect(settings.llmProfiles.mimo.modelPreset).toBe(model);
      expect(toPipelineConfig(settings)).toMatchObject({ llmModel: model, llmThinkingLevel: level });
      expect(settings.llmThinkingByModel).not.toHaveProperty(`mimo/${previousModel.toLowerCase()}`);
      expect(normalizeSettings(settings)).toEqual(settings);
    }
  });

  it('keeps existing MiMo 2.6 thinking choices when stale 2.5 settings remain', () => {
    const settings = normalizeSettings({
      translator: 'llm', llmProvider: 'mimo',
      llmProfiles: { mimo: { modelPreset: 'mimo-v2.6-pro' } },
      llmThinkingByModel: { 'mimo/mimo-v2.6-pro': 'on', 'mimo/mimo-v2.5-pro': 'off' },
    });
    expect(settings.llmProfiles.mimo.modelPreset).toBe('mimo-v2.6-pro');
    expect(toPipelineConfig(settings).llmThinkingLevel).toBe('on');
  });

  it("migrates retired and corrected built-in identifiers without changing the selected model tier", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "kimi",
      llmProfiles: {
        kimi: {
          modelPreset: "kimi-k2.5",
        },
        mimo: {
          modelPreset: "MiMo-V2.5",
        },
      },
    });
    const legacyMiMo = normalizeSettings({
      translator: "llm",
      llmBaseUrl: "https://api.mimo-v2.com/v1",
      llmModelPreset: "MiMo-V2.5-Pro",
      llmProfiles: { mimo: { modelPreset: '' } },
      llmThinkingByModel: { 'mimo/mimo-v2.5-pro': 'on', 'mimo/mimo-v2.6-pro': 'off' },
    });

    expect({
      kimiModel: settings.llmProfiles.kimi.modelPreset,
      mimoModel: settings.llmProfiles.mimo.modelPreset,
      detectedProvider: legacyMiMo.llmProvider,
      legacyMiMoModel: legacyMiMo.llmProfiles.mimo.modelPreset,
      officialMiMoBaseUrl: resolveLlmBaseUrl(legacyMiMo),
    }).toEqual({
      kimiModel: "kimi-k3.1-pro",
      mimoModel: "mimo-v2.6-flash",
      detectedProvider: "mimo",
      legacyMiMoModel: "mimo-v2.6-pro",
      officialMiMoBaseUrl: "https://api.xiaomimimo.com/v1",
    });
    expect(toPipelineConfig(legacyMiMo).llmThinkingLevel).toBe('on');
  });

  it("persists thinking levels independently by exact provider and model", () => {
    const flashSettings = normalizeSettings({
      translator: "llm",
      llmProvider: "deepseek",
      llmProfiles: {
        deepseek: {
          apiKey: "sk-test",
          modelPreset: "deepseek-flash",
        },
      },
      llmThinkingByModel: {
        "deepseek/deepseek-flash": "high",
        "deepseek/deepseek-v4-pro": "max",
      },
    });
    const proSettings = normalizeSettings({
      ...flashSettings,
      llmProfiles: {
        ...flashSettings.llmProfiles,
        deepseek: {
          ...flashSettings.llmProfiles.deepseek,
          modelPreset: "deepseek-v4-pro",
        },
      },
    });

    expect(toPipelineConfig(flashSettings).llmThinkingLevel).toBe("high");
    expect(toPipelineConfig(proSettings).llmThinkingLevel).toBe("max");
    expect(proSettings.llmThinkingByModel).toMatchObject({
      "deepseek/deepseek-flash": "high",
      "deepseek/deepseek-v4-pro": "max",
    });
  });
});

describe.each([
  {
    provider: 'alibaba', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen3.8-max', 'qwen3.8-flash', 'qwen4-max'],
  },
  {
    provider: 'doubao', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [
      'doubao-seed-evolving', 'doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915',
      'doubao-seed-2-1-turbo-260628', 'doubao-seed-2-2-turbo-261215',
    ],
  },
] as const)('$provider provider settings', ({ provider, baseUrl, models }) => {
  it("defaults to its first preset with API key auth and the fixed official endpoint", () => {
    const settings = normalizeSettings({ translator: "llm", llmProvider: provider });

    expect(settings.llmProfiles[provider]).toEqual({
      apiKey: "",
      authMode: "api_key",
      modelPreset: models[0],
      modelCustom: "",
      useCustomModel: false,
      customBaseUrl: "",
    });
    expect(validateSettings(settings)).toBe("LLM 模式需要填写 API Key");
    expect(resolveLlmBaseUrl(settings)).toBe(baseUrl);
  });

  it.each(models)("persists the %s selection without changing custom provider settings", (model) => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: provider,
      llmProfiles: {
        [provider]: { apiKey: "sk-test", modelPreset: model, customBaseUrl: "https://ignored.example/v1" },
        custom: { apiKey: "sk-custom", modelCustom: "existing-model", customBaseUrl: "https://custom.example/v1" },
      },
    });

    expect(validateSettings(settings)).toBeNull();
    expect(toPipelineConfig(settings)).toMatchObject({
      llmProvider: provider,
      llmAuthMode: "api_key",
      llmBaseUrl: baseUrl,
      llmModel: model,
      llmUseCustomModel: false,
    });
    expect(settings.llmProfiles[provider].customBaseUrl).toBe("");
    expect(settings.llmProfiles.custom).toMatchObject({
      apiKey: "sk-custom",
      modelCustom: "existing-model",
      customBaseUrl: "https://custom.example/v1",
    });
    expect(normalizeSettings(settings)).toEqual(settings);
  });
});

describe("OpenCode Go provider settings", () => {
  it("uses the official endpoint without selecting a model automatically", () => {
    const settings = normalizeSettings({ translator: "llm", llmProvider: "opencode_go" });
    expect(settings.llmProfiles.opencode_go).toMatchObject({ authMode: "api_key", modelPreset: "" });
    expect(resolveLlmBaseUrl(settings)).toBe("https://opencode.ai/inference/go/openai/v1");
    expect(validateSettings(settings)).toBe("请选择 OpenCode Go 模型");
  });

  it("preserves a dynamically selected model ID without a live catalog", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "opencode_go",
      llmProfiles: {
        opencode_go: {
          apiKey: "oc_sk_test",
          modelPreset: "future-go-model",
          customBaseUrl: "https://ignored.example/v1",
        },
      },
    });
    expect(normalizeSettings(settings)).toEqual(settings);
    expect(validateSettings(settings)).toBeNull();
    expect(toPipelineConfig(settings)).toMatchObject({
      llmProvider: "opencode_go",
      llmAuthMode: "api_key",
      llmModel: "future-go-model",
      llmBaseUrl: "https://opencode.ai/inference/go/openai/v1",
      llmUseCustomModel: false,
    });
  });
});

describe("OpenAI provider settings", () => {
  it("normalizes the OpenAI provider with OAuth as the default auth mode", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "openai",
    });

    expect(settings.llmProvider).toBe("openai");
    expect(settings.llmProfiles.openai.authMode).toBe("openai_oauth");
    expect(resolveLlmBaseUrl(settings)).toBe("https://api.openai.com/v1");
  });

  it("does not require an API key when OpenAI OAuth is selected", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "openai",
      llmProfiles: {
        openai: {
          apiKey: "",
          authMode: "openai_oauth",
          modelPreset: "gpt-6-astra",
          modelCustom: "",
          useCustomModel: false,
          customBaseUrl: "",
        },
      },
    });

    expect(validateSettings(settings)).toBeNull();
    expect(toPipelineConfig(settings)).toMatchObject({
      llmProvider: "openai",
      llmAuthMode: "openai_oauth",
      llmBaseUrl: "https://api.openai.com/v1",
      llmModel: "gpt-6-astra",
      llmUseCustomModel: false,
    });
    expect(toPipelineConfig(settings)).not.toHaveProperty('llmApiKey');
  });

  it("marks custom models in pipeline config", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "deepseek",
      llmProfiles: {
        deepseek: {
          authMode: "api_key",
          apiKey: "sk-test",
          modelCustom: "deepseek-custom",
          useCustomModel: true,
        },
      },
    });

    expect(toPipelineConfig(settings)).toMatchObject({
      llmProvider: "deepseek",
      llmModel: "deepseek-custom",
      llmUseCustomModel: true,
    });
  });

  it("drops legacy temperature values from normalized settings and pipeline config", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "openai",
      llmProfiles: {
        openai: {
          authMode: "api_key",
          apiKey: "sk-test",
          temperature: 0.4,
        },
      },
    });

    expect(settings.llmProfiles.openai).not.toHaveProperty("temperature");
    expect(toPipelineConfig(settings)).not.toHaveProperty("llmTemperature");
  });

  it("keeps the popup debug section expanded preference out of pipeline config", () => {
    const settings = normalizeSettings({
      debugOptionsExpanded: true,
    });

    expect(settings.debugOptionsExpanded).toBe(true);
    expect(toPipelineConfig(settings)).not.toHaveProperty("debugOptionsExpanded");
  });

  it("maps the debug post-filter switch to the pipeline mode", () => {
    const enabled = normalizeSettings({});
    const disabled = normalizeSettings({ disableOcrPostFilter: true });

    expect(enabled.disableOcrPostFilter).toBe(false);
    expect(toPipelineConfig(enabled).ocrPostFilter).toBe("balanced");
    expect(disabled.disableOcrPostFilter).toBe(true);
    expect(toPipelineConfig(disabled).ocrPostFilter).toBe("off");
  });

  it("normalizes Gemini as a login-backed LLM provider without requiring an API key", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "gemini",
    });

    expect(settings.llmProvider).toBe("gemini");
    expect(settings.llmProfiles.gemini.authMode).toBe("gemini_app");
    expect(usesNanoBananaImagePipeline(settings)).toBe(true);
    expect(usesGeminiAppImagePipeline(settings)).toBe(true);
    expect(requiresLlmApiKey(settings)).toBe(false);
    expect(validateSettings(settings)).toBeNull();
  });

  it("labels the Gemini-backed provider as Nano Banana", () => {
    expect(llmProviderOptions.find((option) => option.value === "gemini")?.label).toBe("Nano Banana");
  });

  it("keeps Nano Banana Pro as the default Gemini App model", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "gemini",
    });

    expect(settings.geminiAppModel).toBe("nano_banana_pro");
    expect(getGeminiAppModelLabel(settings.geminiAppModel)).toBe("Nano Banana Pro");
  });

  it("supports the Gemini API key auth mode under the same Nano Banana provider", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "gemini",
      geminiAppModel: "nano_banana_2",
      llmProfiles: {
        gemini: {
          apiKey: "AIza-test",
          authMode: "api_key",
          modelPreset: "",
          modelCustom: "",
          useCustomModel: false,
          customBaseUrl: "",
        },
      },
    });

    expect(settings.llmProvider).toBe("gemini");
    expect(settings.geminiAppModel).toBe("nano_banana_2");
    expect(settings.llmProfiles.gemini.authMode).toBe("api_key");
    expect(resolveGeminiApiImageModel(settings.geminiAppModel)).toBe("gemini-3.1-flash-image");
    expect(usesNanoBananaImagePipeline(settings)).toBe(true);
    expect(usesGeminiApiImagePipeline(settings)).toBe(true);
    expect(usesGeminiAppImagePipeline(settings)).toBe(false);
    expect(requiresLlmApiKey(settings)).toBe(true);
    expect(resolveLlmBaseUrl(settings)).toBe("https://generativelanguage.googleapis.com/v1");
    expect(validateSettings(settings)).toBeNull();
  });

  it("supports Nano Banana 2 Lite through API key auth without exposing it to Gemini App", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "gemini",
      geminiAppModel: "gemini-3.1-flash-lite-image",
      llmProfiles: {
        gemini: {
          authMode: "api_key",
          apiKey: "AIza-test",
        },
      },
    });

    expect({
      options: geminiAppModelOptions.map((option) => option.value),
      apiOptions: geminiApiModelOptions.map((option) => option.value),
      normalizedModel: settings.geminiAppModel,
      apiModelId: resolveGeminiApiImageModel(settings.geminiAppModel),
    }).toEqual({
      options: ["nano_banana_2", "nano_banana_pro"],
      apiOptions: ["nano_banana_3", "nano_banana_2_1", "nano_banana_2", "nano_banana_2_lite", "nano_banana_pro"],
      normalizedModel: "nano_banana_2_lite",
      apiModelId: "gemini-3.1-flash-lite-image",
    });
  });

  it.each(['gemini-nano-banana-2.1', 'nano_banana_2_1', 'nano-banana-2.1'])("preserves the Nano Banana 2.1 API selection %s", (model) => {
    const settings = normalizeSettings({
      geminiAppModel: model,
      llmProfiles: { gemini: { authMode: 'api_key' } },
    });
    expect(settings.geminiAppModel).toBe('nano_banana_2_1');
    expect(resolveGeminiApiImageModel(settings.geminiAppModel)).toBe('gemini-nano-banana-2.1');
    expect(getGeminiAppModelLabel(settings.geminiAppModel)).toBe('Nano Banana 2.1');
    expect(normalizeSettings(settings).geminiAppModel).toBe('nano_banana_2_1');
  });

  it.each(['gemini-nano-banana-3', 'nano_banana_3', 'nano-banana-3'])("preserves the Nano Banana 3 API selection %s", (model) => {
    const settings = normalizeSettings({
      geminiAppModel: model,
      llmProfiles: { gemini: { authMode: 'api_key' } },
    });
    expect(settings.geminiAppModel).toBe('nano_banana_3');
    expect(resolveGeminiApiImageModel(settings.geminiAppModel)).toBe('gemini-nano-banana-3');
    expect(getGeminiAppModelLabel(settings.geminiAppModel)).toBe('Nano Banana 3');
    expect(normalizeSettings(settings)).toEqual(settings);
  });

  it.each(['nano_banana_3', 'nano_banana_2_1', 'nano_banana_2_lite'])("maps API-only %s to Nano Banana 2 when switching to Gemini login", (model) => {
    const settings = normalizeSettings({
      geminiAppModel: model,
      llmProfiles: { gemini: { authMode: 'gemini_app' } },
    });
    expect(settings.geminiAppModel).toBe('nano_banana_2');
  });

  it("requires an API key when Nano Banana uses API key auth", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "gemini",
      geminiAppModel: "nano_banana_pro",
      llmProfiles: {
        gemini: {
          apiKey: "",
          authMode: "api_key",
          modelPreset: "",
          modelCustom: "",
          useCustomModel: false,
          customBaseUrl: "",
        },
      },
    });

    expect(usesGeminiApiImagePipeline(settings)).toBe(true);
    expect(resolveGeminiApiImageModel(settings.geminiAppModel)).toBe("gemini-3-pro-image");
    expect(validateSettings(settings)).toBe("Nano Banana API Key 不能为空");
  });

  it("locks local visual debug options off for Nano Banana but keeps diagnostic logging available", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "gemini",
      showElapsedTime: true,
      showStageTimingDetails: true,
      showTypesetDebug: true,
      showEraseDebug: true,
      disableOcrPostFilter: true,
      enableDebugLog: true,
    });

    expect(settings.showElapsedTime).toBe(true);
    expect(settings.showStageTimingDetails).toBe(false);
    expect(settings.showTypesetDebug).toBe(false);
    expect(settings.showEraseDebug).toBe(false);
    expect(settings.disableOcrPostFilter).toBe(false);
    expect(settings.enableDebugLog).toBe(true);
  });

  it("normalizes Nano Banana model aliases", () => {
    expect(normalizeSettings({ geminiAppModel: "nano-banana-2" }).geminiAppModel).toBe("nano_banana_2");
    expect(normalizeSettings({ geminiAppModel: "gemini-3.1-flash-image" }).geminiAppModel).toBe("nano_banana_2");
    expect(normalizeSettings({ geminiAppModel: "gemini-3-pro-image" }).geminiAppModel).toBe("nano_banana_pro");
  });

  it("migrates the legacy Gemini App image engine setting to the Gemini LLM provider", () => {
    const settings = normalizeSettings({
      imageEngine: "gemini_app",
      geminiAppExperimentalEnabled: true,
      geminiAppPromptTemplate: "翻译成{targetLang}",
      geminiAppAuthMode: "browser_session",
    });

    expect(settings.translator).toBe("llm");
    expect(settings.llmProvider).toBe("gemini");
    expect(settings.imageEngine).toBe("local");
    expect(settings.geminiAppAuthMode).toBe("cookies_permission");
    expect(settings.llmProfiles.gemini.authMode).toBe("gemini_app");
    expect(usesGeminiAppImagePipeline(settings)).toBe(true);
    expect(validateSettings(settings)).toBeNull();
  });

  it("keeps legacy saved Nano Banana App profiles on Gemini login auth", () => {
    const settings = normalizeSettings({
      translator: "llm",
      llmProvider: "gemini",
      llmProfiles: {
        gemini: {
          apiKey: "",
          authMode: "api_key",
          modelPreset: "nano-banana-pro",
          modelCustom: "",
          useCustomModel: false,
          customBaseUrl: "",
        },
      },
    });

    expect(settings.llmProfiles.gemini.authMode).toBe("gemini_app");
    expect(usesGeminiAppImagePipeline(settings)).toBe(true);
  });

  it("uses the default Gemini App prompt when the saved template is blank", () => {
    const settings = normalizeSettings({
      geminiAppExperimentalEnabled: true,
      imageEngine: "gemini_app",
      geminiAppPromptTemplate: "   ",
    });

    expect(settings.geminiAppPromptTemplate).toBe(optimizedGeminiAppPromptTemplate);
    expect(validateSettings(settings)).toBeNull();
  });

  it("migrates the previous Gemini App default prompt to the optimized full-image prompt", () => {
    const settings = normalizeSettings({
      geminiAppPromptTemplate: defaultGeminiAppPromptTemplate,
    });

    expect(settings.geminiAppPromptTemplate).toBe(optimizedGeminiAppPromptTemplate);
  });

  it("uses the updated dialogue and sound-effect-only wording in the default Gemini App prompt", () => {
    const settings = normalizeSettings({
      geminiAppPromptTemplate: "   ",
    });

    expect(settings.geminiAppPromptTemplate).toMatch(/^任务：使用生图工具，/);
    expect(settings.geminiAppPromptTemplate).toContain("只修改台词文字/音效文字");
  });

  it("migrates the previous optimized Gemini App prompt to the current default prompt", () => {
    const previousOptimizedPrompt = [
      "任务：把这张漫画/插画页面中的所有原文翻译为{targetLang}，擦除原字，并把译文自然嵌回原位置。",
      "严格限制：只修改文字以及文字所在的气泡、标牌、字幕区域。",
      "不要改变人物、表情、姿势、服装、道具、背景、分镜、线条、色彩、构图、画布尺寸和阅读顺序。",
      "不要新增、删除、替换任何非文字内容。看不清的文字请保留原状或留空，不要猜测剧情、台词、人名或音效。",
      "译文要自然、简洁、适合漫画气泡，必要时自动换行排版。",
      "输出要求：只输出完成后的译图，不要解释、不要对比图、不要额外文字。",
    ].join("\n");

    const settings = normalizeSettings({
      geminiAppPromptTemplate: previousOptimizedPrompt,
    });

    expect(settings.geminiAppPromptTemplate).toBe(optimizedGeminiAppPromptTemplate);
  });

});

describe("OCR engine settings", () => {
  it("uses PaddleOCR v6 medium as the default OCR engine in settings and pipeline config", () => {
    const settings = normalizeSettings({});

    expect(settings.ocrEngine).toBe("paddleocr_v6_medium");
    expect(toPipelineConfig(settings).ocrEngine).toBe("paddleocr_v6_medium");
  });

  it("normalizes legacy OCR names to the medium v6 model", () => {
    const builtin = normalizeSettings({ ocrEngine: "builtin" });
    const old48px = normalizeSettings({ ocrEngine: "48px" });

    expect(builtin.ocrEngine).toBe("paddleocr_v6_medium");
    expect(toPipelineConfig(builtin).ocrEngine).toBe("paddleocr_v6_medium");
    expect(old48px.ocrEngine).toBe("paddleocr_v6_medium");
    expect(toPipelineConfig(old48px).ocrEngine).toBe("paddleocr_v6_medium");
  });

  it("normalizes Paddle OCR choices to the medium v6 model", () => {
    const legacy = normalizeSettings({ ocrEngine: "paddleocr" });
    const small = normalizeSettings({ ocrEngine: "paddleocr_v6_small" });
    const medium = normalizeSettings({ ocrEngine: "paddleocr_v6_medium" });

    expect(legacy.ocrEngine).toBe("paddleocr_v6_medium");
    expect(toPipelineConfig(legacy).ocrEngine).toBe("paddleocr_v6_medium");
    expect(small.ocrEngine).toBe("paddleocr_v6_medium");
    expect(toPipelineConfig(small).ocrEngine).toBe("paddleocr_v6_medium");
    expect(medium.ocrEngine).toBe("paddleocr_v6_medium");
    expect(toPipelineConfig(medium).ocrEngine).toBe("paddleocr_v6_medium");
  });
});
