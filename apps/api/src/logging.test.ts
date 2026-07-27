import { describe, expect, it } from 'vitest';
import { createLoggerOptions, REDACT_PATHS } from './logging.js';

describe('API logging', () => {
  it('redacts complete request and response metadata containers', () => {
    const logger = createLoggerOptions('info');

    expect(logger).toBeDefined();
    expect(REDACT_PATHS).toEqual([
      'req.url',
      'req.params',
      'req.query',
      'req.headers',
      'req.body',
      'res.headers'
    ]);
    expect(logger).toMatchObject({
      level: 'info',
      redact: {
        paths: [...REDACT_PATHS],
        censor: '[REDACTED]'
      }
    });
  });
});
