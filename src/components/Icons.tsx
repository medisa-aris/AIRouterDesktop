import React from 'react';

interface IconProps {
  name: string;
  size?: number;
  stroke?: number;
  style?: React.CSSProperties;
}

const Icon: React.FC<IconProps> = ({ name, size = 16, stroke = 1.6, style }) => {
  const p = {
    fill: 'none' as const,
    stroke: 'currentColor' as const,
    strokeWidth: stroke,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  const paths: Record<string, React.ReactNode> = {
    chat: <g {...p}><path d="M3 12.5a7 6 0 1 1 3.4 5.1L3 18.5l.9-3.1A6 6 0 0 1 3 12.5Z"/></g>,
    config: <g {...p}><circle cx="10" cy="10" r="2.4"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4"/></g>,
    route: <g {...p}><circle cx="4.5" cy="4.5" r="2"/><circle cx="4.5" cy="15.5" r="2"/><circle cx="15.5" cy="10" r="2"/><path d="M6.5 4.5h3.5a3.5 3.5 0 0 1 3.5 3.5v0M6.5 15.5h3.5a3.5 3.5 0 0 0 3.5-3.5v0"/></g>,
    gauge: <g {...p}><path d="M3 14a7 7 0 1 1 14 0"/><path d="M10 14l3.2-3.6"/><circle cx="10" cy="14" r="1"/></g>,
    send: <g {...p}><path d="M3.5 10h11M9.5 5l5 5-5 5"/></g>,
    plus: <g {...p}><path d="M10 4v12M4 10h12"/></g>,
    menu: <g {...p}><path d="M3 5h14M3 10h14M3 15h14"/></g>,
    min: <g {...p}><path d="M3 8h8"/></g>,
    max: <g {...p}><rect x="2.5" y="2.5" width="9" height="9" rx="1"/></g>,
    x: <g {...p}><path d="M3 3l8 8M11 3l-8 8"/></g>,
    check: <g {...p}><path d="M3 8.5l3 3 7-7"/></g>,
    chevron: <g {...p}><path d="M5 7l5 5 5-5"/></g>,
    chevronR: <g {...p}><path d="M7 5l5 5-5 5"/></g>,
    spark: <g {...p}><path d="M10 2.5l1.7 4.3 4.3 1.7-4.3 1.7L10 14.5l-1.7-4.3L4 8.5l4.3-1.7z"/></g>,
    bolt: <g {...p}><path d="M11 2.5L4.5 11h4l-1 6.5L15 9h-4z"/></g>,
    dollar: <g {...p}><path d="M10 2.5v15M13 5.5c-.8-1-2-1.4-3-1.4-1.7 0-3 1-3 2.4 0 3.4 6 1.6 6 5 0 1.5-1.4 2.5-3 2.5-1.2 0-2.4-.5-3.2-1.6"/></g>,
    clock: <g {...p}><circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 2"/></g>,
    brain: <g {...p}><path d="M8 3.5A2.5 2.5 0 0 0 5.5 6 2.2 2.2 0 0 0 4 8.2c0 .9.5 1.6 1.2 2-.1.3-.2.6-.2 1A2.5 2.5 0 0 0 8 13.5M8 3.5V16M8 3.5A2 2 0 0 1 12 4a2.5 2.5 0 0 1 2.5 2.5c.9.4 1.5 1.2 1.5 2.2 0 .8-.4 1.5-1 1.9.1.3.2.6.2.9A2.5 2.5 0 0 1 12 16"/></g>,
    layers: <g {...p}><path d="M10 2.5l7 3.5-7 3.5L3 6z"/><path d="M3 10l7 3.5L17 10M3 13.5L10 17l7-3.5"/></g>,
    filter: <g {...p}><path d="M3 4.5h14l-5.5 6.5v4.5l-3 1.5v-6z"/></g>,
    plug: <g {...p}><path d="M7 3v4M13 3v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3.5"/></g>,
    eye: <g {...p}><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/><circle cx="10" cy="10" r="2"/></g>,
    copy: <g {...p}><rect x="6" y="6" width="9" height="9" rx="1.5"/><path d="M12 6V4.5A1.5 1.5 0 0 0 10.5 3H5a1.5 1.5 0 0 0-1.5 1.5V11A1.5 1.5 0 0 0 5 12.5h1"/></g>,
    refresh: <g {...p}><path d="M15.5 6.5A6 6 0 1 0 16 11M15.5 3v3.5H12"/></g>,
    flag: <g {...p}><path d="M5 17V3M5 4h9l-2 3 2 3H5"/></g>,
    info: <g {...p}><circle cx="10" cy="10" r="7"/><path d="M10 9v4.5M10 6.6v.2"/></g>,
    warn: <g {...p}><path d="M10 3l7.5 13H2.5zM10 8v4M10 14.2v.1"/></g>,
    grid: <g {...p}><rect x="3" y="3" width="5.5" height="5.5" rx="1"/><rect x="11.5" y="3" width="5.5" height="5.5" rx="1"/><rect x="3" y="11.5" width="5.5" height="5.5" rx="1"/><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1"/></g>,
    history: <g {...p}><path d="M3 10a7 7 0 1 1 2 5M3 10V6.5M3 10h3.5M10 6.5V10l2.5 1.5"/></g>,
    edit: <g {...p}><path d="M13 4l3 3M3 17l1-4L13.5 3.5a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L7 16z"/></g>,
    attach: <g {...p}><path d="M14.5 8.5l-5.5 5.5a3 3 0 0 1-4.2-4.2l6-6a2 2 0 0 1 2.8 2.8l-6 6a1 1 0 0 1-1.4-1.4l5.3-5.3"/></g>,
    vision: <g {...p}><rect x="2.5" y="4" width="15" height="12" rx="2"/><circle cx="7" cy="9" r="1.6"/><path d="M2.5 14l4-3 3 2 3-3 5 4"/></g>,
    code: <g {...p}><path d="M7 6l-4 4 4 4M13 6l4 4-4 4"/></g>,
    text: <g {...p}><path d="M4 5h12M4 10h12M4 15h7"/></g>,
    scale: <g {...p}><path d="M10 3v14M5 7l5-4 5 4M3.5 7l-1.5 5h7l-1.5-5M12 7l-1.5 5h7l-1.5-5"/></g>,
    target: <g {...p}><circle cx="10" cy="10" r="7"/><circle cx="10" cy="10" r="3.5"/><circle cx="10" cy="10" r="0.6"/></g>,
    trash: <g {...p}><path d="M5 5h10M8 3h4M6 5v10a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V5M8 8v6M12 8v6"/></g>,
    folder: <g {...p}><path d="M3 7.5h3.5l1.5-2h9v11H3V7.5z"/></g>,
    proxy: <g {...p}><rect x="2" y="5" width="7" height="10" rx="1.5"/><rect x="11" y="3" width="7" height="6" rx="1.5"/><rect x="11" y="11" width="7" height="6" rx="1.5"/><path d="M9 10h2M9 14h2M9 6h2"/></g>,
  };

  return (
    <svg viewBox="0 0 20 20" width={size} height={size} style={style} aria-hidden="true">
      {paths[name] ?? null}
    </svg>
  );
};

export default Icon;
