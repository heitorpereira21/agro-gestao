import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Package,
  X,
  XCircle,
} from 'lucide-react';
import {
  CLASSIFICATION_LABELS,
  OperationalClassification,
  ORDER_STATUS_LABELS,
  OrderStatus,
} from '../../domain/types';
import { cn } from '../../lib/utils';

// =========================================================================
// shadcn/ui-aligned Button, Input, Select, Modal, ConfirmDialog & Status Indicators
// Strictly adheres to Zero-Pill static metadata rule & 44px mobile touch targets
// =========================================================================

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
  size?: 'sm' | 'md' | 'lg';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'primary', size = 'md', className, children, ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
      primary:
        'bg-[#14532d] text-white hover:bg-[#166534] focus-visible:ring-[#166534] shadow-xs disabled:opacity-50',
      secondary:
        'bg-slate-100 text-slate-900 hover:bg-slate-200 focus-visible:ring-slate-400 disabled:opacity-50',
      outline:
        'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 focus-visible:ring-[#166534] disabled:opacity-50',
      ghost:
        'bg-transparent text-slate-700 hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-slate-400 disabled:opacity-50',
      destructive:
        'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600 disabled:opacity-50',
    };

    const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
      sm: 'min-h-[36px] px-3 py-1.5 text-xs',
      md: 'min-h-[44px] sm:min-h-[40px] px-4 py-2 text-sm',
      lg: 'min-h-[48px] px-5 py-2.5 text-sm',
    };

    return (
      <button
        ref={ref}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 cursor-pointer disabled:cursor-not-allowed',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#166534] focus:outline-none focus:ring-2 focus:ring-[#166534]/20 disabled:bg-slate-50 disabled:text-slate-500',
      className
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#166534] focus:outline-none focus:ring-2 focus:ring-[#166534]/20 disabled:bg-slate-50',
      className
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#166534] focus:outline-none focus:ring-2 focus:ring-[#166534]/20',
      className
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

/**
 * Unboxed semantic OrderStatus text + accessible icon (Zero-Pill + No Hue-Only Signaling)
 */
export const OrderStatusIndicator: React.FC<{ status: OrderStatus }> = ({ status }) => {
  const label = ORDER_STATUS_LABELS[status];

  if (status === OrderStatus.CONCLUIDO || status === OrderStatus.FATURADO) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === OrderStatus.CANCELADO || status === OrderStatus.RECUSADO) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (
    status === OrderStatus.AGUARDANDO_DISPONIBILIDADE ||
    status === OrderStatus.AGUARDANDO_FATURAMENTO
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0 text-slate-500" />
      <span>{label}</span>
    </span>
  );
};

/**
 * Clean unboxed Operational Classification label
 */
export const ClassificationText: React.FC<{ value: OperationalClassification }> = ({ value }) => {
  const tones: Record<OperationalClassification, string> = {
    [OperationalClassification.ESTOQUE_PROPRIO]: 'text-emerald-800',
    [OperationalClassification.SOB_ENCOMENDA]: 'text-amber-800',
    [OperationalClassification.REPRESENTACAO]: 'text-sky-800',
    [OperationalClassification.TERCEIRO]: 'text-slate-700',
  };
  return (
    <span className={cn('text-xs font-medium whitespace-nowrap', tones[value])}>
      {CLASSIFICATION_LABELS[value]}
    </span>
  );
};

/**
 * Resilient Product Image with Zero-Broken-Image fallback
 */
export const ProductThumbnail: React.FC<{
  src?: string;
  alt: string;
  className?: string;
}> = ({ src, alt, className }) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center bg-slate-100 text-slate-500 border border-slate-200 select-none',
          className
        )}
        aria-label={alt}
      >
        <Package className="w-6 h-6 text-[#14532d]/70" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn('object-cover bg-slate-100', className)}
    />
  );
};

/**
 * Accessible Modal / Sheet Dialog
 */
export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidthClass = 'max-w-2xl', children }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div
        className={cn(
          'w-full bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl max-h-[92vh] flex flex-col overflow-hidden',
          maxWidthClass
        )}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 shrink-0">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 font-display">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
};

/**
 * Destructive / Critical Action Confirmation Modal (Section 3 requirement)
 */
export const ConfirmDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  loading?: boolean;
}> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirmar',
  destructive = true,
  loading = false,
}) => (
  <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md">
    <p className="text-sm text-slate-600 leading-relaxed">{description}</p>
    <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t border-slate-100">
      <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
        Cancelar
      </Button>
      <Button
        type="button"
        variant={destructive ? 'destructive' : 'primary'}
        onClick={onConfirm}
        disabled={loading}
      >
        {loading ? 'Processando...' : confirmLabel}
      </Button>
    </div>
  </Modal>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="py-12 px-6 text-center border border-dashed border-slate-300 rounded-xl bg-white">
    <h3 className="text-base font-semibold text-slate-900">{title}</h3>
    <p className="text-sm text-slate-500 max-w-md mx-auto mt-1.5">{description}</p>
    {actionLabel && onAction && (
      <div className="mt-5">
        <Button type="button" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>
    )}
  </div>
);

export const TableSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className="space-y-2.5 py-2" aria-busy="true">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-10 rounded-md bg-slate-100 animate-pulse" />
    ))}
  </div>
);
