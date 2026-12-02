import type { JSX } from 'react';

export type IconName =
  | 'back' | 'plus' | 'play' | 'pause' | 'undo' | 'redo' | 'split' | 'trash'
  | 'rotate' | 'flipH' | 'flipV' | 'reset' | 'download' | 'share' | 'close'
  | 'check' | 'music' | 'photo' | 'video' | 'text' | 'sticker' | 'filter'
  | 'speed' | 'transition' | 'canvas' | 'effects' | 'film' | 'loop' | 'volume'
  | 'mute' | 'zoomIn' | 'zoomOut' | 'dots' | 'clock' | 'edit' | 'copy' | 'crop'
  | 'sparkle' | 'image' | 'scissors' | 'folder' | 'save' | 'cancel';

const PATHS: Record<IconName, JSX.Element> = {
  back: <path d="M15 5l-7 7 7 7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  play: <path d="M7 4.5v15l13-7.5-13-7.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M8 4.5v15M16 4.5v15" strokeWidth={3} />,
  undo: <path d="M8 6L3 11l5 5M3 11h11a6 6 0 016 6v1" />,
  redo: <path d="M16 6l5 5-5 5M21 11H10a6 6 0 00-6 6v1" />,
  split: <path d="M4 20L12 12l8 8M4 4l8 8 8-8" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  rotate: <path d="M20 8a8 8 0 101.2 6M20 4v4h-4" />,
  flipH: <path d="M12 3v18M8 7L4 12l4 5V7zM16 7l4 5-4 5V7z" />,
  flipV: <path d="M3 12h18M7 8l5-4 5 4H7zM7 16l5 4 5-4H7z" />,
  reset: <path d="M4 10a8 8 0 111 8M4 5v5h5" />,
  download: <path d="M12 4v11M7 11l5 5 5-5M4 20h16" />,
  share: <path d="M12 3v12M8 7l4-4 4 4M5 13v6a1 1 0 001 1h12a1 1 0 001-1v-6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M4 12.5l5 5L20 6.5" />,
  music: <path d="M9 18V6l11-2v12M9 18a3 3 0 11-6 0 3 3 0 016 0zM20 16a3 3 0 11-6 0 3 3 0 016 0z" />,
  photo: <path d="M4 5h16v14H4zM4 15l4.5-4.5 4 4L16 11l4 4M9 9a1.2 1.2 0 11-2.4 0 1.2 1.2 0 012.4 0z" />,
  video: <path d="M3 6h12v12H3zM15 10l6-3.5v11L15 14" />,
  text: <path d="M5 6V4h14v2M12 4v16M8.5 20h7" />,
  sticker: <path d="M12 3a9 9 0 109 9h-5a4 4 0 01-4-4V3z" />,
  filter: <path d="M4 6h16M7 12h10M10 18h4M15 6l3-3M17 12l3-3" />,
  speed: <path d="M12 20a8 8 0 118-8M12 12l4-4M20 12h1M3 12h1M12 3v1" />,
  transition: <path d="M4 12h7M13 12h7M8 8l-4 4 4 4M16 8l4 4-4 4" />,
  canvas: <path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4M9 9h6v6H9z" />,
  effects: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16z" />,
  film: <path d="M4 4h16v16H4zM4 9h16M4 15h16M9 4v16M15 4v16" />,
  loop: <path d="M17 2l4 4-4 4M3 11V9a4 4 0 014-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 01-4 4H3" />,
  volume: <path d="M4 9v6h4l5 4V5L8 9H4zM17 8a6 6 0 010 8M19.5 5.5a9 9 0 010 13" />,
  mute: <path d="M4 9v6h4l5 4V5L8 9H4zM17 9l5 6M22 9l-5 6" />,
  zoomIn: <path d="M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l4.5 4.5M11 8v6M8 11h6" />,
  zoomOut: <path d="M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l4.5 4.5M8 11h6" />,
  dots: <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth={3.2} strokeLinecap="round" />,
  clock: <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3.5 2" />,
  edit: <path d="M4 20h4L20 8l-4-4L4 16v4zM14 6l4 4" />,
  copy: <path d="M8 8h12v12H8zM4 16V4h12" />,
  crop: <path d="M6 2v16h16M2 6h16v16" />,
  sparkle: <path d="M10 3l1.5 4.5L16 9l-4.5 1.5L10 15l-1.5-4.5L4 9l4.5-1.5L10 3zM18 13l1 2.8L22 17l-3 1.2L18 21l-1-2.8L14 17l3-1.2L18 13z" />,
  image: <path d="M4 5h16v14H4zM4 15l4.5-4.5 4 4L16 11l4 4" />,
  scissors: <path d="M6 6l12 12M18 6L6 18" />,
  folder: <path d="M3 6h6l2 2h10v11H3V6z" />,
  save: <path d="M5 4h11l3 3v13H5V4zM8 4v6h8V4M8 20v-6h8v6" />,
  cancel: <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM8 8l8 8" />,
};

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="lg1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#19E5A0" />
          <stop offset="1" stopColor="#0FA2FF" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#lg1)" />
      <path d="M25 19.5 L45 32 L25 44.5 Z" fill="#0B0D12" />
      <circle cx="17" cy="24" r="2.4" fill="#0B0D12" opacity="0.55" />
      <circle cx="17" cy="32" r="2.4" fill="#0B0D12" opacity="0.55" />
      <circle cx="17" cy="40" r="2.4" fill="#0B0D12" opacity="0.55" />
    </svg>
  );
}