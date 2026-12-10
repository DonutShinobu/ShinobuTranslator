import type { LlmProvider } from '@shinobu/text-translation';
import { parseRestrictedResourceBaseUrl } from './restrictedResourceUrl';

export const openCodeGoModelsEndpoint = 'https://opencode.ai/inference/go/v1/models';

const openCodeGoBasePaths = new Set([
  '/inference/go/openai/v1',
  '/inference/go/v1',
  '/zen/go/v1',
]);

export type OpenCodeGoModel = {
  id: string;
  name: string;
  trainsOnRequests: boolean;
};

export type OpenCodeGoCatalog = {
  source: 'workspace' | 'public';
  models: OpenCodeGoModel[];
};

export function isOpenCodeGoModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/u.test(value);
}

export function isOpenCodeGoBaseUrl(baseUrl: string): boolean {
  const parsed = parseRestrictedResourceBaseUrl(baseUrl.trim());
  return parsed?.origin === 'https://opencode.ai'
    && openCodeGoBasePaths.has(parsed.pathname.replace(/\/+$/u, ''));
}

export function usesOpenCodeGo({ provider, baseUrl }: { provider: LlmProvider; baseUrl: string }): boolean {
  return provider === 'opencode_go' || (provider === 'custom' && isOpenCodeGoBaseUrl(baseUrl));
}

export function createOpenCodeGoSessionId(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  const suffix = typeof randomUuid === 'function'
    ? randomUuid.call(globalThis.crypto)
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `shinobu-${suffix}`;
}

export function isOpenCodeGoSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^shinobu-[a-z0-9-]{1,80}$/u.test(value);
}
