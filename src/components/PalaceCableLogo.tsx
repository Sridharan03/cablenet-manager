import React, { useState } from 'react';
import { Tv, Wifi } from 'lucide-react';

/**
 * Single official brand logo asset uploaded by the user.
 * Never recreate, redraw, distort, or replace this image.
 */
export const PALACE_CABLE_LOGO_SRC = '/assets/aistudio/Palace_Cable_Wi-Fi_Logo_81e3b011.png';

export type PalaceLogoSize = 'hero' | 'form' | 'sidebar' | 'header' | 'mark';

interface PalaceCableLogoProps {
  size?: PalaceLogoSize;
  surface?: 'dark' | 'light';
  sweep?: boolean;
  className?: string;
  imgClassName?: string;
}

const FRAME_CLASSES: Record<PalaceLogoSize, string> = {
  hero: 'rounded-[28px] p-4 sm:p-6',
  form: 'rounded-2xl p-2',
  sidebar: 'rounded-xl p-1.5',
  header: 'rounded-lg p-1',
  mark: 'rounded-xl p-1',
};

const IMG_SIZE_CLASSES: Record<PalaceLogoSize, string> = {
  hero: 'w-[min(42vw,44vh,430px)] min-w-[200px] aspect-square',
  form: 'h-16 w-16 sm:h-[72px] sm:w-[72px]',
  sidebar: 'h-10 w-10',
  header: 'h-8 w-8',
  mark: 'h-9 w-9',
};

export function PalaceCableLogo({
  size = 'header',
  surface = 'light',
  sweep = false,
  className = '',
  imgClassName = '',
}: PalaceCableLogoProps) {
  const [failed, setFailed] = useState(false);

  const surfaceClasses =
    surface === 'dark'
      ? size === 'hero'
        ? 'bg-white/[0.97] ring-1 ring-[#00D4FF]/45 shadow-[0_0_55px_rgba(7,139,255,0.38),0_0_110px_rgba(0,212,255,0.22),0_20px_50px_rgba(6,19,47,0.7)]'
        : 'bg-white/[0.96] ring-1 ring-[#00D4FF]/35 shadow-[0_0_20px_rgba(7,139,255,0.25)]'
      : 'bg-white ring-1 ring-[#0757D9]/15 shadow-[0_1px_4px_rgba(6,19,47,0.08)]';

  return (
    <div
      className={`relative inline-flex items-center justify-center overflow-hidden shrink-0 select-none ${FRAME_CLASSES[size]} ${surfaceClasses} ${className}`}
    >
      {failed ? (
        <div
          className={`${IMG_SIZE_CLASSES[size]} flex flex-col items-center justify-center gap-0.5 text-[#06132F]`}
          aria-label="Palace Cable"
        >
          <div className="flex items-center gap-0.5">
            <Tv className="w-3.5 h-3.5 text-[#0757D9]" />
            <Wifi className="w-3.5 h-3.5 text-[#00A8E8]" />
          </div>
          {size === 'hero' && (
            <span className="font-display font-bold text-xl tracking-tight text-[#06132F] mt-2">
              Palace Cable
            </span>
          )}
        </div>
      ) : (
        <img
          src={PALACE_CABLE_LOGO_SRC}
          alt="Palace Cable Wi-Fi Logo"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
          className={`${IMG_SIZE_CLASSES[size]} object-contain block ${imgClassName}`}
        />
      )}

      {sweep && (
        <span
          aria-hidden="true"
          className="palace-logo-sweep pointer-events-none absolute inset-0"
        />
      )}
    </div>
  );
}
