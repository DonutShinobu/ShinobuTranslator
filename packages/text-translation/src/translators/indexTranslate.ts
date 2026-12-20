import type { ChatCompletionResponse, TextTranslationRegion } from '../contracts';

// Soft limits on OCR input, not on the JSON prompt. Keep a single long bubble intact.
const MAX_REGIONS = 12;
const MAX_SOURCE_CHARACTERS = 1500;

export function* indexTranslateBatches(
  regions: readonly TextTranslationRegion[],
): Generator<TextTranslationRegion[]> {
  let batch: TextTranslationRegion[] = [];
  let characters = 0;
  for (const region of regions) {
    if (!region.sourceText.trim()) continue;
    const size = Array.from(region.sourceText).length;
    if (batch.length && (batch.length >= MAX_REGIONS || characters + size > MAX_SOURCE_CHARACTERS)) {
      yield batch;
      batch = [];
      characters = 0;
    }
    batch.push(region);
    characters += size;
  }
  if (batch.length) yield batch;
}

export function readIndexTranslation(response: ChatCompletionResponse): string {
  const choice = response.choices?.[0];
  if (choice?.finish_reason === 'length') {
    throw new Error('Index-Translate 返回的译文被截断');
  }
  const content = choice?.message?.content;
  if (typeof content !== 'string') throw new Error('Index-Translate 未返回译文');
  // Only discard leading reasoning. Never silently remove text inside a translation.
  const result = content.replace(/^(?:\s*<think>[\s\S]*?<\/think>)+/iu, '').trim();
  if (!result || /<\/?think>/iu.test(result)) {
    throw new Error('Index-Translate 未返回完整译文');
  }
  return result;
}
