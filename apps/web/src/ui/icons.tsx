import type { CSSProperties, ReactNode } from 'react';

export type IconName =
  | 'logo'
  | 'pencil'
  | 'wire'
  | 'code'
  | 'simulate'
  | 'play'
  | 'pause'
  | 'stop'
  | 'reset'
  | 'undo'
  | 'redo'
  | 'chevronDown'
  | 'chevronRight'
  | 'chevronLeft'
  | 'download'
  | 'upload'
  | 'share'
  | 'users'
  | 'search'
  | 'plus'
  | 'x'
  | 'check'
  | 'checkSquare'
  | 'square'
  | 'mic'
  | 'paperclip'
  | 'sparkles'
  | 'cpu'
  | 'power'
  | 'motor'
  | 'sensor'
  | 'display'
  | 'mount'
  | 'folder'
  | 'lock'
  | 'unlock'
  | 'eye'
  | 'eyeOff'
  | 'trash'
  | 'cursor'
  | 'move'
  | 'rotate'
  | 'ruler'
  | 'magnet'
  | 'layers'
  | 'sliders'
  | 'terminal'
  | 'copy'
  | 'external'
  | 'warning'
  | 'info'
  | 'wifi'
  | 'battery'
  | 'bug'
  | 'cube'
  | 'menu'
  | 'bell'
  | 'user'
  | 'send'
  | 'settings'
  | 'refresh'
  | 'cart'
  | 'printer'
  | 'fileText'
  | 'package'
  | 'zap'
  | 'plug'
  | 'arrowRight'
  | 'arrowUpRight'
  | 'gitBranch'
  | 'crosshair'
  | 'maximize'
  | 'panelLeft'
  | 'panelRight'
  | 'shieldCheck'
  | 'activity'
  | 'clock'
  | 'flask'
  | 'gauge'
  | 'compass'
  | 'target'
  | 'lightbulb'
  | 'bookOpen'
  | 'keyboard'
  | 'monitor'
  | 'save'
  | 'more'
  | 'message'
  | 'chip';

