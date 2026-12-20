import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createExtensionControlModule,
  CredentialDisclosureDeniedError,
  ProviderAccessRequiredError,
} from '../../apps/extension/src/background/extensionControl/extensionControl';
import { createProviderAccessModule } from '../../apps/extension/src/background/extensionControl/providerAccess';
import { createExtensionSettingsRepository } from '../../apps/extension/src/background/extensionControl/settingsRepository';
import { createTranslationConfigurationModule } from '../../apps/extension/src/background/extensionControl/translationConfiguration';
import { defaultExtensionSettings, type ExtensionSettings } from '../../apps/extension/src/shared/config';

function createModule(initialSettings: ExtensionSettings, authenticated = false) {
  let settings = initialSettings;
  let revision = 1;
  const repository = createExtensionSettingsRepository({
    readState: async () => ({ settings, revision }),
    writeState: async (next) => {
      settings = next.settings;
      revision = next.revision;
    },
  });
  const configuration = createTranslationConfigurationModule(repository);
  const access = createProviderAccessModule(repository, {
    openAi: {
      status: async () => ({ authenticated }),
      login: async () => ({ authenticated: false, pending: true }),
      logout: async () => ({ authenticated: false }),
    },
    gemini: {
      status: async () => ({ authenticated }),
      login: async () => ({ authenticated: false, pending: true }),
    },
  });
  return createExtensionControlModule(configuration, access);
}

afterEach(() => vi.unstubAllGlobals());

