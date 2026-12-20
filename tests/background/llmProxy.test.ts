import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LlmChatCompletionHttpError,
  proxyApiKeyChatCompletions,
  resolveLlmChatCompletionsEndpoint,
} from '../../apps/extension/src/background/llmProxy';
import { defaultExtensionSettings, llmBuiltInProviderDefinitions } from '../../apps/extension/src/shared/config';
import type { ExtensionSettings } from '../../apps/extension/src/shared/config';
import type { LlmChatCompletionsProxyConfig } from '../../apps/extension/src/shared/messages';

const deepSeekProxyConfig: LlmChatCompletionsProxyConfig = {
  provider: 'deepseek',
  authMode: 'api_key',
  baseUrl: 'https://api.deepseek.com',
};

function createDeepSeekSettings(apiKey = 'sk-deepseek'): ExtensionSettings {
  return {
    ...defaultExtensionSettings,
    translator: 'llm',
    llmProvider: 'deepseek',
    llmProfiles: {
      ...defaultExtensionSettings.llmProfiles,
      deepseek: {
        ...defaultExtensionSettings.llmProfiles.deepseek,
        authMode: 'api_key',
        apiKey,
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('resolveLlmChatCompletionsEndpoint', () => {
  it('uses the configured provider base URL for chat completions', () => {
    expect(resolveLlmChatCompletionsEndpoint('https://api.deepseek.com/')).toBe(
      'https://api.deepseek.com/chat/completions',
    );
  });
});

describe('proxyApiKeyChatCompletions', () => {
  it.each(['kimi-k2.6', 'kimi-k2.7-code'])('does not send stale built-in Kimi requests for %s', async (model) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(proxyApiKeyChatCompletions(defaultExtensionSettings, {
      provider: 'kimi', authMode: 'api_key', baseUrl: llmBuiltInProviderDefinitions.kimi.baseUrl,
    }, {
      model,
      messages: [{ role: 'user', content: '请翻译。' }],
    })).rejects.toThrow('所选 Kimi 模型已移除');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends Kimi K3.1 Pro with supported effort and unchanged base64 image content', async () => {
    const response = { choices: [{ message: { content: '译文' } }] };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json(response),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settings: ExtensionSettings = {
      ...createDeepSeekSettings(),
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        kimi: { ...defaultExtensionSettings.llmProfiles.kimi, apiKey: 'test-kimi-key' },
      },
    };
    const body = {
      model: 'kimi-k3.1-pro',
      messages: [{ role: 'user' as const, content: [
        { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,test' } },
        { type: 'text' as const, text: '请翻译图片文字并返回 JSON。' },
      ] }],
      response_format: { type: 'json_object' as const },
    };
    for (const level of [undefined, 'low', 'high', 'max'] as const) {
      await expect(proxyApiKeyChatCompletions(settings, {
        provider: 'kimi', authMode: 'api_key',
        baseUrl: llmBuiltInProviderDefinitions.kimi.baseUrl, thinkingLevel: level,
      }, body)).resolves.toEqual(response);
      const [endpoint, init] = fetchMock.mock.calls.at(-1)!;
      expect(endpoint).toBe('https://api.moonshot.ai/v1/chat/completions');
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer test-kimi-key' });
      expect(JSON.parse(init?.body as string)).toEqual({ ...body, reasoning_effort: level ?? 'max' });
    }
  });

  it('sends OpenCode Go requests with a session routing header', async () => {
    const response = { choices: [{ message: { content: '译文' } }] };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json(response),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settings: ExtensionSettings = {
      ...createDeepSeekSettings(),
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        opencode_go: {
          ...defaultExtensionSettings.llmProfiles.opencode_go,
          apiKey: 'oc_sk_test',
        },
      },
    };
    const body = {
      model: 'deepseek-v4.1-flash',
      messages: [{ role: 'user' as const, content: '请翻译并返回 JSON。' }],
      response_format: { type: 'json_object' as const },
    };

    await expect(proxyApiKeyChatCompletions(settings, {
      provider: 'opencode_go',
      authMode: 'api_key',
      baseUrl: 'https://unused.example/inference/go/openai/v1',
    }, body, 'shinobu-test-session')).resolves.toEqual(response);

    const [endpoint, init] = fetchMock.mock.calls.at(-1)!;
    expect(endpoint).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer oc_sk_test',
      'x-opencode-session': 'shinobu-test-session',
    });
    expect(JSON.parse(init?.body as string)).toEqual(body);
  });

  it.each([
    ['https://opencode.ai/inference/go/openai/v1', true],
    ['https://opencode.ai/zen/go/v1/', true],
    ['https://custom.example/inference/go/openai/v1', false],
    ['https://opencode.ai/inference/go/openai/v1/other', false],
  ])('only adds the Go session header to an official endpoint (%s)', async (baseUrl, expected) => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ choices: [{ message: { content: '译文' } }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settings: ExtensionSettings = {
      ...createDeepSeekSettings(),
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        custom: {
          ...defaultExtensionSettings.llmProfiles.custom,
          apiKey: 'custom_go_key',
        },
      },
    };

    await proxyApiKeyChatCompletions(settings, {
      provider: 'custom',
      authMode: 'api_key',
      baseUrl,
    }, {
      model: 'deepseek-v4.1-flash',
      messages: [{ role: 'user', content: '请翻译。' }],
    });

    const init = fetchMock.mock.calls.at(-1)?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer custom_go_key');
    expect(headers.get('x-opencode-session')).toEqual(
      expected ? expect.stringMatching(/^shinobu-.+/u) : null,
    );
  });

  it.each(llmBuiltInProviderDefinitions.doubao.models)('sends %s to Ark with the stored Doubao key', async (model) => {
    const response = { choices: [{ message: { content: '译文' } }] };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(response), { headers: { 'Content-Type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settings: ExtensionSettings = {
      ...createDeepSeekSettings(),
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        doubao: { ...defaultExtensionSettings.llmProfiles.doubao, apiKey: 'test-ark-key' },
      },
    };
    const body = {
      model, messages: [{ role: 'user' as const, content: '请翻译并返回 JSON。' }],
      response_format: { type: 'json_object' as const },
    };
    const supportsMax = model === 'doubao-seed-evolving' || model === 'doubao-seed-2-2-turbo-261215';
    const levels = supportsMax ? [undefined, 'medium', 'max'] as const : [undefined, 'medium'] as const;
    for (const level of levels) {
      await expect(proxyApiKeyChatCompletions(settings, {
        provider: 'doubao', authMode: 'api_key',
        baseUrl: llmBuiltInProviderDefinitions.doubao.baseUrl, thinkingLevel: level,
      }, body)).resolves.toEqual(response);
      const [endpoint, init] = fetchMock.mock.calls.at(-1)!;
      expect(endpoint).toBe('https://ark.cn-beijing.volces.com/api/v3/chat/completions');
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer test-ark-key' });
      const effort = supportsMax && level === 'medium' ? 'high' : level;
      expect(JSON.parse(init?.body as string)).toEqual({
        ...body, thinking: { type: level ? 'enabled' : 'disabled' },
        ...(effort ? { reasoning_effort: effort } : {}),
      });
    }
  });

  it.each(['qwen3.8-max', 'qwen3.8-flash'])('sends %s to Bailian with the stored key and supported thinking settings', async (model) => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"translation":"译文"}' } }] }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settings: ExtensionSettings = {
      ...createDeepSeekSettings(),
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        alibaba: { ...defaultExtensionSettings.llmProfiles.alibaba, apiKey: 'test-bailian-key' },
      },
    };
    const proxyConfig: LlmChatCompletionsProxyConfig = {
      provider: 'alibaba', authMode: 'api_key',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    };
    const body = {
      model, messages: [{ role: 'user' as const, content: '请将日语翻译为中文并返回 JSON。' }],
      response_format: { type: 'json_object' as const },
    };
    for (const level of [undefined, 'low', 'medium', 'xhigh'] as const) {
      await expect(proxyApiKeyChatCompletions(settings, { ...proxyConfig, thinkingLevel: level }, body))
        .resolves.toEqual({ choices: [{ message: { content: '{"translation":"译文"}' } }] });
      const [endpoint, init] = fetchMock.mock.calls.at(-1)!;
      expect(endpoint).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer test-bailian-key' });
      expect(JSON.parse(init?.body as string)).toEqual({
        ...body, enable_thinking: level !== undefined,
        ...(level ? { reasoning_effort: level } : {}),
      });
    }
  });

  it('sends chat completions from the background with the stored API key', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ choices: [{ message: { content: '译文' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await proxyApiKeyChatCompletions(
      createDeepSeekSettings(),
      deepSeekProxyConfig,
      {
        model: 'deepseek-v4-flash',
        messages: [{ role: 'user', content: 'こんにちは' }],
      },
    );

    expect(response).toEqual({ choices: [{ message: { content: '译文' } }] });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.deepseek.com/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-deepseek',
        }),
      }),
    );
    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(JSON.parse(requestInit?.body as string)).toMatchObject({
      model: 'deepseek-v4-flash',
      thinking: {
        type: 'disabled',
      },
    });
  });

  it('does not send thinking settings for a custom DeepSeek model', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ choices: [{ message: { content: '译文' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settings: ExtensionSettings = {
      ...createDeepSeekSettings(),
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        deepseek: {
          ...defaultExtensionSettings.llmProfiles.deepseek,
          authMode: 'api_key',
          apiKey: 'sk-deepseek',
          modelCustom: 'deepseek-custom',
          useCustomModel: true,
        },
      },
    };

    await proxyApiKeyChatCompletions(
      settings,
      {
        ...deepSeekProxyConfig,
        useCustomModel: true,
      },
      {
        model: 'deepseek-custom',
        messages: [{ role: 'user', content: 'こんにちは' }],
      },
    );

    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(JSON.parse(requestInit?.body as string)).not.toHaveProperty('thinking');
  });

  it('maps the selected per-model thinking level into the provider request', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ choices: [{ message: { content: '译文' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await proxyApiKeyChatCompletions(
      createDeepSeekSettings(),
      {
        ...deepSeekProxyConfig,
        thinkingLevel: 'max',
      },
      {
        model: 'deepseek-v4-pro',
        messages: [{ role: 'user', content: 'こんにちは' }],
      },
    );

    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(JSON.parse(requestInit?.body as string)).toMatchObject({
      thinking: { type: 'enabled' },
      reasoning_effort: 'max',
    });
  });

  it('uses the per-run proxy config even when current settings select another provider', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ choices: [{ message: { content: '译文' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settings: ExtensionSettings = {
      ...createDeepSeekSettings('sk-deepseek'),
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        deepseek: {
          ...defaultExtensionSettings.llmProfiles.deepseek,
          authMode: 'api_key',
          apiKey: 'sk-deepseek',
        },
        openai: {
          ...defaultExtensionSettings.llmProfiles.openai,
          authMode: 'openai_oauth',
          apiKey: 'sk-openai',
        },
      },
    };

    await proxyApiKeyChatCompletions(
      settings,
      {
        provider: 'openai',
        authMode: 'api_key',
        baseUrl: 'https://api.openai.com/v1',
      },
      {
        model: 'gpt-5.4-mini',
        messages: [{ role: 'user', content: 'こんにちは' }],
      },
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/chat/completions',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-openai',
        }),
      }),
    );
    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(JSON.parse(requestInit?.body as string)).not.toHaveProperty('thinking');
  });

  it('preserves HTTP status and response body on provider errors', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      proxyApiKeyChatCompletions(
        createDeepSeekSettings(),
        deepSeekProxyConfig,
        {
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: 'こんにちは' }],
        },
      ),
    ).rejects.toMatchObject({
      name: 'LlmChatCompletionHttpError',
      status: 429,
      statusText: 'Too Many Requests',
      contentType: 'application/json',
      responseText: '{"error":{"message":"quota exceeded"}}',
      message: 'LLM 翻译请求失败: quota exceeded',
    } satisfies Partial<LlmChatCompletionHttpError>);
  });

  it('keeps HTTP 413 visible even when the provider supplies a detail message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'upstream rejected request' } }), {
        status: 413,
        statusText: 'Payload Too Large',
        headers: { 'Content-Type': 'application/json' },
      }),
    ));

    await expect(
      proxyApiKeyChatCompletions(
        createDeepSeekSettings(),
        deepSeekProxyConfig,
        {
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: 'こんにちは' }],
        },
      ),
    ).rejects.toMatchObject({
      status: 413,
      message: 'LLM 翻译请求失败: HTTP 413: upstream rejected request',
    });
  });

  it('marks provider rejections of a built-in thinking setting as a fatal configuration error', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'invalid reasoning_effort' } }), {
        status: 400,
        statusText: 'Bad Request',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      proxyApiKeyChatCompletions(
        createDeepSeekSettings(),
        {
          ...deepSeekProxyConfig,
          thinkingLevel: 'max',
        },
        {
          model: 'deepseek-v4-pro',
          messages: [{ role: 'user', content: 'こんにちは' }],
        },
      ),
    ).rejects.toMatchObject({
      name: 'LlmChatCompletionHttpError',
      status: 400,
      errorCode: 'llm_thinking_config',
      message: '当前模型不支持所选思考设置: invalid reasoning_effort',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not mislabel unrelated invalid-request errors as thinking failures', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'invalid response_format schema' } }), {
        status: 400,
        statusText: 'Bad Request',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      proxyApiKeyChatCompletions(
        createDeepSeekSettings(),
        deepSeekProxyConfig,
        {
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: 'こんにちは' }],
        },
      ),
    ).rejects.toMatchObject({
      name: 'LlmChatCompletionHttpError',
      status: 400,
      errorCode: undefined,
      message: 'LLM 翻译请求失败: invalid response_format schema',
    });
  });

  it('rejects missing API keys before making a provider request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const settings = createDeepSeekSettings('');

    await expect(
      proxyApiKeyChatCompletions(
        settings,
        deepSeekProxyConfig,
        {
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: 'こんにちは' }],
        },
      ),
    ).rejects.toThrow('LLM 模式需要填写 API Key');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects empty base URLs before making a provider request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      proxyApiKeyChatCompletions(
        createDeepSeekSettings(),
        {
          ...deepSeekProxyConfig,
          baseUrl: '',
        },
        {
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: 'こんにちは' }],
        },
      ),
    ).rejects.toThrow('LLM Base URL 不能为空');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
