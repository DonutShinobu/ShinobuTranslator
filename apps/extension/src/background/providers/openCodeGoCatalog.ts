import {
  AUTHENTICATION_INFO_PERMISSION,
  createExtensionPermissions,
} from '../../shared/extensionPermissions';
import {
  isOpenCodeGoModelId,
  openCodeGoModelsEndpoint,
  type OpenCodeGoCatalog,
  type OpenCodeGoModel,
} from '../../shared/openCodeGo';

const inFlight = new Map<string, Promise<OpenCodeGoCatalog>>();

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function parseModels(value: unknown): OpenCodeGoModel[] {
  const catalog = asRecord(value);
  if (!catalog || !Array.isArray(catalog.data)) {
    throw new Error('OpenCode Go 返回的模型列表格式无效');
  }

  const models = new Map<string, OpenCodeGoModel>();
  let hasIncompleteMetadata = false;
  for (const value of catalog.data) {
    const record = asRecord(value);
    if (!record || !isOpenCodeGoModelId(record.id)) continue;
    const modalities = asRecord(record.modalities);
    if (record.type === undefined || (record.type === 'chat' && (
      !Array.isArray(modalities?.input) || !Array.isArray(modalities?.output)
    ))) {
      hasIncompleteMetadata = true;
      continue;
    }
    if (record.type !== 'chat'
      || !Array.isArray(modalities?.input) || !modalities.input.includes('text')
      || !Array.isArray(modalities?.output) || !modalities.output.includes('text')) continue;

    const name = typeof record.name === 'string' ? record.name.trim().slice(0, 160) : '';
    models.set(record.id, {
      id: record.id,
      name: name || record.id,
      trainsOnRequests: asRecord(record.go)?.training === true,
    });
  }

  if (hasIncompleteMetadata) {
    throw new Error('OpenCode Go 暂未返回完整的模型能力信息，请稍后刷新');
  }
  return [...models.values()];
}

async function fetchCatalog(apiKey: string): Promise<OpenCodeGoCatalog> {
  if (apiKey) await createExtensionPermissions().assertGranted(AUTHENTICATION_INFO_PERMISSION);
  let response: Response;
  try {
    response = await fetch(openCodeGoModelsEndpoint, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    });
  } catch {
    throw new Error('无法连接 OpenCode Go 模型目录，请稍后刷新');
  }

  if (response.status === 401) throw new Error('OpenCode Go API Key 无效或已过期');
  if (response.status === 403) throw new Error('OpenCode Go API Key 无权读取模型列表，请检查 Models Read 权限');
  if (response.status === 429) throw new Error('OpenCode Go 模型目录请求过多，请稍后刷新');
  if (!response.ok) throw new Error(`OpenCode Go 模型目录请求失败 (HTTP ${response.status})`);

  const value = await response.json().catch(() => {
    throw new Error('OpenCode Go 返回的模型列表格式无效');
  });
  return { source: apiKey ? 'workspace' : 'public', models: parseModels(value) };
}

export function loadOpenCodeGoCatalog(apiKey: string): Promise<OpenCodeGoCatalog> {
  const existing = inFlight.get(apiKey);
  if (existing) return existing;
  const request = fetchCatalog(apiKey).finally(() => inFlight.delete(apiKey));
  inFlight.set(apiKey, request);
  return request;
}
