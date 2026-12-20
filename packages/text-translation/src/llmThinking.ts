import type {
  LlmChatCompletionRequestBody,
  LlmProvider,
  LlmThinkingLevel,
} from './contracts';
import { migrateBuiltInModelPreset } from './providerCatalog';

export type { LlmThinkingLevel } from './contracts';

export type LlmThinkingCapability = {
  levels: LlmThinkingLevel[];
  defaultLevel: LlmThinkingLevel;
};

export type LlmThinkingByModel = Record<string, LlmThinkingLevel>;

export type LlmThinkingRequestContext = {
  provider: LlmProvider;
  model: string;
  level: LlmThinkingLevel | undefined;
  useCustomModel?: boolean;
};

export function isLlmThinkingLevel(value: unknown): value is LlmThinkingLevel {
  return (
    value === 'off'
    || value === 'on'
    || value === 'low'
    || value === 'medium'
    || value === 'high'
    || value === 'xhigh'
    || value === 'max'
  );
}

export function isLlmThinkingConfigurationErrorDetail(value: string): boolean {
  return /reasoning(?:[_\s.-]*effort)?|thinking|effort|思考|推理/iu.test(value);
}

export function isLlmThinkingConfigurationRejection(options: {
  status: number;
  provider: LlmProvider;
  model: string;
  useCustomModel?: boolean;
  errorDetail: string;
}): boolean {
  return (
    (options.status === 400 || options.status === 422)
    && !options.useCustomModel
    && getLlmThinkingCapability(options.provider, options.model) !== null
    && isLlmThinkingConfigurationErrorDetail(options.errorDetail)
  );
}

export type LlmThinkingControl = {
  kind: 'toggle' | 'slider' | 'fixed';
  options: Array<{
    value: LlmThinkingLevel;
    label: string;
  }>;
  notice?: string;
};

const thinkingLevelLabels: Record<LlmThinkingLevel, string> = {
  off: '关闭',
  on: '开启',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
};

export const llmThinkingCapabilityRegistry: Record<string, LlmThinkingCapability> = {
  'alibaba/qwen3.8-max': {
    levels: ['off', 'low', 'medium', 'xhigh'],
    defaultLevel: 'off',
  },
  'alibaba/qwen3.8-flash': {
    levels: ['off', 'low', 'medium', 'xhigh'],
    defaultLevel: 'off',
  },
  'alibaba/qwen4-max': {
    levels: ['off', 'low', 'high', 'xhigh'],
    defaultLevel: 'off',
  },
  'deepseek/deepseek-flash': {
    levels: ['off', 'low', 'high', 'max'],
    defaultLevel: 'off',
  },
  'deepseek/deepseek-v4-pro': {
    levels: ['off', 'low', 'high', 'max'],
    defaultLevel: 'off',
  },
  'doubao/doubao-seed-evolving': {
    levels: ['off', 'low', 'high', 'max'],
    defaultLevel: 'off',
  },
  'doubao/doubao-seed-2-1-pro-260915': {
    levels: ['off', 'low', 'medium', 'high'],
    defaultLevel: 'off',
  },
  'doubao/doubao-seed-2-1-lite-260915': {
    levels: ['off', 'low', 'medium', 'high'],
    defaultLevel: 'off',
  },
  'doubao/doubao-seed-2-1-turbo-260628': {
    levels: ['off', 'low', 'medium', 'high'],
    defaultLevel: 'off',
  },
  'doubao/doubao-seed-2-2-turbo-261215': {
    levels: ['off', 'low', 'high', 'max'],
    defaultLevel: 'off',
  },
  'glm/glm-5.3': {
    levels: ['low', 'high', 'max'],
    defaultLevel: 'low',
  },
  'glm/glm-5.3-flash': {
    levels: ['low', 'high', 'max'],
    defaultLevel: 'low',
  },
  'glm/glm-5.3-flashx': {
    levels: ['low', 'high', 'max'],
    defaultLevel: 'low',
  },
  'glm/glm-5.4': {
    levels: ['low', 'high', 'max'],
    defaultLevel: 'low',
  },
  'kimi/kimi-k3': {
    levels: ['low', 'high', 'max'],
    defaultLevel: 'max',
  },
  'kimi/kimi-k3.1-pro': {
    levels: ['low', 'high', 'max'],
    defaultLevel: 'max',
  },
  'minimax/MiniMax-M3': {
    levels: ['off', 'on'],
    defaultLevel: 'off',
  },
  'minimax/MiniMax-M3.1-Flash': {
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'max',
  },
  'minimax/MiniMax-M4': {
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'max',
  },
  'mimo/mimo-v2.6-pro': {
    levels: ['off', 'on'],
    defaultLevel: 'off',
  },
  'mimo/mimo-v2.6-flash': {
    levels: ['off', 'on'],
    defaultLevel: 'off',
  },
  'openai/gpt-6-astra': {
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'low',
  },
  'openai/gpt-6.1-sol': {
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'low',
  },
  'openai/gpt-6-sol': {
    levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'off',
  },
  'openai/gpt-6-luna': {
    levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'off',
  },
  'openai/gpt-6.2-astra': {
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'low',
  },
  'openai/gpt-6.2-sol': {
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'low',
  },
  'openai/gpt-6.1-terra': {
    levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'off',
  },
  'openai/gpt-6.3-astra': {
    levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultLevel: 'low',
  },
};

export function llmThinkingCapabilityKey(provider: LlmProvider, model: string): string {
  return `${provider}/${model}`;
}