describe('ExtensionControlModule', () => {
  it('prepares Bilibili without an API key, browser login or an image filter', async () => {
    const module = createModule({
      ...defaultExtensionSettings, translator: 'llm', llmProvider: 'bilibili', enableLlmOcrFilter: true,
    });
    await expect(module.handle({ kind: 'prepare-execution' })).resolves.toMatchObject({
      snapshot: { kind: 'local-pipeline', pipelineConfig: {
        llmAuthMode: 'anonymous', llmProvider: 'bilibili', llmOcrFilter: false,
      } },
    });
  });

  it('loads the Go workspace catalog once for concurrent authorized requests and filters non-text models', async () => {
    const permissionsContains = vi.fn((_request: unknown, callback: (result: boolean) => void) => callback(true));
    vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn() }, permissions: { contains: permissionsContains } });
    const textModalities = { input: ['text', 'image/png'], output: ['text'] };
    const fetchMock = vi.fn(async () => Response.json({
      data: [
        { id: 'grok-chat', name: 'Grok Chat', type: 'chat', modalities: textModalities, api: { responses: {} } },
        { id: 'training-chat', type: 'chat', modalities: textModalities, go: { training: true } },
        { id: 'sample-decision', type: 'decision', modalities: textModalities },
        { id: 'text-embed', type: 'embedding', modalities: textModalities },
        { id: 'image-chat', type: 'chat', modalities: { input: ['text'], output: ['image/png'] } },
      ],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const module = createModule({
      ...defaultExtensionSettings,
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        opencode_go: { ...defaultExtensionSettings.llmProfiles.opencode_go, apiKey: 'oc_sk_catalog_test' },
      },
    });
    const command = { kind: 'load-opencode-go-catalog' as const };
    await expect(module.handle(command)).rejects.toBeInstanceOf(CredentialDisclosureDeniedError);
    expect(fetchMock).not.toHaveBeenCalled();

    const first = module.handle(command, { canRevealApiKeys: true });
    const second = module.handle(command, { canRevealApiKeys: true });
    const expected = {
      kind: 'opencode-go-catalog',
      catalog: {
        source: 'workspace',
        models: [
          { id: 'grok-chat', name: 'Grok Chat', trainsOnRequests: false },
          { id: 'training-chat', name: 'training-chat', trainsOnRequests: true },
        ],
      },
    };
    await expect(Promise.all([first, second])).resolves.toEqual([expected, expected]);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://opencode.ai/inference/go/v1/models',
      expect.objectContaining({
        headers: { Authorization: 'Bearer oc_sk_catalog_test' },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      }),
    );
  });

  it('keeps an incomplete public response distinguishable from an empty catalog and can refresh', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'metadata-unavailable' }] }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const module = createModule(defaultExtensionSettings);
    const command = { kind: 'load-opencode-go-catalog' as const };
    await expect(module.handle(command, { canRevealApiKeys: true })).rejects.toThrow('完整的模型能力信息');
    await expect(module.handle(command, { canRevealApiKeys: true })).resolves.toEqual({
      kind: 'opencode-go-catalog',
      catalog: { source: 'public', models: [] },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.headers).toBeUndefined();
  });

  it('returns the initial configuration without waiting for provider status probes', async () => {
    vi.useFakeTimers();
    try {
      const repository = createExtensionSettingsRepository({
        readState: async () => ({ settings: defaultExtensionSettings, revision: 1 }),
        writeState: async () => undefined,
      });
      const configuration = createTranslationConfigurationModule(repository);
      const delayedStatus = vi.fn(() => new Promise<{ authenticated: boolean }>((resolve) => {
        setTimeout(() => resolve({ authenticated: false }), 200);
      }));
      const access = createProviderAccessModule(repository, {
        openAi: {
          status: delayedStatus,
          login: delayedStatus,
          logout: delayedStatus,
        },
        gemini: {
          status: delayedStatus,
          login: delayedStatus,
        },
      });
      const module = createExtensionControlModule(configuration, access);
      let settled = false;
      const initialRead = module.handle({ kind: 'read' }).then((result) => {
        settled = true;
        return result;
      });

      await vi.advanceTimersByTimeAsync(1);
      const settledBeforeProviderStatus = settled;
      await vi.advanceTimersByTimeAsync(199);
      await initialRead;

      expect(settledBeforeProviderStatus).toBe(true);
      expect(delayedStatus).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('blocks a prepared execution when the selected authorization is unavailable', async () => {
    const settings: ExtensionSettings = {
      ...defaultExtensionSettings,
      translator: 'llm',
      llmProvider: 'openai',
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        openai: {
          ...defaultExtensionSettings.llmProfiles.openai,
          authMode: 'openai_oauth',
        },
      },
    };
    const module = createModule(settings);

    await expect(module.handle({ kind: 'prepare-execution' }))
      .rejects.toBeInstanceOf(ProviderAccessRequiredError);
  });

  it('refreshes only the authorization target required by an execution', async () => {
    const settings: ExtensionSettings = {
      ...defaultExtensionSettings,
      translator: 'llm',
      llmProvider: 'openai',
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        openai: {
          ...defaultExtensionSettings.llmProfiles.openai,
          authMode: 'openai_oauth',
        },
      },
    };
    const repository = createExtensionSettingsRepository({
      readState: async () => ({ settings, revision: 1 }),
      writeState: async () => undefined,
    });
    const configuration = createTranslationConfigurationModule(repository);
    const openAiStatus = vi.fn(async () => ({ authenticated: true }));
    const geminiStatus = vi.fn(async () => ({ authenticated: true }));
    const access = createProviderAccessModule(repository, {
      openAi: {
        status: openAiStatus,
        login: async () => ({ authenticated: false, pending: true }),
        logout: async () => ({ authenticated: false }),
      },
      gemini: {
        status: geminiStatus,
        login: async () => ({ authenticated: false, pending: true }),
      },
    });
    const module = createExtensionControlModule(configuration, access);

    await expect(module.handle({ kind: 'prepare-execution' })).resolves.toMatchObject({
      kind: 'execution-snapshot',
    });
    expect(openAiStatus).toHaveBeenCalledOnce();
    expect(geminiStatus).not.toHaveBeenCalled();
  });

  it('returns an execution snapshot without credential material', async () => {
    const settings: ExtensionSettings = {
      ...defaultExtensionSettings,
      translator: 'llm',
      enableLlmOcrFilter: true,
      llmProvider: 'deepseek',
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        deepseek: {
          ...defaultExtensionSettings.llmProfiles.deepseek,
          apiKey: 'never-project-this-secret',
        },
      },
    };
    const module = createModule(settings);

    const result = await module.handle({ kind: 'prepare-execution' });

    expect(result).toMatchObject({
      kind: 'execution-snapshot',
      snapshot: { kind: 'local-pipeline', revision: 1, pipelineConfig: { llmOcrFilter: true } },
    });
    expect(JSON.stringify(result)).not.toContain('never-project-this-secret');
  });

  it('reveals an API key only through an explicitly authorized capability', async () => {
    const settings: ExtensionSettings = {
      ...defaultExtensionSettings,
      llmProfiles: {
        ...defaultExtensionSettings.llmProfiles,
        deepseek: {
          ...defaultExtensionSettings.llmProfiles.deepseek,
          apiKey: 'popup-visible-secret',
        },
      },
    };
    const module = createModule(settings);
    const command = { kind: 'reveal-api-key' as const, provider: 'deepseek' as const };

    await expect(module.handle(command, { canRevealApiKeys: false }))
      .rejects.toBeInstanceOf(CredentialDisclosureDeniedError);
    await expect(module.handle(command, { canRevealApiKeys: true })).resolves.toEqual({
      kind: 'api-key-disclosure',
      provider: 'deepseek',
      apiKey: 'popup-visible-secret',
    });
  });

  it('does not let a failed projection observer invalidate a committed command', async () => {
    const module = createModule(defaultExtensionSettings);
    const failedObserver = vi.fn(() => {
      throw new Error('disconnected projection port');
    });
    module.subscribe(failedObserver);

    await expect(module.handle({
      kind: 'update-interface-preferences',
      preferences: { showElapsedTime: true },
    })).resolves.toMatchObject({
      kind: 'control-projection',
      projection: {
        settings: { showElapsedTime: true },
      },
    });

    await module.handle({
      kind: 'update-interface-preferences',
      preferences: { showElapsedTime: false },
    });
    expect(failedObserver).toHaveBeenCalledOnce();
  });
});
