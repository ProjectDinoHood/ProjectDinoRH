import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  close: vi.fn(() => Promise.resolve()),
  error: vi.fn(),
  listen: vi.fn(() => Promise.reject(new Error('private startup detail')))
}));

vi.mock('@project-dino/config', () => ({
  readServerConfig: () => ({ HOST: '127.0.0.1', PORT: 3000 })
}));

vi.mock('./runtime.js', () => ({
  createApiRuntime: () => ({
    close: mocks.close,
    listen: mocks.listen,
    log: { error: mocks.error }
  })
}));

describe('API server startup', () => {
  const originalExitCode = process.exitCode;

  afterEach(() => {
    process.exitCode = originalExitCode;
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('logs bounded metadata, closes the app, and sets a failing exit code', async () => {
    await import('./server.js');

    expect(mocks.error).toHaveBeenCalledWith(
      { errorType: 'Error' },
      'API server startup failed.'
    );
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain(
      'private startup detail'
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(process.exitCode).toBe(1);
  });

  it('uses UnknownError metadata for a non-Error startup failure', async () => {
    mocks.listen.mockRejectedValueOnce(null);

    await import('./server.js');

    expect(mocks.error).toHaveBeenCalledWith(
      { errorType: 'UnknownError' },
      'API server startup failed.'
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(process.exitCode).toBe(1);
  });
});
