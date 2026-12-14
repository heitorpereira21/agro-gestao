const SENSITIVE_KEY_PATTERN =
  /(secret|token|apikey|api_key|authorization|password|bearer|openrouter|transcription|cookie)/i;

export function maskPhoneNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${digits.slice(0, 4)}****${digits.slice(-2)}`;
}

export function redactLogObject(input: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    if (input.length > 240) {
      return `${input.slice(0, 120)}...[len:${input.length}]`;
    }
    return input;
  }
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => redactLogObject(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else if (/phone|sender/i.test(k) && typeof v === 'string') {
        out[k] = maskPhoneNumber(v);
      } else if (/transcription|rawbody|base64/i.test(k)) {
        out[k] = '[OMITTED_SENSITIVE_CONTENT]';
      } else {
        out[k] = redactLogObject(v, depth + 1);
      }
    }
    return out;
  }
  return String(input);
}

export interface SafeLogger {
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export function createSafeLogger(
  sink: (level: 'info' | 'warn' | 'error', payload: Record<string, unknown>) => void = (
    level,
    payload
  ) => {
    const line = JSON.stringify(payload);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.info(line);
    }
  }
): SafeLogger {
  const emit = (level: 'info' | 'warn' | 'error', event: string, data?: Record<string, unknown>) => {
    sink(level, {
      ts: new Date().toISOString(),
      level,
      event,
      ...(data ? (redactLogObject(data) as Record<string, unknown>) : {}),
    });
  };

  return {
    info: (event, data) => emit('info', event, data),
    warn: (event, data) => emit('warn', event, data),
    error: (event, data) => emit('error', event, data),
  };
}
