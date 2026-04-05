type LogLevel = 'debug' | 'info' | 'warn' | 'error';

type LogMetadata = Record<string, unknown>;

function write(level: LogLevel, message: string, metadata?: LogMetadata): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(metadata ?? {}),
  };

  const line = JSON.stringify(entry);

  if (level === 'error') {
    console.error(line);
    return;
  }

  if (level === 'warn') {
    console.warn(line);
    return;
  }

  console.log(line);
}

export const logger = {
  debug(message: string, metadata?: LogMetadata): void {
    write('debug', message, metadata);
  },
  info(message: string, metadata?: LogMetadata): void {
    write('info', message, metadata);
  },
  warn(message: string, metadata?: LogMetadata): void {
    write('warn', message, metadata);
  },
  error(message: string, metadata?: LogMetadata): void {
    write('error', message, metadata);
  },
};
