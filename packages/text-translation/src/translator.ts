import type { DiagnosticLogObserver } from '@shinobu/diagnostics';
import type {
  TextTranslationConfig,
  TextTranslationRegion,
  TextTranslationResult,
  TextTranslationTransport,
  TextTranslator,
  TranslationDebugInfo,
} from './contracts';
import {
  LlmColumnsParseError,
  LlmThinkingConfigError,
  llmTranslate,
  llmTranslateRegions,
} from './translators/llm';
import { indexTranslateBatches } from './translators/indexTranslate';

type LlmRegionRequest = {
  id: string;
  text: string;
  direction: 'h' | 'v';
  targetColumns?: number;
  targetLines?: number;
};

type StructuredTranslationResult = {
  translatedText: string;
  translatedColumns?: string[];
};

function assertTextTranslationProvider(config: TextTranslationConfig): void {
  if (config.llmProvider === 'gemini') {
    throw new Error('Nano Banana 使用端到端译图流程，不支持 OCR 文本翻译流程');
  }
}

function isTweetContextLengthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    /\bHTTP\s*413\b/iu.test(message)
    || /context[_\s-]*(?:length|window)/iu.test(message)
    || /(?:prompt|request|payload)(?:\s+entity)?\s+(?:is\s+)?too\s+large/iu.test(message)
    || /prompt\s+(?:is\s+)?too\s+long/iu.test(message)
    || /too\s+many\s+(?:input\s+)?tokens?/iu.test(message)
    || /(?:input|prompt).{0,40}tokens?.{0,40}(?:exceed|limit|maximum)/iu.test(message)
    || /上下文(?:长度|窗口).*(?:超|限制|过长|最大)/u.test(message)
    || /(?:输入|提示词|请求).*(?:token|令牌).*(?:超|过多|限制)/iu.test(message)
  );
}

function buildLlmRegionRequest(region: TextTranslationRegion): LlmRegionRequest {
  const direction = region.direction ?? 'h';
  return {
    id: region.id,
    text: region.sourceText,
    direction,
    targetColumns: direction === 'v' ? Math.max(1, region.originalLineCount ?? 1) : undefined,
    targetLines: direction === 'h' ? Math.max(1, region.originalLineCount ?? 1) : undefined,
  };
}

export type RunTranslateOptions = {
  signal?: AbortSignal;
  transport?: TextTranslationTransport;
  observer?: DiagnosticLogObserver;
};

function hasPipelineFailure(error: unknown): boolean {
  return error !== null
    && typeof error === 'object'
    && 'failure' in error
    && error.failure !== null
    && typeof error.failure === 'object'
    && 'code' in error.failure;
}

async function translateOne(
  text: string,
  config: TextTranslationConfig,
  options: RunTranslateOptions,
): Promise<string> {
  if (!text.trim()) {
    return '';
  }

  if (config.translator === 'google_web') {
    if (!options.transport) {
      throw new Error('未配置文本翻译 transport');
    }
    return options.transport.translatePlain({
      text,
      from: config.sourceLang,
      to: config.targetLang,
      signal: options.signal,
    });
  }

  assertTextTranslationProvider(config);

  return llmTranslate({
    provider: config.llmProvider,
    authMode: config.llmAuthMode,
    baseUrl: config.llmBaseUrl,
    model: config.llmModel,
    useCustomModel: config.llmUseCustomModel === true,
    thinkingLevel: config.llmUseCustomModel ? undefined : config.llmThinkingLevel,
    from: config.sourceLang,
    to: config.targetLang,
    text,
    translationContext: config.translationContext,
    diagnosticRunId: config.diagnosticRunId,
    observer: options.observer,
    signal: options.signal,
    transport: options.transport,
  });
}

async function translateStructured(
  regions: readonly TextTranslationRegion[],
  config: TextTranslationConfig,
  options: RunTranslateOptions,
) {
  return llmTranslateRegions({
    provider: config.llmProvider,
    authMode: config.llmAuthMode,
    baseUrl: config.llmBaseUrl,
    model: config.llmModel,
    useCustomModel: config.llmUseCustomModel === true,
    thinkingLevel: config.llmUseCustomModel ? undefined : config.llmThinkingLevel,
    from: config.sourceLang,
    to: config.targetLang,
    regions: regions.map(buildLlmRegionRequest),
    translationContext: config.translationContext,
    diagnosticRunId: config.diagnosticRunId,
    observer: options.observer,
    signal: options.signal,
    transport: options.transport,
  });
}

