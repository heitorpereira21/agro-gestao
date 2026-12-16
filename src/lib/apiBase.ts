/**
 * Resolve a URL base da API em tempo de execução.
 *
 * - Implantação web (Express servindo o frontend): vazio -> caminhos relativos
 *   (`/api/...`), funcionando atrás de proxy reverso.
 * - Aplicativo desktop (.exe) falando com a API remota: injete
 *   `window.__AGRO_API_BASE_URL__ = 'https://api.seu-dominio.com'` no HTML do
 *   empacotador antes de carregar o bundle.
 *
 * Este valor NÃO é segredo: é apenas o endereço público da API.
 */

declare global {
  interface Window {
    __AGRO_API_BASE_URL__?: string;
  }
}

function readConfiguredBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  const raw = window.__AGRO_API_BASE_URL__ ?? '';
  return typeof raw === 'string' ? raw.replace(/\/+$/, '') : '';
}

export const API_BASE_URL = readConfiguredBaseUrl();

export function apiUrl(pathname: string): string {
  if (!pathname.startsWith('/')) return pathname;
  return API_BASE_URL ? `${API_BASE_URL}${pathname}` : pathname;
}
