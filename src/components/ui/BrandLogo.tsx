import React, { useState } from 'react';
import { BRAND_LOGO_SRC } from '../../lib/mediaAssets';
import { cn } from '../../lib/utils';

export type BrandLogoVariant = 'default' | 'framed' | 'compact';
export type BrandLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface BrandLogoProps {
  variant?: BrandLogoVariant;
  size?: BrandLogoSize;
  alt?: string;
  className?: string;
  imgClassName?: string;
}

const IMAGE_HEIGHT_CLASSES: Record<BrandLogoSize, string> = {
  xs: 'h-6 w-auto',
  sm: 'h-8 w-auto',
  md: 'h-10 w-auto',
  lg: 'h-12 sm:h-14 w-auto',
  xl: 'h-16 sm:h-20 w-auto',
};

const FRAMED_PADDING_CLASSES: Record<BrandLogoSize, string> = {
  xs: 'px-2 py-1 rounded-md',
  sm: 'px-2.5 py-1.5 rounded-lg',
  md: 'px-3 py-2 rounded-lg',
  lg: 'px-4 py-2.5 rounded-xl',
  xl: 'px-5 py-3 rounded-xl',
};

/**
 * Reusable official Agro Real brand mark component.
 * Preserves authentic logo geometry, aspect ratio, colors (#103E70 / #92141A) and breathing room
 * without stretching, cropping, or applying color-altering CSS filters.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({
  variant = 'default',
  size = 'md',
  alt = 'Agro Real Comércio e Representação Agropecuária',
  className,
  imgClassName,
}) => {
  const [loadFailed, setLoadFailed] = useState(false);

  const wrapperStyles: Record<BrandLogoVariant, string> = {
    default: 'inline-flex items-center justify-center shrink-0 select-none',
    framed: cn(
      'inline-flex items-center justify-center shrink-0 select-none bg-white border border-slate-200/90 shadow-xs',
      FRAMED_PADDING_CLASSES[size]
    ),
    compact: cn(
      'inline-flex items-center justify-center shrink-0 select-none bg-white border border-[#DCE4EE] shadow-2xs',
      FRAMED_PADDING_CLASSES[size === 'lg' || size === 'xl' ? 'sm' : size]
    ),
  };

  if (loadFailed) {
    return (
      <span
        className={cn(
          wrapperStyles[variant],
          'font-display font-bold tracking-tight text-[#103E70]',
          size === 'xs' ? 'text-xs' : size === 'sm' ? 'text-sm' : 'text-base',
          className
        )}
      >
        AGRO<span className="text-[#92141A]">R</span>EAL
      </span>
    );
  }

  return (
    <span className={cn(wrapperStyles[variant], className)}>
      <img
        src={BRAND_LOGO_SRC}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setLoadFailed(true)}
        className={cn(
          'object-contain max-w-full block',
          IMAGE_HEIGHT_CLASSES[size],
          imgClassName
        )}
      />
    </span>
  );
};
