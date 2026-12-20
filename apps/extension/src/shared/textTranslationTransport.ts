import {
  createTextTranslationTransport,
  TextTranslationTransportError,
  type ChatCompletionResponse,
  type TextTranslationTransport,
} from '@shinobu/text-translation';
import { TranslationExecutionError } from '@shinobu/translator-core';
import {
  sendRuntimeMessage,
  type RuntimeMessage,
  type RuntimeResponse,
} from './messages';

import { createOpenCodeGoSessionId, usesOpenCodeGo } from './openCodeGo';

export type RuntimeMessageSender = (
  message: RuntimeMessage,
) => Promise<RuntimeResponse>;

export function createMessageTextTranslationTransport(
  sendMessage: RuntimeMessageSender,
): TextTranslationTransport {
  const openCodeGoSessions = new WeakMap<AbortSignal, string>();
  return createTextTranslationTransport(async (request) => {
    let openCodeGoSessionId: string | undefined;
    if (usesOpenCodeGo(request.proxyConfig)) {
      openCodeGoSessionId = request.signal ? openCodeGoSessions.get(request.signal) : undefined;
      if (!openCodeGoSessionId) {
        openCodeGoSessionId = createOpenCodeGoSessionId();
        if (request.signal) openCodeGoSessions.set(request.signal, openCodeGoSessionId);
      }
    }
    const response = await sendMessage({
      type: 'mt:llm-chat-completions',
      body: request.body,
      proxyConfig: request.proxyConfig,
      diagnosticRunId: request.diagnosticRunId,
      ...(openCodeGoSessionId ? { openCodeGoSessionId } : {}),
    });
    if (!response.ok || response.type !== 'mt:llm-chat-completions') {
      // The pipeline retries the entire page and caps its automatic delay. Do
      // not replay completed batches or shorten the server's waiting period.
      if (!response.ok && request.proxyConfig.provider === 'bilibili') {
        const { errorCode, status, retryAfterMs } = response;
        const messageKey = errorCode === 'bilibili_rule_failed' ? 'pipeline.failure.bilibiliRule'
          : errorCode === 'bilibili_incomplete' ? 'pipeline.failure.bilibiliIncomplete'
          : status === 412 ? 'pipeline.failure.bilibiliRejected'
          : status === 429 || retryAfterMs ? 'pipeline.failure.bilibiliWait'
          : errorCode === 'bilibili_timeout' || status === 504 || status === 408 ? 'pipeline.failure.bilibiliTimeout'
          : 'pipeline.failure.bilibiliUnavailable';
        throw new TranslationExecutionError({
          code: 'BILIBILI_REQUEST_FAILED', stage: 'translate', scope: 'runtime',
          retryable: false, messageKey, diagnostics: { status, retryAfterMs },
        });
      }
      throw new TextTranslationTransportError(
        response.ok ? 'LLM 翻译请求失败' : response.error,
        {
          code: !response.ok ? response.errorCode : undefined,
          status: !response.ok ? response.status : undefined,
          retryAfterMs: !response.ok ? response.retryAfterMs : undefined,
          retryable: !response.ok ? response.retryable : undefined,
        },
      );
    }
    return response.data as ChatCompletionResponse;
  });
}

export const extensionTextTranslationTransport =
  createMessageTextTranslationTransport(sendRuntimeMessage);
