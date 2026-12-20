import { llmBuiltInProviderDefinitions, type ExtensionSettings } from '../shared/config';
import { getSessionRuleApi, requireExtensionRuntime } from '../shared/extensionRuntime';
import { parseChatCompletionSse } from '@shinobu/text-translation/openai';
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
  if (proxyConfig.provider === 'bilibili') return llmBuiltInProviderDefinitions.bilibili.baseUrl;
  return proxyConfig.provider === 'opencode_go'
    ? llmBuiltInProviderDefinitions.opencode_go.baseUrl
    : proxyConfig.baseUrl.trim();
}

// Reserved outside the image downloader and page image cache ranges.
const bilibiliRuleId = 12_001;
const bilibili = llmBuiltInProviderDefinitions.bilibili;
const bilibiliEndpoint = resolveLlmChatCompletionsEndpoint(bilibili.baseUrl);
let bilibiliRuleReady: Promise<void> | undefined;

async function installBilibiliRule(): Promise<void> {
  const runtime = requireExtensionRuntime();
  const dnr = getSessionRuleApi();
  if (!dnr?.updateSessionRules) throw new Error('浏览器不支持 Bilibili 翻译所需的网络规则');
  await dnr.updateSessionRules({
    removeRuleIds: [bilibiliRuleId],
    addRules: [{
      id: bilibiliRuleId,
      priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Origin', operation: 'remove' }] },
      condition: {
        initiatorDomains: [new URL(runtime.getURL('')).hostname],
        urlFilter: `|${bilibiliEndpoint}|`,
        isUrlFilterCaseSensitive: true,
        requestMethods: ['post'],
        resourceTypes: ['xmlhttprequest'],
      },
    }],
  });
}

export async function requestBilibiliTranslation(
  proxyConfig: LlmChatCompletionsProxyConfig,
  body: LlmChatCompletionRequestBody,
): Promise<unknown> {
  if (proxyConfig.provider !== 'bilibili' || proxyConfig.authMode !== 'anonymous'
    || proxyConfig.baseUrl !== bilibili.baseUrl || proxyConfig.useCustomModel
    || body.model !== bilibili.models[0]) {
    throw new Error('Bilibili 翻译配置无效');
  }
  if (body.messages.length !== 2 || body.messages[0].role !== 'system' || body.messages[1].role !== 'user'
    || body.messages.some(message => typeof message.content !== 'string')
    || (body.response_format !== undefined && body.response_format?.type !== 'json_object')) {
    throw new Error('Bilibili 仅支持文本翻译');
  }
  // Share installation across concurrent pages. A failed install can be retried.
  await (bilibiliRuleReady ??= installBilibiliRule().catch((cause) => {
    bilibiliRuleReady = undefined;
    throw Object.assign(new Error('Bilibili 翻译网络规则安装失败，请重新加载扩展', { cause }), {
      errorCode: 'bilibili_rule_failed',
    });
  }));
  // Long non-streaming batches can hit the gateway's 30s response timeout.
  // Let a progressing stream finish, but bound both silence and total duration.
  const controller = new AbortController();
  const abort = () => controller.abort();
  const deadline = setTimeout(abort, 90_000);
  let idle = setTimeout(abort, 25_000);
  try {
    const response = await fetch(bilibiliEndpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: bilibili.models[0],
        messages: body.messages.map(({ role, content }) => ({ role, content })),
        ...(body.response_format ? { response_format: { type: 'json_object' } } : {}),
        temperature: 0,
        max_tokens: 4096,
        stream: true,
        chat_template_kwargs: { enable_thinking: false },
      }),
    });
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      return await readChatCompletionResponse(response, proxyConfig, body.model, false);
    }
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    if (reader) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          clearTimeout(idle);
          idle = setTimeout(abort, 25_000);
          text += value;
        }
      } finally {
        reader.releaseLock();
      }
    }
    try {
      return parseChatCompletionSse(text);
    } catch (cause) {
      throw Object.assign(new Error('Bilibili 译文接收不完整，请重试', { cause }), {
        errorCode: 'bilibili_incomplete',
      });
    }
  } catch (cause) {
    if (!controller.signal.aborted) throw cause;
    throw Object.assign(new Error('Bilibili 翻译超时，请稍后重试', { cause }), {
      errorCode: 'bilibili_timeout',
    });
  } finally {
    clearTimeout(deadline);
    clearTimeout(idle);
  }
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

  if (proxyConfig.authMode !== 'api_key' || proxyConfig.provider === 'bilibili') {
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
  return readChatCompletionResponse(response, proxyConfig, body.model, usesCustomModel);
}

async function readChatCompletionResponse(
  response: Response,
  proxyConfig: LlmChatCompletionsProxyConfig,
  model: string,
  usesCustomModel: boolean,
): Promise<unknown> {
  const responseText = await response.text();
  const contentType = response.headers.get('content-type') ?? '';

  if (!response.ok) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
    if (proxyConfig.provider === 'bilibili') {
      const detail = response.status === 412 ? 'Bilibili 拒绝了翻译请求（HTTP 412）'
        : response.status === 429 ? `Bilibili 请求过于频繁（HTTP 429），请${retryAfterMs ? Math.ceil(retryAfterMs / 1000) + ' 秒' : '稍'}后重试`
        : `Bilibili 翻译失败（HTTP ${response.status}）`;
      throw new LlmChatCompletionHttpError(
        response.status, response.statusText, contentType, responseText, detail, undefined, retryAfterMs,
      );
    }
    const detail = extractApiErrorMessage(parseMaybeJson(responseText));
    const errorCode = isLlmThinkingConfigurationRejection({
      status: response.status,
      provider: proxyConfig.provider,
      model,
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
      retryAfterMs,
    );
  }

  try {
    return JSON.parse(responseText) as unknown;
  } catch {
    throw new LlmChatCompletionParseError(response.status, contentType, responseText);
  }
}