const P: Record<IconName, ReactNode> = {
  logo: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="2.5" />
      <path d="M6.6 8.2h.01M10 8.2h.01M13.4 8.2h.01M16.8 8.2h.01M6.6 12h.01M10 12h.01M13.4 12h.01M16.8 12h.01M6.6 15.8h.01M10 15.8h.01M13.4 15.8h.01M16.8 15.8h.01" strokeWidth="2.4" />
    </>
  ),
  pencil: (
    <>
      <path d="M4 20l1-4.2L16.6 4.2a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.2 19 4 20z" />
      <path d="M14.5 6.5l3 3" />
    </>
  ),
  wire: (
    <>
      <circle cx="5" cy="6" r="2" />
      <circle cx="19" cy="18" r="2" />
      <path d="M7 6h5a3 3 0 0 1 3 3v6a3 3 0 0 0 3 3h-1" />
      <path d="M10 18h3" />
    </>
  ),
  code: (
    <>
      <path d="M8.5 7L3.5 12l5 5" />
      <path d="M15.5 7l5 5-5 5" />
      <path d="M13.5 4.5l-3 15" />
    </>
  ),
  simulate: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8.3l5.2 3.7-5.2 3.7V8.3z" fill="currentColor" stroke="none" />
    </>
  ),
  play: <path d="M7 4.8l12 7.2-12 7.2V4.8z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="6.5" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none" />
      <rect x="13.9" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none" />,
  reset: (
    <>
      <path d="M4 5v5h5" />
      <path d="M4.6 10A8 8 0 1 1 6 16.4" />
    </>
  ),
  undo: (
    <>
      <path d="M8 5L3.5 9.5 8 14" />
      <path d="M3.5 9.5h10a6.5 6.5 0 0 1 0 13H10" transform="translate(0 -4)" />
    </>
  ),
  redo: (
    <>
      <path d="M16 5l4.5 4.5L16 14" />
      <path d="M20.5 9.5h-10a6.5 6.5 0 0 0 0 13H14" transform="translate(0 -4)" />
    </>
  ),
  chevronDown: <path d="M6 9.5l6 6 6-6" />,
  chevronRight: <path d="M9.5 6l6 6-6 6" />,
  chevronLeft: <path d="M14.5 6l-6 6 6 6" />,
  download: (
    <>
      <path d="M12 3.5v11" />
      <path d="M7.5 10.5L12 15l4.5-4.5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15.5v-11" />
      <path d="M7.5 8.5L12 4l4.5 4.5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  share: (
    <>
      <circle cx="6" cy="12" r="2.4" />
      <circle cx="17.5" cy="5.5" r="2.4" />
      <circle cx="17.5" cy="18.5" r="2.4" />
      <path d="M8.2 10.9l7.1-4.2M8.2 13.1l7.1 4.2" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3 19.5c0-3 2.7-5 6-5s6 2 6 5" />
      <path d="M16 5.6a3.2 3.2 0 0 1 0 5.9" />
      <path d="M17.5 14.8c2 .6 3.5 2.2 3.5 4.7" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M4.5 12.5l5 5 10-11" />,
  checkSquare: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="currentColor" stroke="none" />
      <path d="M7.8 12.2l2.9 2.9 5.6-6.2" stroke="#fff" />
    </>
  ),
  square: <rect x="4" y="4" width="16" height="16" rx="3" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3M9 21h6" />
    </>
  ),
  paperclip: (
    <path d="M20 11.5l-7.8 7.8a4.5 4.5 0 0 1-6.4-6.4l8.2-8.2a3 3 0 0 1 4.3 4.3l-8.1 8.1a1.6 1.6 0 0 1-2.3-2.3l7.2-7.2" />
  ),
  sparkles: (
    <>
      <path d="M11 3.5l1.7 4.6 4.6 1.7-4.6 1.7L11 16.1l-1.7-4.6-4.6-1.7 4.6-1.7L11 3.5z" />
      <path d="M18.5 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" />
    </>
  ),
  cpu: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="1.5" />
      <rect x="10" y="10" width="4" height="4" rx="0.6" />
      <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
    </>
  ),
  power: <path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12l1-8z" />,
  motor: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M18 6l-2.1 2.1M8.1 15.9L6 18" />
    </>
  ),
  sensor: (
    <>
      <circle cx="12" cy="12" r="2" />
      <path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4" />
      <path d="M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2" />
    </>
  ),
  display: (
    <>
      <rect x="3" y="5" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 17v3" />
    </>
  ),
  mount: (
    <>
      <path d="M5 19V8l7-4 7 4v11" />
      <path d="M5 8l7 4 7-4M12 12v7" />
    </>
  ),
  folder: <path d="M3.5 6.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V6.5z" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 7.5-2" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M4 4l16 16" />
      <path d="M9.5 5.9A9.7 9.7 0 0 1 12 5.8c6 0 9.5 6.2 9.5 6.2a16 16 0 0 1-3 3.8M6.3 7.6A15.7 15.7 0 0 0 2.5 12S6 18.2 12 18.2c1.5 0 2.8-.4 4-1" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  trash: (
    <>
      <path d="M4 6.5h16M9 6.5V4.5h6v2M6.5 6.5l.8 13h9.4l.8-13" />
      <path d="M10 10.5v5M14 10.5v5" />
    </>
  ),
  cursor: <path d="M6 3.5l12.5 7.2-5.4 1.6-2.3 5.6L6 3.5z" fill="currentColor" stroke="none" />,
  move: <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />,
  rotate: (
    <>
      <path d="M20 4v5h-5" />
      <path d="M19.4 9A8 8 0 1 0 18 15.9" />
    </>
  ),
  ruler: (
    <>
      <path d="M3.5 16.5l13-13 4 4-13 13-4-4z" />
      <path d="M7.5 12.5l2 2M10.5 9.5l2 2M13.5 6.5l2 2" />
    </>
  ),
  magnet: (
    <>
      <path d="M5 4v8a7 7 0 0 0 14 0V4h-4v8a3 3 0 0 1-6 0V4H5z" />
      <path d="M5 8h4M15 8h4" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3.5l9 4.5-9 4.5-9-4.5 9-4.5z" />
      <path d="M3 12l9 4.5 9-4.5M3 16l9 4.5 9-4.5" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  terminal: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="M7 9.5l3 2.7-3 2.7M12.5 15h4.5" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" />
      <path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" />
    </>
  ),
  external: (
    <>
      <path d="M13.5 5h5.5v5.5" />
      <path d="M18.5 5.5L11 13" />
      <path d="M18.5 14v4a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V7A1.5 1.5 0 0 1 6 5.5h4" />
    </>
  ),
  warning: (
    <>
      <path d="M12 3.5l9.5 16.5h-19L12 3.5z" />
      <path d="M12 9.5v4.5M12 17.2h.01" strokeWidth="2.2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6h.01" strokeWidth="2.2" />
    </>
  ),
  wifi: (
    <>
      <path d="M3.5 9.5a13 13 0 0 1 17 0M6.5 13a8.5 8.5 0 0 1 11 0M9.5 16.3a4 4 0 0 1 5 0" />
      <path d="M12 19.6h.01" strokeWidth="2.4" />
    </>
  ),
  battery: (
    <>
      <rect x="2.5" y="8" width="16" height="8" rx="2" />
      <path d="M21 10.5v3" />
      <path d="M5.5 10.5h6v3h-6z" fill="currentColor" stroke="none" />
    </>
  ),
  bug: (
    <>
      <rect x="7" y="8" width="10" height="12" rx="5" />
      <path d="M9 8V6.5a3 3 0 0 1 6 0V8M3.5 11h3.5M17 11h3.5M3.5 16h3.5M17 16h3.5M12 8v12" />
    </>
  ),
  cube: (
    <>
      <path d="M12 3l8.5 4.7v8.6L12 21l-8.5-4.7V7.7L12 3z" />
      <path d="M3.5 7.7L12 12.4l8.5-4.7M12 12.4V21" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20c.6-4 3.6-6 7.5-6s6.9 2 7.5 6" />
    </>
  ),
  send: (
    <>
      <path d="M3.5 11.5L20.5 4l-6 16-3.4-6.2-7.6-2.3z" />
      <path d="M11.1 13.8L20.5 4" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2.1-1.2L14 3h-4l-.5 2.7a7 7 0 0 0-2.1 1.2l-2.3-1-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2.1 1.2L10 21h4l.5-2.7a7 7 0 0 0 2.1-1.2l2.3 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 5v5h-5M4 19v-5h5" />
      <path d="M19.2 10A8 8 0 0 0 5.5 7.2M4.8 14A8 8 0 0 0 18.5 16.8" />
    </>
  ),
  cart: (
    <>
      <path d="M3 4.5h2.5l2.3 10.5h9.8l2-7.5H6.5" />
      <circle cx="9" cy="19" r="1.4" />
      <circle cx="17" cy="19" r="1.4" />
    </>
  ),
  printer: (
    <>
      <path d="M7 8V3.5h10V8" />
      <rect x="3.5" y="8" width="17" height="8.5" rx="2" />
      <path d="M7 14h10v6.5H7z" />
    </>
  ),
  fileText: (
    <>
      <path d="M6 3.5h8l4.5 4.5v12.5H6V3.5z" />
      <path d="M14 3.5V8h4.5M9 12h6M9 15.5h6" />
    </>
  ),
  package: (
    <>
      <path d="M12 3l8.5 4.7v8.6L12 21l-8.5-4.7V7.7L12 3z" />
      <path d="M3.5 7.7L12 12.4l8.5-4.7M12 12.4V21M7.8 5.4l8.5 4.7" />
    </>
  ),
  zap: <path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12l1-8z" />,
  plug: (
    <>
      <path d="M9 3.5v5M15 3.5v5" />
      <path d="M6 8.5h12v3a6 6 0 0 1-12 0v-3z" />
      <path d="M12 17.5v3" />
    </>
  ),
  arrowRight: <path d="M4.5 12h15M14 6.5l5.5 5.5-5.5 5.5" />,
  arrowUpRight: <path d="M7 17L17 7M8.5 7H17v8.5" />,
  gitBranch: (
    <>
      <circle cx="6.5" cy="5.5" r="2.2" />
      <circle cx="6.5" cy="18.5" r="2.2" />
      <circle cx="17.5" cy="8.5" r="2.2" />
      <path d="M6.5 7.7v8.6M17.5 10.7c0 4-4 4.5-8 4.5" />
    </>
  ),
  crosshair: (
    <>
      <circle cx="12" cy="12" r="7" />
      <path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5" />
    </>
  ),
  maximize: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  panelLeft: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9.5 4v16" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M14.5 4v16" />
    </>
  ),
  shieldCheck: (
    <>
      <path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3z" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </>
  ),
  activity: <path d="M2.5 12h4l2.5-7 5 14 2.5-7h5" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.3l3.5 2.2" />
    </>
  ),
  flask: (
    <>
      <path d="M9 3.5h6M10 3.5v6l-5.2 9a1.6 1.6 0 0 0 1.4 2.4h11.6a1.6 1.6 0 0 0 1.4-2.4L14 9.5v-6" />
      <path d="M7.2 15h9.6" />
    </>
  ),
  gauge: (
    <>
      <path d="M4 17a9 9 0 1 1 16 0" />
      <path d="M12 13l4-4" />
      <circle cx="12" cy="13.5" r="1.4" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.5 8.5l-2 5-5 2 2-5 5-2z" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
    </>
  ),
  lightbulb: (
    <>
      <path d="M8.5 15.5a6 6 0 1 1 7 0v1.5h-7v-1.5z" />
      <path d="M9.5 19.5h5M10.5 21.5h3" />
    </>
  ),
  bookOpen: (
    <>
      <path d="M12 6.5C10 4.8 7 4.5 4 5.5v13c3-1 6-.7 8 1 2-1.7 5-2 8-1v-13c-3-1-6-.7-8 1z" />
      <path d="M12 6.5v13" />
    </>
  ),
  keyboard: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6.5 14h11" strokeWidth="2" />
    </>
  ),
  monitor: (
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16.5V20" />
    </>
  ),
  save: (
    <>
      <path d="M5 3.5h11l3 3v14H5v-17z" />
      <path d="M8 3.5V9h7V3.5M8 20.5v-6h8v6" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  message: <path d="M4 5h16v11.5H9l-5 4V5z" />,
  chip: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9.5 3.5V6M14.5 3.5V6M9.5 18v2.5M14.5 18v2.5M3.5 9.5H6M3.5 14.5H6M18 9.5h2.5M18 14.5h2.5" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  strokeWidth = 1.5,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {P[name]}
    </svg>
  );
}