export function getLlmThinkingCapability(
  provider: LlmProvider,
  model: string,
): LlmThinkingCapability | null {
  return llmThinkingCapabilityRegistry[llmThinkingCapabilityKey(provider, migrateBuiltInModelPreset(provider, model))] ?? null;
}

export function getLlmThinkingControl(provider: LlmProvider, model: string): LlmThinkingControl | null {
  const capability = getLlmThinkingCapability(provider, model);
  if (!capability) {
    return null;
  }

  const options = capability.levels.map((level) => ({
    value: level,
    label: thinkingLevelLabels[level],
  }));
  if (options.length === 1) {
    return {
      kind: 'fixed',
      options,
      notice: '该模型不支持关闭思考模式',
    };
  }
  if (capability.levels.length === 2 && capability.levels[0] === 'off' && capability.levels[1] === 'on') {
    return {
      kind: 'toggle',
      options,
    };
  }
  return {
    kind: 'slider',
    options,
  };
}

export function createDefaultLlmThinkingByModel(): LlmThinkingByModel {
  return Object.fromEntries(
    Object.entries(llmThinkingCapabilityRegistry).map(([key, capability]) => [
      key,
      capability.defaultLevel,
    ]),
  );
}

function normalizeThinkingLevel(
  key: string,
  capability: LlmThinkingCapability,
  value: unknown,
): LlmThinkingLevel {
  // Preserve Ark's Medium alias for saved Seed-Evolving settings and in-flight requests.
  if (value === 'medium' && (key === 'doubao/doubao-seed-evolving' || key === 'doubao/doubao-seed-2-2-turbo-261215')) {
    return 'high';
  }
  return capability.levels.find((level) => level === value) ?? capability.defaultLevel;
}

export function normalizeLlmThinkingByModel(value: unknown): LlmThinkingByModel {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return Object.fromEntries(
    Object.entries(llmThinkingCapabilityRegistry).map(([key, capability]) => {
      const candidate = raw[key] ?? (key === 'deepseek/deepseek-flash'
        ? raw['deepseek/deepseek-v4-flash'] ?? raw['deepseek/deepseek-v4-flash-vision-exp']
        : undefined) ?? (key === 'mimo/mimo-v2.6-pro'
        ? raw['mimo/mimo-v2.5-pro'] ?? raw['mimo/MiMo-V2.5-Pro']
        : undefined) ?? (key === 'mimo/mimo-v2.6-flash'
        ? raw['mimo/mimo-v2.5'] ?? raw['mimo/MiMo-V2.5']
        : undefined);
      return [key, normalizeThinkingLevel(key, capability, candidate)];
    }),
  );
}

export function resolveLlmThinkingLevel(
  values: LlmThinkingByModel,
  provider: LlmProvider,
  model: string,
): LlmThinkingLevel | undefined {
  const capability = getLlmThinkingCapability(provider, model);
  if (!capability) {
    return undefined;
  }
  const key = llmThinkingCapabilityKey(provider, model);
  return normalizeThinkingLevel(key, capability, values[key]);
}

export function adaptLlmThinkingChatCompletionRequest(
  body: LlmChatCompletionRequestBody,
  context: LlmThinkingRequestContext,
): LlmChatCompletionRequestBody {
  if (context.provider === 'custom' || context.useCustomModel) {
    return { ...body };
  }

  const capability = getLlmThinkingCapability(context.provider, context.model);
  if (!capability) {
    return { ...body };
  }
  const key = llmThinkingCapabilityKey(context.provider, context.model);
  const level = normalizeThinkingLevel(key, capability, context.level);
  const request: LlmChatCompletionRequestBody = { ...body };
  delete request.reasoning_effort;
  delete request.reasoning_split;
  delete request.thinking;

  if (context.provider === 'alibaba') {
    request.enable_thinking = level !== 'off';
    if (level !== 'off' && level !== 'on') {
      request.reasoning_effort = level;
    }
    return request;
  }

  if (context.provider === 'minimax') {
    delete request.response_format;
    request.reasoning_split = true;
    if (context.model === 'MiniMax-M3') {
      request.thinking = {
        type: level === 'off' ? 'disabled' : 'adaptive',
      };
    } else if (context.model === 'MiniMax-M3.1-Flash' || context.model === 'MiniMax-M4') {
      request.reasoning_effort = level === 'off' || level === 'on' ? 'max' : level;
    }
    return request;
  }

  if (context.provider === 'openai') {
    if (level === 'on') {
      throw new Error(`OpenAI 模型 ${context.model} 的思考档位定义无效`);
    }
    request.reasoning_effort = level === 'off' ? 'none' : level;
    return request;
  }

  if (context.provider === 'deepseek') {
    request.thinking = {
      type: level === 'off' ? 'disabled' : 'enabled',
    };
    if (level === 'low' || level === 'high' || level === 'max') {
      request.reasoning_effort = level;
    }
    return request;
  }

  if (context.provider === 'glm' || context.provider === 'doubao') {
    request.thinking = {
      type: level === 'off' ? 'disabled' : 'enabled',
    };
    if (level === 'low' || level === 'medium' || level === 'high' || level === 'max') {
      request.reasoning_effort = level;
    }
    return request;
  }

  if (context.provider === 'kimi') {
    request.reasoning_effort = level === 'low' || level === 'high' ? level : 'max';
    return request;
  }

  if (context.provider === 'mimo') {
    request.thinking = {
      type: level === 'off' ? 'disabled' : 'enabled',
    };
  }
  return request;
}
