import { describe, expect, it } from 'vitest';
import { formatBrazilianPhone } from '../../src/lib/utils';

describe('formatBrazilianPhone', () => {
  it('formats E.164 mobile and landline numbers for display', () => {
    expect(formatBrazilianPhone('+5534999887766')).toBe('+55 (34) 99988-7766');
    expect(formatBrazilianPhone('553434567890')).toBe('+55 (34) 3456-7890');
  });

  it('formats legacy local Brazilian numbers and leaves other identifiers unchanged', () => {
    expect(formatBrazilianPhone('34999887766')).toBe('+55 (34) 99988-7766');
    expect(formatBrazilianPhone('123456789012345')).toBe('123456789012345');
  });
});
