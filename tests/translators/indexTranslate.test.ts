import { describe, expect, it, vi } from 'vitest';
import type {
  ChatCompletionResponse,
  TextTranslationConfig,
  TextTranslationRegion,
  TextTranslationTransport,
} from '../../packages/text-translation/src/contracts';
import { runTranslate } from '../../packages/text-translation/src/translator';
import { createTextTranslationTransport } from '../../packages/text-translation/src/translators/transport';

const config: TextTranslationConfig = {
  translator: 'llm',
  llmProvider: 'bilibili',
  llmModel: 'Index-Translate-35B-A3B',
  llmAuthMode: 'anonymous',
  llmBaseUrl: 'https://index-translate.bilibili.com/v1',
  llmUseCustomModel: false,
  sourceLang: 'ja',
  targetLang: 'zh-CHS',
};

function region(id: string, sourceText = 'おはよう'): TextTranslationRegion {
  return { id, sourceText, translatedText: '' };
}

function reply(content: string, finish_reason = 'stop'): ChatCompletionResponse {
  return { choices: [{ message: { content }, finish_reason }] };
}

function structured(...ids: string[]) {
  return JSON.stringify({ regions: ids.map(id => ({ id, translation: '早安' + id, columns: ['早', '安' + id] })) });
}

function mockTransport() {
  const request = vi.fn<TextTranslationTransport['requestChatCompletion']>();
  return { request, transport: createTextTranslationTransport(request) };
}

describe('Bilibili Index-Translate', () => {
  it.each(['zh-CHS', 'zh-CHT'])('keeps the original %s prompts but excludes tweet context', async targetLang => {
    const { request, transport } = mockTransport();
    // Both translators must make a batch, repair one missing ID, then fall back to plain text.
    for (let i = 0; i < 2; i++) {
      request.mockResolvedValueOnce(reply(structured('a')))
        .mockResolvedValueOnce(reply(structured()))
        .mockResolvedValueOnce(reply('早安'));
    }
    const regions = [region('a'), region('b')];
    await runTranslate(regions, {
      ...config, targetLang, translationContext: { source: 'x_tweet', currentTweetText: 'PRIVATE_TWEET' },
    }, { transport });
    await runTranslate(regions, {
      ...config, targetLang, llmProvider: 'custom', llmAuthMode: 'api_key',
    }, { transport });
    const prompts = request.mock.calls.map(([{ body }]) => [body.messages, body.response_format]);
    expect(prompts).toHaveLength(6);
    expect(prompts.slice(0, 3)).toEqual(prompts.slice(3));
    expect(JSON.stringify(prompts)).not.toContain('PRIVATE_TWEET');
    expect(prompts[0][1]).toEqual({ type: 'json_object' });
    expect(prompts[2][1]).toBeUndefined();
  });

  it('uses the full translation when the model drops words from its columns', async () => {
    const { request, transport } = mockTransport();
    request.mockResolvedValue(reply(structured('a').replace('早安a', '早安，朋友')));
    const { regions } = await runTranslate([region('a')], config, { transport });
    expect(regions[0].translatedText).toBe('早安，朋友');
    expect(regions[0].translatedColumns).toBeUndefined();
  });

  it('batches by Unicode characters without splitting a bubble and preserves layout and order', async () => {
    const { request, transport } = mockTransport();
    request.mockResolvedValueOnce(reply('<think>draft</think>' + structured('b', 'a', 'c')))
      .mockResolvedValueOnce(reply(structured('c')));
    const regions = [region('a', '🎈'.repeat(1499)), region('b', '夜'), region('c', '長'.repeat(1501))];
    const result = await runTranslate(regions, config, { transport });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0].body.messages[1].content).not.toContain('長');
    expect(request.mock.calls[1][0].body.messages[1].content).toContain('長'.repeat(1501));
    expect(result.regions.map(r => r.translatedText)).toEqual(['早安a', '早安b', '早安c']);
    expect(result.regions[0].translatedColumns).toEqual(['早', '安a']);
  });

  it('isolates each batch and only repairs missing or ambiguous IDs', async () => {
    const { request, transport } = mockTransport();
    const ids = Array.from({ length: 13 }, (_, i) => String(i));
    request.mockResolvedValueOnce(reply(structured(...ids.slice(0, 11), '1', '12')))
      .mockResolvedValueOnce(reply(structured('0', '12').replace('早安0', '错误覆盖')))
      .mockResolvedValueOnce(reply(structured('1')))
      .mockResolvedValueOnce(reply(structured('11')));
    const result = await runTranslate(ids.map(id => region(id)), config, { transport });
    expect(result.translationDebug).toMatchObject({ llmBatchHitRegionCount: 11, llmFallbackRequestCount: 2 });
    expect(result.regions.map(r => r.translatedText)).toEqual(ids.map(id => '早安' + id));
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('rejects truncated but parseable JSON and falls back to individual structured requests', async () => {
    const { request, transport } = mockTransport();
    request.mockResolvedValueOnce(reply(structured('a', 'b'), 'length'))
      .mockResolvedValueOnce(reply(structured('a')))
      .mockResolvedValueOnce(reply(structured('b')));
    const result = await runTranslate([region('a'), region('b')], config, { transport });
    expect(result.translationDebug?.llmBatchParseError).toContain('截断');
    expect(result.translationDebug?.llmFallbackRequestCount).toBe(2);
    expect(result.regions[1].translatedColumns).toEqual(['早', '安b']);
  });

  it('does not repeat the same single request or typeset an incomplete fallback', async () => {
    const { request, transport } = mockTransport();
    request.mockResolvedValueOnce(reply('<think>unfinished ' + structured('a')))
      .mockResolvedValueOnce(reply('半句', 'length'));
    await expect(runTranslate([region('a')], config, { transport })).rejects.toThrow('截断');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].body.response_format).toBeUndefined();
  });

  it('keeps empty regions local and strips reasoning from a plain fallback', async () => {
    const { request, transport } = mockTransport();
    request.mockResolvedValueOnce(reply(structured('other')))
      .mockResolvedValueOnce(reply(' <think>draft</think> 早安'));
    const result = await runTranslate([region('a', '  '), region('b')], config, { transport });
    expect(result.regions.map(r => r.translatedText)).toEqual(['', '早安']);
    expect(result.translationDebug).toMatchObject({ llmFallbackRegionCount: 1, llmFallbackRequestCount: 1 });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([412, 429, 503])('propagates HTTP %i without per-bubble retries', async status => {
    const { request, transport } = mockTransport();
    const error = Object.assign(new Error('HTTP ' + status), { status });
    request.mockRejectedValue(error);
    await expect(runTranslate([region('a'), region('b')], config, { transport })).rejects.toBe(error);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stops scheduling groups on cancellation', async () => {
    const { request, transport } = mockTransport();
    const controller = new AbortController();
    request.mockImplementationOnce(async () => {
      controller.abort();
      return reply(structured('a'));
    });
    const regions = [region('a', '長'.repeat(1500)), region('b')];
    await expect(runTranslate(regions, config, { transport, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('keeps other custom models on a single batch', async () => {
    const { request, transport } = mockTransport();
    request.mockResolvedValueOnce(reply(structured('a', 'b')));
    const regions = [region('a', '長'.repeat(1500)), region('b')];
    await runTranslate(regions, { ...config, llmProvider: 'custom', llmAuthMode: 'api_key', llmUseCustomModel: true }, { transport });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
