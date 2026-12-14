import loginAgroHero from '../assets/images/login_agro_hero_1793033012673.jpg';
import prodCoolingTank from '../assets/images/prod_cooling_tank_1793033015296.jpg';
import prodCryogenicTank from '../assets/images/prod_cryogenic_tank_1793033017445.jpg';
import prodHygieneDrum from '../assets/images/prod_hygiene_drum_1793033015857.jpg';
import prodMilkingLiner from '../assets/images/prod_milking_liner_1793033013793.jpg';

export const BRAND_LOGO_SRC =
  '/assets/aistudio/WhatsApp_Image_2026-11-30_at_09.12.06_22a40215.png' as const;

export const MEDIA_ASSETS = {
  brandLogo: BRAND_LOGO_SRC,
  loginHero: loginAgroHero,
  prodMilkingLiner,
  prodCoolingTank,
  prodHygieneDrum,
  prodCryogenicTank,
} as const;

const LEGACY_FILENAME_TO_BUNDLED_URL: Record<string, string> = {
  'login_agro_hero_1793033012673.jpg': loginAgroHero,
  'prod_milking_liner_1793033013793.jpg': prodMilkingLiner,
  'prod_cooling_tank_1793033015296.jpg': prodCoolingTank,
  'prod_hygiene_drum_1793033015857.jpg': prodHygieneDrum,
  'prod_cryogenic_tank_1793033017445.jpg': prodCryogenicTank,
};

/**
 * Resolves persisted or legacy asset paths (such as `/src/assets/images/prod_*.jpg`)
 * onto Vite's production-bundled asset URLs while leaving remote/data/blob URLs untouched.
 */
export function resolveProductImageSrc(rawSrc?: string | null): string {
  const trimmed = (rawSrc ?? '').trim();
  if (!trimmed) return '';

  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  const withoutQueryOrHash = normalizedSlashes.split(/[?#]/)[0];
  const fileName = withoutQueryOrHash.split('/').pop() ?? '';

  if (fileName && LEGACY_FILENAME_TO_BUNDLED_URL[fileName]) {
    if (
      normalizedSlashes.includes('/src/assets/images/') ||
      normalizedSlashes.startsWith('src/assets/images/') ||
      normalizedSlashes.includes('/assets/images/') ||
      normalizedSlashes === fileName
    ) {
      return LEGACY_FILENAME_TO_BUNDLED_URL[fileName];
    }
  }

  return trimmed;
}
