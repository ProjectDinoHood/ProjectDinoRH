import { spawn } from 'node:child_process';

const serviceCommands: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    'dino-api': [
      'pnpm',
      '--filter',
      '@project-dino/api',
      'exec',
      'tsx',
      'src/server.ts'
    ],
    'dino-web': [
      'pnpm',
      '--filter',
      '@project-dino/web',
      'exec',
      'vite',
      'preview',
      '--host',
      '0.0.0.0',
      '--port'
    ]
  });

export function railwayServiceCommand(
  environment: NodeJS.ProcessEnv
): readonly string[] {
  const command = serviceCommands[environment.RAILWAY_SERVICE_NAME ?? ''];
  if (command === undefined) {
    throw new Error('Railway service name is not approved.');
  }
  if (environment.RAILWAY_SERVICE_NAME !== 'dino-web') return command;

  const port = Number(environment.PORT);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error('Railway web port is invalid.');
  }
  return [...command, String(port)];
}

const arguments_ = railwayServiceCommand(process.env);
if (process.argv.includes('--print')) {
  process.stdout.write(`${JSON.stringify(arguments_)}\n`);
} else {
  const executable = arguments_[0];
  if (executable === undefined) throw new Error('Railway command is empty.');
  const child = spawn(executable, arguments_.slice(1), {
    env: process.env,
    stdio: 'inherit'
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => child.kill(signal));
  }
  child.once('error', (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    if (signal !== null) process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
}
