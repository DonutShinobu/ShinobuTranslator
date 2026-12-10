import { llmBuiltInProviderDefinitions, type ExtensionSettings } from '../shared/config';
import { createOpenCodeGoSessionId, usesOpenCodeGo } from '../shared/openCodeGo';
import type {
  LlmChatCompletionRequestBody,
  LlmChatCompletionsProxyConfig,
  RuntimeErrorCode,
} from '../shared/messages';
import {
  adaptLlmThinkingChatCompletionRequest,
  isLlmThinkingConfigurationRejection,
  migrateBuiltInModelPreset,
} from '@shinobu/text-translation';

export class LlmChatCompletionHttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly contentType: string;
  readonly responseText: string;
  readonly errorCode?: RuntimeErrorCode;
  readonly retryAfterMs?: number;

  constructor(
    status: number,
    statusText: string,
    contentType: string,
    responseText: string,
    detail: string | null,
    errorCode?: RuntimeErrorCode,
    retryAfterMs?: number,
  ) {
    super(
      errorCode === 'llm_thinking_config'
        ? `当前模型不支持所选思考设置: ${detail ?? `HTTP ${status}`}`
        : `LLM 翻译请求失败: ${
          status === 413
            ? `HTTP 413${detail ? `: ${detail}` : ''}`
            : detail ?? `HTTP ${status}`
        }`,
    );
    this.name = 'LlmChatCompletionHttpError';
    this.status = status;
    this.statusText = statusText;
    this.contentType = contentType;
    this.responseText = responseText;
    this.errorCode = errorCode;
    this.retryAfterMs = retryAfterMs;
  }
}

export class LlmChatCompletionParseError extends Error {
  readonly status: number;
  readonly contentType: string;
  readonly responseText: string;

  constructor(status: number, contentType: string, responseText: string) {
    super('LLM 响应解析失败');
    this.name = 'LlmChatCompletionParseError';
    this.status = status;
    this.contentType = contentType;
    this.responseText = responseText;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractApiErrorMessage(data: unknown): string | null {
  if (!isRecord(data)) {
    return null;
  }
  const error = data.error;
  if (isRecord(error) && typeof error.message === 'string') {
    return error.message;
  }
  if (typeof data.message === 'string') {
    return data.message;
  }
  if (typeof data.detail === 'string') {
    return data.detail;
  }
  if (typeof data.error_description === 'string') {
    return data.error_description;
  }
  if (typeof data.error === 'string') {
    return data.error;
  }
  return null;
}

function parseMaybeJson(text: string): unknown {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: { message: text } };
  }
}

function parseRetryAfterMs(value: string | null): number | undefined {
  const retryAfter = value?.trim();
  if (!retryAfter) return undefined;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const at = Date.parse(retryAfter);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

export function resolveLlmChatCompletionsEndpoint(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/u, '')}/chat/completions`;
}

export function resolveLlmProxyBaseUrl(proxyConfig: LlmChatCompletionsProxyConfig): string {
  return proxyConfig.provider === 'opencode_go'
    ? llmBuiltInProviderDefinitions.opencode_go.baseUrl
    : proxyConfig.baseUrl.trim();
}

export async function proxyApiKeyChatCompletions(
  settings: ExtensionSettings,
  proxyConfig: LlmChatCompletionsProxyConfig,
  body: LlmChatCompletionRequestBody,
  openCodeGoSessionId?: string,
): Promise<unknown> {
  if (proxyConfig.provider === 'gemini') {
    throw new Error('Nano Banana 使用端到端译图流程，不支持 OCR 文本翻译流程');
  }

  if (proxyConfig.authMode !== 'api_key') {
    throw new Error('当前 LLM 认证方式不支持 API Key 请求');
  }

  if (proxyConfig.provider === 'kimi' && migrateBuiltInModelPreset('kimi', body.model) !== body.model) {
    throw new Error('所选 Kimi 模型已移除，请重新开始翻译以使用 Kimi K3.1 Pro');
  }

  const profile = settings.llmProfiles[proxyConfig.provider];
  const apiKey = profile.apiKey.trim();
  if (!apiKey) {
    throw new Error('LLM 模式需要填写 API Key');
  }

  const baseUrl = resolveLlmProxyBaseUrl(proxyConfig);
  if (!baseUrl) {
    throw new Error('LLM Base URL 不能为空');
  }

  const endpoint = resolveLlmChatCompletionsEndpoint(baseUrl);
  const usesCustomModel =
    proxyConfig.provider === 'custom' ||
    (proxyConfig.useCustomModel ?? profile.useCustomModel);
  const requestBody = adaptLlmThinkingChatCompletionRequest(body, {
    provider: proxyConfig.provider,
    model: body.model,
    level: proxyConfig.thinkingLevel,
    useCustomModel: usesCustomModel,
  });
  const useOpenCodeGo = usesOpenCodeGo(proxyConfig);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (useOpenCodeGo) {
    headers['x-opencode-session'] = openCodeGoSessionId ?? createOpenCodeGoSessionId();
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    ...(useOpenCodeGo ? { redirect: 'error', credentials: 'omit' } : {}),
    body: JSON.stringify(requestBody),
  });
  const responseText = await response.text();
  const contentType = response.headers.get('content-type') ?? '';

  if (!response.ok) {
    const detail = extractApiErrorMessage(parseMaybeJson(responseText));
    const errorCode = isLlmThinkingConfigurationRejection({
      status: response.status,
      provider: proxyConfig.provider,
      model: body.model,
      useCustomModel: usesCustomModel,
      errorDetail: `${detail ?? ''}\n${responseText}`,
    })
      ? 'llm_thinking_config'
      : undefined;
    throw new LlmChatCompletionHttpError(
      response.status,
      response.statusText,
      contentType,
      responseText,
      detail,
      errorCode,
      parseRetryAfterMs(response.headers.get('retry-after')),
    );
  }

  try {
    return JSON.parse(responseText) as unknown;
  } catch {
    throw new LlmChatCompletionParseError(response.status, contentType, responseText);
  }
}
