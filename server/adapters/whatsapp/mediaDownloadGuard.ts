import dns from 'node:dns/promises';
import net from 'node:net';

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/flac',
  'audio/ogg',
  'audio/opus',
  'audio/mpeg',
  'audio/mp3',
  'audio/mpga',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/amr',
]);

export class AudioValidationError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'AudioValidationError';
    this.statusCode = statusCode;
  }
}

export function normalizeAudioMimeType(rawMime?: string | null): string {
  return (rawMime ?? '').split(';')[0].trim().toLowerCase();
}

export function assertValidAudioMimeType(rawMime?: string | null): string {
  const normalized = normalizeAudioMimeType(rawMime);
  if (!normalized || !ALLOWED_AUDIO_MIME_TYPES.has(normalized)) {
    throw new AudioValidationError(
      `Tipo de mídia não permitido para áudio (${normalized || 'ausente'}).`,
      415
    );
  }
  return normalized;
}

export function isBlockedIpAddress(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase();
  if (!ip) return true;

  if (ip.startsWith('::ffff:')) {
    const mappedV4 = ip.slice('::ffff:'.length);
    return isBlockedIpAddress(mappedV4);
  }

  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fe80:') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) {
      return true; // fc00::/7 ULA
    }
    return false;
  }

  return true;
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string }>>;

export async function assertSafeMediaUrl(
  rawUrl: string,
  options: {
    allowedHosts?: string[];
    trustedBaseUrl?: string;
    dnsLookup?: DnsLookupFn;
  } = {}
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AudioValidationError('URL de mídia de áudio inválida.', 400);
  }

  if (parsed.username || parsed.password) {
    throw new AudioValidationError('Credenciais embutidas na URL de mídia não são permitidas.', 400);
  }

  // Allow explicitly configured server-side API base origin (e.g. local/Docker WAHA over http://localhost:3000)
  // without opening SSRF to any other local or private network target.
  if (options.trustedBaseUrl) {
    try {
      const trusted = new URL(options.trustedBaseUrl);
      if (
        (trusted.protocol === 'http:' || trusted.protocol === 'https:') &&
        parsed.origin === trusted.origin
      ) {
        return parsed;
      }
    } catch {
      // Ignore invalid trustedBaseUrl
    }
  }

  if (parsed.protocol !== 'https:') {
    throw new AudioValidationError('Somente URLs HTTPS são permitidas para download de áudio.', 400);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new AudioValidationError('Host de mídia não autorizado.', 400);
  }

  if (net.isIP(hostname) !== 0 && isBlockedIpAddress(hostname)) {
    throw new AudioValidationError('Endereço IP privado ou reservado bloqueado.', 400);
  }

  const allowedHosts = options.allowedHosts ?? [];
  if (allowedHosts.length > 0) {
    const matched = allowedHosts.some(
      (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`)
    );
    if (!matched) {
      throw new AudioValidationError('Domínio da mídia não está na lista de hosts permitidos.', 403);
    }
  }

  if (net.isIP(hostname) === 0) {
    const lookupFn: DnsLookupFn =
      options.dnsLookup ??
      (async (host) => dns.lookup(host, { all: true }));
    let resolved: Array<{ address: string }>;
    try {
      resolved = await lookupFn(hostname);
    } catch {
      throw new AudioValidationError('Falha ao resolver host da mídia de áudio.', 400);
    }
    if (!resolved.length || resolved.some((entry) => isBlockedIpAddress(entry.address))) {
      throw new AudioValidationError('Destino DNS bloqueado para download de áudio.', 400);
    }
  }

  return parsed;
}

export async function readBoundedResponseBuffer(
  response: Response,
  maxBytes: number
): Promise<Buffer> {
  const headerLength = response.headers.get('content-length');
  if (headerLength) {
    const declared = Number(headerLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new AudioValidationError(
        `Arquivo de áudio excede o limite permitido de ${maxBytes} bytes.`,
        413
      );
    }
  }

  if (!response.body) {
    const ab = await response.arrayBuffer();
    if (ab.byteLength === 0) {
      throw new AudioValidationError('Arquivo de áudio vazio.', 400);
    }
    if (ab.byteLength > maxBytes) {
      throw new AudioValidationError(
        `Arquivo de áudio excede o limite permitido de ${maxBytes} bytes.`,
        413
      );
    }
    return Buffer.from(ab);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new AudioValidationError(
          `Arquivo de áudio excede o limite permitido de ${maxBytes} bytes.`,
          413
        );
      }
      chunks.push(value);
    }
  }

  if (total === 0) {
    throw new AudioValidationError('Arquivo de áudio vazio.', 400);
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}