export async function runTranslate<T extends TextTranslationRegion>(
  regions: readonly T[],
  config: TextTranslationConfig,
  options: RunTranslateOptions = {},
): Promise<TextTranslationResult<T>> {
  if (regions.length === 0) {
    return {
      regions: [],
      translationDebug: null,
    };
  }

  if (config.translator === 'llm') {
    assertTextTranslationProvider(config);

    const indexTranslate = config.llmProvider === 'bilibili';
    let activeConfig = indexTranslate ? { ...config, translationContext: undefined } : config;
    const batchSignal = indexTranslate ? options.signal : undefined;
    let tweetContextLengthFallback = false;
    const runLlmRequest = async <T>(
      request: (requestConfig: TextTranslationConfig) => Promise<T>,
    ): Promise<T> => {
      batchSignal?.throwIfAborted();
      let result: T;
      try {
        result = await request(activeConfig);
      } catch (error) {
        batchSignal?.throwIfAborted();
        if (
          !tweetContextLengthFallback
          && activeConfig.translationContext
          && isTweetContextLengthError(error)
        ) {
          activeConfig = {
            ...activeConfig,
            translationContext: undefined,
          };
          tweetContextLengthFallback = true;
          result = await request(activeConfig);
        } else {
          throw error;
        }
      }
      batchSignal?.throwIfAborted();
      return result;
    };

    const batched = new Map<string, StructuredTranslationResult>();
    const batches = indexTranslate ? indexTranslateBatches(regions) : [regions];
    const singleRequests = new Set<string>();
    const rawResponses: string[] = [];
    const translationDebug: TranslationDebugInfo = {
      llmBatchRequestedRegionCount: regions.length,
      llmBatchFailed: false,
    };
    // Only malformed model output benefits from splitting Index-Translate requests.
    // In particular, do not fan out a rate limit or network error across all bubbles.
    const canFallback = (error: unknown) => indexTranslate
      ? error instanceof LlmColumnsParseError
      : !(error instanceof LlmThinkingConfigError || hasPipelineFailure(error));
    for (const batch of batches) {
      if (indexTranslate && batch.length === 1) singleRequests.add(batch[0].id);
      try {
        const result = await runLlmRequest(requestConfig => translateStructured(batch, requestConfig, options));
        for (const [id, translation] of result.byId) batched.set(id, translation);
        rawResponses.push(result.rawContent);
      } catch (error) {
        if (!canFallback(error)) throw error;
        translationDebug.llmBatchFailed = true;
        translationDebug.llmBatchError = error instanceof Error ? error.message : String(error);
        if (error instanceof LlmColumnsParseError) {
          rawResponses.push(error.rawContent);
          translationDebug.llmBatchParseError = error.message;
        }
      }
    }
    if (rawResponses.length) translationDebug.llmBatchRawResponse = rawResponses.join('\n');

    const next: T[] = [];
    let llmBatchHitRegionCount = 0;
    let llmFallbackRegionCount = 0;
    let llmFallbackRequestCount = 0;
    for (const region of regions) {
      if (indexTranslate && !region.sourceText.trim()) {
        next.push({ ...region, translatedText: '', translatedColumns: undefined });
        continue;
      }
      const result = batched.get(region.id);
      if (result?.translatedText) {
        llmBatchHitRegionCount += 1;
        next.push({
          ...region,
          translatedText: result.translatedText,
          translatedColumns: result.translatedColumns,
        });
        continue;
      }

      llmFallbackRegionCount += 1;
      if (region.sourceText.trim() && !singleRequests.has(region.id)) {
        llmFallbackRequestCount += 1;
        try {
          const single = await runLlmRequest(
            (requestConfig) => translateStructured([region], requestConfig, options),
          );
          const translated = single.byId.get(region.id);
          if (translated?.translatedText) {
            next.push({ ...region, ...translated });
            continue;
          }
        } catch (error) {
          if (!canFallback(error)) throw error;
        }
      }
      if (region.sourceText.trim()) llmFallbackRequestCount += 1;
      const translatedText = await runLlmRequest(
        (requestConfig) => translateOne(region.sourceText, requestConfig, options),
      );
      next.push({ ...region, translatedText, translatedColumns: undefined });
    }
    translationDebug.llmBatchHitRegionCount = llmBatchHitRegionCount;
    translationDebug.llmFallbackRegionCount = llmFallbackRegionCount;
    translationDebug.llmFallbackRequestCount = llmFallbackRequestCount;
    translationDebug.llmFallbackUsed = llmFallbackRegionCount > 0;
    if (tweetContextLengthFallback) {
      translationDebug.tweetContextLengthFallback = true;
    }
    return {
      regions: next,
      translationDebug,
    };
  }

  const next: T[] = [];
  for (const region of regions) {
    const translatedText = await translateOne(region.sourceText, config, options);
    next.push({ ...region, translatedText });
  }
  return {
    regions: next,
    translationDebug: null,
  };
}

export function createTextTranslator(dependencies: {
  transport: TextTranslationTransport;
  observer?: DiagnosticLogObserver;
}): TextTranslator {
  return Object.freeze({
    translateRegions<T extends TextTranslationRegion>(
      request: {
        regions: readonly T[];
        config: TextTranslationConfig;
        signal?: AbortSignal;
      },
    ): Promise<TextTranslationResult<T>> {
      return runTranslate(request.regions, request.config, {
        signal: request.signal,
        transport: dependencies.transport,
        observer: dependencies.observer,
      });
    },
  });
}
