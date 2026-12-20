import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { registry } = vi.hoisted(() => ({
  registry: {} as Record<string, { levels: string[]; defaultLevel: string }>,
}));

vi.mock('@shinobu/text-translation', () => ({ llmThinkingCapabilityRegistry: registry }));

const originalExitCode = process.exitCode;
const proKey = 'doubao/doubao-seed-2-1-pro-260915';
const liteKey = 'doubao/doubao-seed-2-1-lite-260915';

beforeEach(() => {
  vi.resetModules();
  process.exitCode = 0;
  for (const key of Object.keys(registry)) delete registry[key];
  for (const key of [proKey, liteKey]) {
    registry[key] = { levels: ['off', 'low', 'medium', 'high'], defaultLevel: 'off' };
  }
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  process.exitCode = originalExitCode;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LLM thinking capability drift', () => {
  it.each([false, true])('checks Kimi K3.1 Pro effort data and detects drift (%s)', async (drift) => {
    const key = 'kimi/kimi-k3.1-pro';
    registry[key] = { levels: ['low', 'high', 'max'], defaultLevel: 'max' };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      moonshotai: {
        models: {
          'kimi-k3.1-pro': {
            reasoning_options: [{ type: 'effort', values: drift ? ['low'] : ['low', 'high', 'max'] }],
          },
        },
      },
    })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(drift ? 1 : 0);
    if (drift) expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`${key}: reasoning_options 已变化`));
    else expect(console.error).not.toHaveBeenCalled();
  });

  it('uses the official snapshot only for the two missing Doubao IDs', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ volcengine: { models: {} } })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(0);
    expect(console.warn).toHaveBeenCalledTimes(2);
    for (const key of [proKey, liteKey]) {
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(key));
    }
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('https://docs.volcengine.com/docs/ark/deep-thinking?lang=en'));
    expect(console.error).not.toHaveBeenCalled();
  });

  it('prefers remote data and fails when it conflicts with the official snapshot', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      volcengine: {
        models: {
          'doubao-seed-2-1-pro-260915': {
            reasoning_options: [{ type: 'effort', values: ['low'] }],
          },
        },
      },
    })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(1);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(liteKey));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`${proKey}: reasoning_options 已变化`));
  });

  it.each([
    ['canonical', ['none', 'low', 'medium', 'high'], false],
    ['aliases and reordering', ['max', 'medium', 'minimal', 'xhigh', 'low', 'high'], false],
    ['missing medium', ['none', 'low', 'high'], true],
    ['unknown effort', ['none', 'low', 'medium', 'high', 'ultra'], true],
  ] as const)('compares Seed 2.1 efforts: %s', async (_label, values, drift) => {
    const keys = [
      proKey,
      liteKey,
      'doubao/doubao-seed-2-1-turbo-260628',
    ];
    for (const key of keys) registry[key] = registry[proKey];
    const models = Object.fromEntries(keys.map((key) => [
      key.split('/')[1],
      { reasoning_options: [{ type: 'effort', values }] },
    ]));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ volcengine: { models } })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(drift ? 1 : 0);
    expect(console.warn).not.toHaveBeenCalled();
    if (drift) {
      for (const key of keys) {
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`${key}: reasoning_options 已变化`));
      }
    } else {
      expect(console.error).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['canonical', ['none', 'low', 'high', 'max'], false],
    ['documented aliases', ['xhigh', 'medium', 'minimal', 'low', 'ultra'], false],
    ['missing max', ['none', 'low', 'medium', 'high'], true],
    ['missing high', ['none', 'low', 'max'], true],
    ['unknown effort', ['none', 'low', 'high', 'max', 'other'], true],
  ] as const)('compares Seed-Evolving and Seed 2.2 efforts: %s', async (_label, values, drift) => {
    const ids = ['doubao-seed-evolving', 'doubao-seed-2-2-turbo-261215'];
    const models = Object.fromEntries(ids.map((id) => {
      registry[`doubao/${id}`] = { levels: ['off', 'low', 'high', 'max'], defaultLevel: 'off' };
      return [id, { reasoning_options: [{ type: 'effort', values }] }];
    }));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ volcengine: { models } })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(drift ? 1 : 0);
    if (drift) {
      for (const id of ids) {
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`doubao/${id}: reasoning_options 已变化`));
      }
    } else {
      expect(console.error).not.toHaveBeenCalled();
    }
  });

  it('does not apply effort aliases to undocumented Doubao models', async () => {
    const key = 'doubao/doubao-unknown';
    registry[key] = registry[proKey];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      volcengine: {
        models: {
          'doubao-unknown': {
            reasoning_options: [{ type: 'effort', values: ['minimal', 'low', 'medium', 'high'] }],
          },
        },
      },
    })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`${key}: reasoning_options 已变化`));
  });

  it('still fails for every other missing model', async () => {
    registry['doubao/doubao-unknown'] = registry[proKey];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ volcengine: { models: {} } })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(1);
    expect(console.warn).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('doubao/doubao-unknown: models.dev 缺少对应模型'));
  });

  it.each([false, true])('checks MiniMax Flash effort data and detects drift (%s)', async (drift) => {
    const key = 'minimax/MiniMax-M3.1-Flash';
    registry[key] = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], defaultLevel: 'max' };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      minimax: {
        models: {
          'MiniMax-M3.1-Flash': {
            reasoning_options: [{ type: 'effort', values: drift ? ['low'] : ['low', 'medium', 'high', 'xhigh', 'max'] }],
          },
        },
      },
    })));

    await import('../../scripts/check-llm-thinking-capability-drift');

    expect(process.exitCode).toBe(drift ? 1 : 0);
    if (drift) expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`${key}: reasoning_options 已变化`));
    else expect(console.error).not.toHaveBeenCalled();
  });
});
