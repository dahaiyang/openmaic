/**
 * The boot's verdict on `HOST_ACCOUNTS_ENABLED`: a value it does not recognise
 * stops the process instead of reading as "account mode off", which — with no
 * ACCESS_CODE in an account deployment — would serve the library to everybody.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// register() starts the background workers. Real ones keep polling the database
// after this file's tests end (mirrors tests/server/access-code-startup.test.ts).
vi.mock('@/lib/server/pbl-v3/lifecycle-schedule', () => ({ startLearningLifecycle: vi.fn() }));
vi.mock('@/lib/server/pbl-v3/execution-watchdog', () => ({
  startTeachingExecutionWatchdog: vi.fn(),
}));
vi.mock('@/lib/server/sandbox/checkpoint-collector', () => ({ startCheckpointCollector: vi.fn() }));
vi.mock('@/lib/server/generation/run/runner', () => ({
  startGenerationRunner: () => ({ workerId: 'test', wake: () => {}, stop: async () => {} }),
}));
vi.mock('@/lib/server/materials/extraction', () => ({
  startOwnerMaterialExtractor: () => ({ workerId: 'test', wake: () => {}, stop: async () => {} }),
}));
vi.mock('@/lib/server/legacy-classroom-import', () => ({
  startLegacyClassroomImport: () => ({ stop: async () => {} }),
}));
vi.mock('@/lib/persistence/asset-quota', () => ({ resolveAssetQuotaBytes: vi.fn() }));
vi.mock('@/lib/persistence/asset-pending-ttl', () => ({ resolveAssetPendingTtlMs: vi.fn() }));
vi.mock('@/lib/persistence/schema-boot-check', () => ({
  startSchemaBootCheck: vi.fn(),
  startRuntimeSchemaMonitor: vi.fn(),
}));
vi.mock('@/lib/persistence/asset-collector-schedule', () => ({
  startAssetCollectorSchedule: vi.fn(),
}));
vi.mock('@/lib/server/config-validation', () => ({ validateServerConfig: vi.fn() }));
vi.mock('@/lib/server/model-config/runtime', () => ({ deploymentConfig: vi.fn() }));
vi.mock('@/lib/server/instance-secret-check', () => ({ warnAboutInstanceSecret: vi.fn() }));
vi.mock('@/lib/config/feature-flags', () => ({
  isAgentRuntimeConfigured: () => false,
  isServerPersistenceConfigured: () => false,
}));
// An account boot creates its table; this file is about the switch, not the store.
vi.mock('@/lib/server/accounts/store', () => ({ ensureAccountsSchema: vi.fn(async () => {}) }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('LOG_LEVEL', 'warn');
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('ACCESS_CODE', 'long-random-code-for-test');
  vi.stubEnv('DATABASE_URL', 'postgres://accounts-boot-test/openmaic');
  vi.stubEnv('OWNER_SINGLE_USER', 'false');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(process, 'once').mockReturnValue(process);
  // The boot exits the process on a refused configuration and rethrows only
  // where the exit is stubbed, which is what lets the throw be asserted here.
  vi.spyOn(process.stderr, 'write').mockImplementation(((
    _chunk: string | Uint8Array,
    callback?: () => void,
  ) => {
    // The boot waits for stderr to flush before exiting; a pipe that never
    // reports back would hang it.
    callback?.();
    return true;
  }) as never);
  vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('account mode at boot', () => {
  it('refuses to start on a value the switch would silently read as off', async () => {
    vi.stubEnv('HOST_ACCOUNTS_ENABLED', 'yes');
    const { register } = await import('@/instrumentation');

    await expect(register()).rejects.toThrow(/HOST_ACCOUNTS_ENABLED/);
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  // Owner authentication may only be configured once per process, so exactly
  // one case below boots with account mode on; the rest boot with it off.
  it('starts on the values that turn the switch off', async () => {
    for (const raw of ['0', 'false', '']) {
      vi.resetModules();
      vi.stubEnv('HOST_ACCOUNTS_ENABLED', raw);
      const { register } = await import('@/instrumentation');

      await expect(register(), raw).resolves.toBeUndefined();
    }
  });

  it('warns when neither sign-in gate is configured', async () => {
    vi.stubEnv('HOST_ACCOUNTS_ENABLED', '0');
    vi.stubEnv('ACCESS_CODE', '');
    const { register } = await import('@/instrumentation');

    await register();

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('Neither HOST_ACCOUNTS_ENABLED nor ACCESS_CODE is set'),
    );
  });

  it('starts with account mode on, and does not warn about a missing gate', async () => {
    vi.stubEnv('HOST_ACCOUNTS_ENABLED', '1');
    vi.stubEnv('ACCESS_CODE', '');
    const { register } = await import('@/instrumentation');

    await expect(register()).resolves.toBeUndefined();

    expect(console.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Neither HOST_ACCOUNTS_ENABLED nor ACCESS_CODE is set'),
    );
  });
});
