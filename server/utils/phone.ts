/**
 * Utilities for normalizing phone numbers and WhatsApp JIDs to E.164 format.
 */

export function extractRawDigitsFromJidOrPhone(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const beforeAt = trimmed.includes('@') ? trimmed.split('@')[0] : trimmed;
  // Strip WhatsApp multi-device suffix (e.g. "5534999887766:12")
  const beforeColon = beforeAt.includes(':') ? beforeAt.split(':')[0] : beforeAt;
  return beforeColon.replace(/[^\d]/g, '');
}

/**
 * Normalizes a phone number or WhatsApp JID to E.164 (e.g. "+5534999887766").
 * Returns empty string if input does not contain a plausible phone number (8..15 digits).
 */
export function normalizePhoneToE164(raw: string, defaultCountryCode = '55'): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';

  const hasExplicitPlus = trimmed.startsWith('+');
  const digits = extractRawDigitsFromJidOrPhone(trimmed);
  if (digits.length < 8 || digits.length > 15) {
    return '';
  }

  if (hasExplicitPlus) {
    return `+${digits}`;
  }

  // Brazilian local numbers without country code: 10 digits (landline/old mobile) or 11 digits (DDD + 9 + 8 digits)
  if (defaultCountryCode === '55') {
    if (digits.length === 10 || digits.length === 11) {
      return `+55${digits}`;
    }
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
      return `+${digits}`;
    }
  }

  // Fallback for already international numbers with country code
  if (digits.length >= 11) {
    return `+${digits}`;
  }

  return `+${defaultCountryCode}${digits}`;
}

/**
 * Returns candidate E.164 forms to tolerate Brazil's optional 9th mobile digit in WhatsApp JIDs
 * (e.g. "+553499887766" vs "+5534999887766").
 */
export function getPhoneMatchCandidates(raw: string): string[] {
  const e164 = normalizePhoneToE164(raw);
  if (!e164) return [];

  const candidates = new Set<string>([e164]);
  if (e164.startsWith('+55')) {
    const national = e164.slice(3); // DDD + number
    if (national.length === 11 && national[2] === '9') {
      candidates.add(`+55${national.slice(0, 2)}${national.slice(3)}`);
    } else if (national.length === 10) {
      candidates.add(`+55${national.slice(0, 2)}9${national.slice(2)}`);
    }
  }
  return Array.from(candidates);
}

export function maskE164Phone(raw: string): string {
  const e164 = normalizePhoneToE164(raw);
  const digits = e164 ? e164.slice(1) : raw.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  const prefix = e164 ? `+${digits.slice(0, 4)}` : digits.slice(0, 4);
  return `${prefix}****${digits.slice(-2)}`;
}
