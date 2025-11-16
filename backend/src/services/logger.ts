type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

const DEFAULT_LEVEL: LogLevel =
  (process.env.LOG_LEVEL?.toLowerCase() as LogLevel) ||
  (process.env.NODE_ENV === 'production' ? 'info' : 'debug')

const activeLevel = LEVEL_ORDER[DEFAULT_LEVEL] ?? LEVEL_ORDER.info

interface LogMeta {
  [key: string]: unknown
}

interface Logger {
  debug: (message: string, meta?: LogMeta) => void
  info: (message: string, meta?: LogMeta) => void
  warn: (message: string, meta?: LogMeta) => void
  error: (message: string, meta?: LogMeta) => void
  child: (context: LogMeta) => Logger
}

function serialize(level: LogLevel, message: string, meta?: LogMeta) {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    message,
  }
  if (meta && Object.keys(meta).length > 0) {
    payload.meta = meta
  }
  return JSON.stringify(payload)
}

function emit(level: LogLevel, message: string, meta?: LogMeta) {
  if (LEVEL_ORDER[level] < activeLevel) return
  // eslint-disable-next-line no-console
  console.log(serialize(level, message, meta))
}

export function createLogger(context: LogMeta = {}): Logger {
  const merge = (meta?: LogMeta) => (meta ? { ...context, ...meta } : context)
  return {
    debug: (message, meta) => emit('debug', message, merge(meta)),
    info: (message, meta) => emit('info', message, merge(meta)),
    warn: (message, meta) => emit('warn', message, merge(meta)),
    error: (message, meta) => emit('error', message, merge(meta)),
    child: (childContext: LogMeta) => createLogger({ ...context, ...childContext }),
  }
}

export const logger = createLogger()

