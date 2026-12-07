import { useEffect, useState } from 'react';

export const BRAND_LOGO_URL = '/images/logo-dashboard.png';

interface SafeImageProps {
  src?: string | null;
  alt: string;
  kind?: 'product' | 'avatar' | 'logo';
  className?: string;
}

export function SafeImage({ src, alt, kind = 'product', className = '' }: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    if (kind === 'logo') {
      return (
        <div className={`inline-flex items-center gap-2 text-on-sidebar ${className}`}>
          <span className="w-9 h-9 rounded-md bg-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-headline-md">directions_bike</span>
          </span>
          <div className="leading-tight text-left">
            <p className="font-headline text-sm font-bold tracking-tight">SUMBER BAHAGIA</p>
            <p className="text-[11px] text-sidebar-muted">Toko Sepeda & Parts</p>
          </div>
        </div>
      );
    }

    if (kind === 'avatar') {
      const initials = alt
        .split(' ')
        .slice(0, 2)
        .map((s) => s[0] || '')
        .join('')
        .toUpperCase();
      return (
        <div
          aria-label={alt}
          className={`inline-flex items-center justify-center bg-primary-soft text-primary font-label text-xs font-semibold ${className}`}
        >
          {initials || 'SB'}
        </div>
      );
    }

    return (
      <div
        aria-label={alt}
        className={`flex items-center justify-center bg-surface-subtle text-text-muted ${className}`}
      >
        <span className="material-symbols-outlined text-3xl opacity-70" aria-hidden="true">
          directions_bike
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
