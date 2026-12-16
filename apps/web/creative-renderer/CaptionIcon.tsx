import React from 'react';
import type { CaptionWord } from '@creatoros/domain/ugc-captions';

export function CaptionIcon({
  icon,
  size,
  progress,
}: {
  icon: NonNullable<CaptionWord['icon']>;
  size: number;
  progress: number;
}) {
  const emoji = icon.startsWith('emoji-');
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      style={{
        flexShrink: 0,
        overflow: 'visible',
        transform: 'scale(' + (0.7 + 0.3 * progress) + ') rotate(' + -14 * (1 - progress) + 'deg)',
        opacity: 0.5 + 0.5 * progress,
      }}
    >
      {icon === 'sparkles' ? (
        <g fill="#FFD75E">
          <path d="M16 1 19.5 12.5 31 16 19.5 19.5 16 31 12.5 19.5 1 16 12.5 12.5Z" />
          <path d="m27 1 1 4 4 1-4 1-1 4-1-4-4-1 4-1Z" fill="white" />
        </g>
      ) : icon === 'star' ? (
        <path fill="#FFD75E" d="m16 1 4.6 10 11 1.5-8 7.6 2 10.9-9.6-5.4-9.6 5.4 2-10.9-8-7.6 11-1.5Z" />
      ) : icon === 'heart' ? (
        <path fill="#FF577E" d="M16 29 3 16C-6 6 9-3 16 7c7-10 22-1 13 9Z" />
      ) : icon === 'fire' || icon === 'emoji-fire' ? (
        <g>
          <path fill="#FF6F32" d="M16 31C0 30 2 16 10 10c-1 7 4 8 5 2L18 1c14 11 19 29-2 30Z" />
          <path fill="#FFE26A" d="M16 28c-7 0-8-7-2-11l3 5 3-6c7 7 3 12-4 12Z" />
        </g>
      ) : icon === 'bolt' ? (
        <path fill="#FDE047" d="M17 1 4 18h11l-2 13 15-20H17Z" />
      ) : icon === 'check' ? (
        <g>
          <circle cx="16" cy="16" r="15" fill="#44C88A" />
          <path
            d="m7 16 6 6L25 9"
            fill="none"
            stroke="white"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ) : icon === 'arrow' ? (
        <path
          d="M4 16h23M18 7l9 9-9 9"
          fill="none"
          stroke="#FDE047"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : icon === 'emoji-clap' ? (
        <g fill="#F8C56D" stroke="#9D662C" strokeWidth="1">
          <path d="M10 29 5 19l4-3 4 5-3-13c-.3-2 2-3 3-1l4 11-1-14c0-2 3-2 3 0l2 14 2-11c.5-2 3-1 3 1l-1 12c0 6-4 10-9 10Z" />
          <path d="m5 4 2 5M1 10l5 2M28 2l-2 5" fill="none" stroke="#FDE047" strokeWidth="2" />
        </g>
      ) : emoji ? (
        <g>
          <circle cx="16" cy="16" r="15" fill="#FFD45B" />
          {icon === 'emoji-love' ? (
            <g fill="#F34768">
              <path d="M9 16 4 11c-4-5 3-7 5-2 3-5 9-2 5 2Z" />
              <path d="m23 16-5-5c-4-5 3-7 5-2 3-5 9-2 5 2Z" />
            </g>
          ) : (
            <g fill="#432B18">
              <circle cx="10" cy="12" r="2" />
              <circle cx="22" cy="12" r="2" />
            </g>
          )}
          {icon === 'emoji-wow' ? (
            <ellipse cx="16" cy="22" rx="4" ry="5" fill="#432B18" />
          ) : (
            <path d="M9 19q7 9 14 0Z" fill="#432B18" />
          )}
        </g>
      ) : null}
    </svg>
  );
}
