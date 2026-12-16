import { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * CORS restrito a uma allowlist explícita de origens.
 * Sem origens configuradas, nenhum cabeçalho CORS é emitido (mesma origem),
 * que é o comportamento correto para a implantação web atrás de proxy reverso.
 */
export function createCorsMiddleware(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(
    allowedOrigins
      .map((origin) => origin.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean)
  );

  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    if (allowed.size > 0 && origin && allowed.has(origin.toLowerCase())) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Requested-With'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Rate limit simples em memória (janela fixa) por IP.
 * Suficiente para uma única instância na VPS; com 0 desativa o limite.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  label: string;
}): RequestHandler {
  const buckets = new Map<string, RateBucket>();
  const { windowMs, maxRequests, label } = options;

  if (maxRequests <= 0) {
    return (_req: Request, _res: Response, next: NextFunction) => next();
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';

    // Poda periódica para evitar crescimento indefinido de memória.
    if (buckets.size > 10000) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(bucketKey);
      }
    }

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    if (bucket.count > maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
      res.status(429).json({
        error: `Muitas requisições em ${label}. Aguarde alguns instantes e tente novamente.`,
      });
      return;
    }

    next();
  };
}
