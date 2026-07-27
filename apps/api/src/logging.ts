import type { ServerConfig } from '@project-dino/config';
import type { FastifyServerOptions } from 'fastify';

type LoggerOptions = Exclude<
  FastifyServerOptions['logger'],
  boolean | undefined
>;

export const REDACT_PATHS = [
  'req.url',
  'req.params',
  'req.query',
  'req.headers',
  'req.body',
  'res.headers'
] as const;

export function createLoggerOptions(
  level: ServerConfig['LOG_LEVEL']
): LoggerOptions {
  return {
    level,
    redact: {
      paths: [...REDACT_PATHS],
      censor: '[REDACTED]'
    }
  };
}
