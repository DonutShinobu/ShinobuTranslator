import { afterEach, describe, expect, it, vi } from 'vitest';
import { isRuntimeMessage } from '../../apps/extension/src/shared/messages';
import { createMessageTextTranslationTransport } from '../../apps/extension/src/shared/textTranslationTransport';
import { toErrorMessage } from '../../apps/extension/src/shared/utils';
import type { LlmChatCompletionRequestBody, LlmChatCompletionsProxyConfig } from '@shinobu/text-translation';

const config: LlmChatCompletionsProxyConfig = {
  provider: 'bilibili',
  authMode: 'anonymous',
  baseUrl: 'https://index-translate.bilibili.com/v1',
};
const body: LlmChatCompletionRequestBody = {
  model: 'Index-Translate-35B-A3B',
  messages: [{ role: 'system', content: '翻译' }, { role: 'user', content: 'ありがとう' }],
};

function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({ choices: [] }));
  const updateSessionRules = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('chrome', {
    runtime: { getURL: () => 'chrome-extension://own-extension/' },
    declarativeNetRequest: { updateSessionRules },
  });
  return { fetch, updateSessionRules };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('Bilibili background transport', () => {
  const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' };
  const encoder = new TextEncoder();
  const delta = (content: string, finish_reason: string | null = null) =>
    'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason }] }) + '\r\n\r\n';

  it('assembles a slow stream across split UTF-8 characters and SSE frames', async () => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { fetch } = setup();
    vi.useFakeTimers();
    const bytes = encoder.encode(': ping\r\n\r\n' + delta('早') + delta('上好', 'stop')
      + 'data: {"choices":[]}\r\n\r\ndata: [DONE]\r\n\r\n');
    const split = bytes.indexOf(encoder.encode('早')[0]) + 1;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        setTimeout(() => controller.enqueue(bytes.slice(0, split)), 13_000);
        setTimeout(() => controller.enqueue(bytes.slice(split, -7)), 28_000);
        setTimeout(() => {
          controller.enqueue(bytes.slice(-7));
          controller.close();
        }, 42_000);
      },
    });
    fetch.mockResolvedValueOnce(new Response(stream, { headers }));
    const pending = requestBilibiliTranslation(config, body);
    await vi.advanceTimersByTimeAsync(42_000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
    await expect(pending).resolves.toEqual({
      choices: [{ message: { content: '早上好' }, finish_reason: 'stop' }],
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    delta('半截', 'stop'),
    delta('半截') + 'data: [DONE]\n\n',
    delta('半截') + 'data: {"error":"failed"}\n\n' + delta('尾', 'stop') + 'data: [DONE]\n\n',
  ])('rejects an incomplete stream before any partial text reaches typesetting', async (text) => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { fetch } = setup();
    fetch.mockResolvedValueOnce(new Response(text, { headers }));
    await expect(requestBilibiliTranslation(config, body)).rejects.toMatchObject({ errorCode: 'bilibili_incomplete' });
  });

  it('preserves the length finish reason for the existing truncation check', async () => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { fetch } = setup();
    fetch.mockResolvedValueOnce(new Response(delta('部分', 'length') + 'data: [DONE]\n\n', { headers }));
    await expect(requestBilibiliTranslation(config, body)).resolves.toMatchObject({
      choices: [{ finish_reason: 'length' }],
    });
  });

  it('aborts a silent endpoint and clears both timeout handles', async () => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { fetch } = setup();
    vi.useFakeTimers();
    fetch.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    }));
    const result = expect(requestBilibiliTranslation(config, body)).rejects.toMatchObject({
      errorCode: 'bilibili_timeout',
    });
    await vi.advanceTimersByTimeAsync(25_000);
    await result;
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [{ status: 429, retryAfterMs: 45000 }, 'Bilibili 请求过于频繁（HTTP 429），请 45 秒后重试'],
    [{ status: 412 }, 'Bilibili 拒绝了翻译请求（HTTP 412）'],
    [{ status: 504, retryable: true }, 'Bilibili 翻译超时（HTTP 504），请稍后重试'],
    [{ status: 503 }, 'Bilibili 翻译暂时不可用（HTTP 503），请稍后重试'],
    [{ errorCode: 'bilibili_timeout' as const }, 'Bilibili 翻译超时，请稍后重试'],
    [{ errorCode: 'bilibili_incomplete' as const }, 'Bilibili 译文接收不完整，请重试'],
    [{ errorCode: 'bilibili_rule_failed' as const }, 'Bilibili 翻译网络规则安装失败，请重新加载扩展'],
  ])('stops retries and displays a safe error for %j', async (metadata, expected) => {
    const transport = createMessageTextTranslationTransport(async () => ({
      ok: false, type: 'mt:llm-chat-completions', error: 'raw server error', ...metadata,
    }));
    const error = await transport.requestChatCompletion({ proxyConfig: config, body }).catch(e => e);
    expect(error).toMatchObject({ failure: { stage: 'translate', retryable: false } });
    expect(toErrorMessage(error)).toBe(expected);
    expect(toErrorMessage(error.failure)).toBe(expected);
  });

  it('awaits the Firefox Promise API when both browser namespaces exist', async () => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { updateSessionRules } = setup();
    const firefoxUpdate = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('browser', { declarativeNetRequest: { updateSessionRules: firefoxUpdate } });
    await requestBilibiliTranslation(config, body);
    expect(firefoxUpdate).toHaveBeenCalledOnce();
    expect(updateSessionRules).not.toHaveBeenCalled();
  });

  it('pairs anonymous access only with the dedicated provider', () => {
    const message = { type: 'mt:llm-chat-completions', body, proxyConfig: config };
    expect(isRuntimeMessage(message)).toBe(true);
    expect(isRuntimeMessage({ ...message, proxyConfig: { ...config, provider: 'custom' } })).toBe(false);
    expect(isRuntimeMessage({ ...message, proxyConfig: { ...config, authMode: 'api_key' } })).toBe(false);
  });

  it('waits for a single scoped rule and sends only the text fields and fixed parameters', async () => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { fetch, updateSessionRules } = setup();
    let installed!: () => void;
    updateSessionRules.mockReturnValueOnce(new Promise<void>(resolve => { installed = resolve; }));
    const first = requestBilibiliTranslation(config, {
      ...body, response_format: { type: 'json_object' }, enable_thinking: true, reasoning_effort: 'high',
    });
    const second = requestBilibiliTranslation(config, body);
    expect(updateSessionRules).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    const endpoint = config.baseUrl + '/chat/completions';
    const rule = updateSessionRules.mock.calls[0][0].addRules[0];
    expect(rule.condition).toEqual({
      initiatorDomains: ['own-extension'], requestMethods: ['post'], resourceTypes: ['xmlhttprequest'],
      urlFilter: '|' + endpoint + '|', isUrlFilterCaseSensitive: true,
    });
    expect(rule.action.requestHeaders).toEqual([{ header: 'Origin', operation: 'remove' }]);
    installed();
    await Promise.all([first, second]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(endpoint);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init?.body))).toEqual({
      ...body, response_format: { type: 'json_object' }, temperature: 0, max_tokens: 4096, stream: true,
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).not.toHaveProperty('response_format');
  });

  it('rejects foreign endpoints, models, credentials and images before installing a rule', async () => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { fetch, updateSessionRules } = setup();
    for (const patch of [{ baseUrl: 'https://example.org' }, { useCustomModel: true }, { authMode: 'api_key' as const }]) {
      await expect(requestBilibiliTranslation({ ...config, ...patch }, body)).rejects.toThrow('配置无效');
    }
    await expect(requestBilibiliTranslation(config, { ...body, model: 'other' })).rejects.toThrow('配置无效');
    await expect(requestBilibiliTranslation(config, {
      ...body, messages: [body.messages[0], { role: 'user', content: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,xxx' } },
      ] }],
    })).rejects.toThrow('文本翻译');
    expect(fetch).not.toHaveBeenCalled();
    expect(updateSessionRules).not.toHaveBeenCalled();
  });

  it('fails closed, retries rule installation later and preserves rate-limit metadata', async () => {
    const { requestBilibiliTranslation } = await import('../../apps/extension/src/background/llmProxy');
    const { fetch, updateSessionRules } = setup();
    updateSessionRules.mockRejectedValueOnce(new Error('unavailable'));
    await expect(requestBilibiliTranslation(config, body)).rejects.toThrow('规则安装失败');
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(new Response('limited', { status: 429, headers: { 'Retry-After': '45' } }));
    await expect(requestBilibiliTranslation(config, body)).rejects.toMatchObject({ status: 429, retryAfterMs: 45000 });
    expect(updateSessionRules).toHaveBeenCalledTimes(2);
    fetch.mockResolvedValueOnce(new Response('<html></html>', { status: 412 }));
    await expect(requestBilibiliTranslation(config, body)).rejects.toThrow('HTTP 412');
  });
});
