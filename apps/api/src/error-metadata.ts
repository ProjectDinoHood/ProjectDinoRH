type Constructor<T> = abstract new (...args: never[]) => T;

export function isInstanceOf<T>(
  value: unknown,
  constructor: Constructor<T>
): value is T {
  try {
    return value instanceof constructor;
  } catch {
    return false;
  }
}

export function errorType(value: unknown): 'Error' | 'UnknownError' {
  return isInstanceOf(value, Error) ? 'Error' : 'UnknownError';
}
