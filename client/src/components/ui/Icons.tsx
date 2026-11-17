import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & {
  size?: number;
};

export const MessageIcon = (props: IconProps) => (
  <BaseIcon {...props}><path d="M20 11.5a8 8 0 0 1-8 8H5l-3 2v-10a9 9 0 1 1 18 0Z" /><path d="M7 9h10M7 13h6" /></BaseIcon>
);

export const FeedIcon = (props: IconProps) => (
  <BaseIcon {...props}><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M7 2h10M8 15h8M8 17.5h5" /><rect x="8" y="9" width="8" height="3" rx="1" /></BaseIcon>
);

export const MoreIcon = (props: IconProps) => <BaseIcon {...props}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></BaseIcon>;
export const PlusIcon = (props: IconProps) => <BaseIcon {...props}><circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" /><path d="M12 7v10M7 12h10" stroke="var(--plus-icon-cutout, white)" strokeWidth="2.5" /></BaseIcon>;
export const EditIcon = (props: IconProps) => <BaseIcon {...props}><path d="m15 5 4 4M4 20l5-1L20 8a2.8 2.8 0 0 0-4-4L5 15l-1 5ZM12 20h8" /></BaseIcon>;
export const CameraIcon = (props: IconProps) => <BaseIcon {...props}><path d="M8 5 9.5 3h5L16 5h4a2 2 0 0 1 2 2v12H2V7a2 2 0 0 1 2-2Z" /><circle cx="12" cy="12" r="4" /></BaseIcon>;
export const PictureIcon = (props: IconProps) => <BaseIcon {...props}><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></BaseIcon>;
export const PaletteIcon = (props: IconProps) => <BaseIcon {...props}><path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.3 1.5 1.5 0 0 1 1.1-2.5H18a3 3 0 0 0 3-3C21 7 17 3 12 3Z" /><circle cx="7.5" cy="10" r="1" /><circle cx="11" cy="7" r="1" /><circle cx="15.5" cy="8.5" r="1" /></BaseIcon>;
export const EyeIcon = (props: IconProps) => <BaseIcon {...props}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></BaseIcon>;
export const UploadIcon = (props: IconProps) => <BaseIcon {...props}><path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6" /></BaseIcon>;
export const TrashIcon = (props: IconProps) => <BaseIcon {...props}><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" /></BaseIcon>;
export const ReplyIcon = (props: IconProps) => <BaseIcon {...props}><path d="m9 4-6 6 6 6M3 10h10a8 8 0 0 1 8 8v2" /></BaseIcon>;
export const CopyIcon = (props: IconProps) => <BaseIcon {...props}><rect x="8" y="8" width="12" height="13" rx="2" /><path d="M16 8V3H3v13h5" /></BaseIcon>;
export const SendIcon = (props: IconProps) => <BaseIcon {...props}><path d="m3 3 19 9-19 9 4-9-4-9ZM7 12h15" /></BaseIcon>;
export const ArchiveIcon = (props: IconProps) => <BaseIcon {...props}><path d="M4 8v12h16V8M9 12h6" /><rect x="2" y="3" width="20" height="5" rx="1" /></BaseIcon>;
export const PinIcon = (props: IconProps) => <BaseIcon {...props}><path d="m8 3 8 0-1 7 4 4H5l4-4-1-7ZM12 14v8" /></BaseIcon>;
export const MuteIcon = (props: IconProps) => <BaseIcon {...props}><path d="M9 18a3 3 0 0 0 6 0M18 13V8a6 6 0 0 0-9-5M6 6v7l-2 4h13M3 3l18 18" /></BaseIcon>;
export const UnreadIcon = (props: IconProps) => <BaseIcon {...props}><path d="M21 11v9H3V5h10M3 6l9 8 5-4" /><circle cx="19" cy="5" r="3" /></BaseIcon>;

const BaseIcon = ({ size = 24, children, ...props }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...props}
  >
    {children}
  </svg>
);

export const BoltIcon = (props: IconProps) => (
  <BaseIcon {...props}><path d="M14 2 4.5 14H11l-1 8 9.5-13H13l1-7Z" fill="currentColor" stroke="none" /></BaseIcon>
);

export const TopicsIcon = (props: IconProps) => (
  <BaseIcon {...props}>{[3, 10, 17].flatMap(x => [3, 10, 17].map(y => <rect key={`${x}-${y}`} x={x} y={y} width="4" height="4" rx=".8" fill="currentColor" stroke="none" />))}</BaseIcon>
);

export const CoinIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M8.5 12c0-2.4 1.6-4 3.5-4s3.5 1.6 3.5 4-1.6 4-3.5 4-3.5-1.6-3.5-4z" />
    <path d="M12 8v8" />
  </BaseIcon>
);

export const BellIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M18 16H6l1.5-2.5V11a4.5 4.5 0 0 1 9 0v2.5L18 16z" />
    <path d="M9.5 16a2.5 2.5 0 0 0 5 0" />
  </BaseIcon>
);

const gearPath = 'M10 1.5h4l.7 2.5 2 .9 2.3-1.2 2.8 2.8-1.2 2.3.9 2 2.5.7v4l-2.5.7-.9 2 1.2 2.3-2.8 2.8-2.3-1.2-2 .9-.7 2.5h-4l-.7-2.5-2-.9-2.3 1.2L.2 20.5l1.2-2.3-.9-2L-2 15.5v-4l2.5-.7.9-2L.2 6.5 3 3.7l2.3 1.2 2-.9.7-2.5Z';
export const SettingsIcon = ({ size = 30, ...props }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 36 32" fill="currentColor" aria-hidden="true" {...props}>
    <g transform="translate(3 0) scale(.86)"><path d={gearPath + ' M15.6 13.5a3.6 3.6 0 1 0-7.2 0 3.6 3.6 0 0 0 7.2 0Z'} fillRule="evenodd" /></g>
    <g transform="translate(22 18) scale(.49)"><path d={gearPath + ' M15.6 13.5a3.6 3.6 0 1 0-7.2 0 3.6 3.6 0 0 0 7.2 0Z'} fillRule="evenodd" /></g>
  </svg>
);
export const SeasonIcon = (props: IconProps) => (
  <BaseIcon {...props} strokeWidth={2}>
    <path d="m7 3 5 3 5-3v7l-5 3-5-3V3Z" fill="currentColor" stroke="none" />
    <circle cx="12" cy="16" r="5" />
    <path d="m12 12.5 1 2 2.2.3-1.6 1.6.4 2.2-2-1-2 1 .4-2.2-1.6-1.6 2.2-.3 1-2Z" fill="currentColor" stroke="none" />
    <path d="M4 10c-2 4-1 8 3 11M20 10c2 4 1 8-3 11" />
  </BaseIcon>
);

export const TrophyIcon = (props: IconProps) => (
  <BaseIcon {...props} strokeWidth={2}>
    <path d="M7 3h10v6a5 5 0 0 1-10 0V3Z" fill="currentColor" stroke="none" />
    <path d="M7 5H3v3a4 4 0 0 0 4 4M17 5h4v3a4 4 0 0 1-4 4M12 14v5M8 21h8M9 19h6" />
  </BaseIcon>
);

export const ShieldIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M12 3l7 3v6c0 4.2-3 7.2-7 9-4-1.8-7-4.8-7-9V6l7-3z" />
  </BaseIcon>
);

export const GamepadIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <rect x="3.5" y="9" width="17" height="7.5" rx="3.2" />
    <path d="M8.5 12.8h3M10 11.3v3" />
    <circle cx="16.5" cy="12" r="1" />
    <circle cx="18.5" cy="14" r="1" />
  </BaseIcon>
);

export const ChartIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M4 19h16" />
    <path d="M7 16v-4" />
    <path d="M12 16V8" />
    <path d="M17 16v-6" />
  </BaseIcon>
);

export const WifiIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M5 9a11 11 0 0 1 14 0" />
    <path d="M8 12a7 7 0 0 1 8 0" />
    <path d="M11 15a3 3 0 0 1 2 0" />
    <circle cx="12" cy="18" r="1" fill="currentColor" stroke="none" />
  </BaseIcon>
);

export const ChevronRightIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M9 5l7 7-7 7" />
  </BaseIcon>
);

export const ArrowLeftIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M15 6l-6 6 6 6" />
  </BaseIcon>
);

export const XIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M6 6l12 12" />
    <path d="M18 6L6 18" />
  </BaseIcon>
);

export const CheckIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M5 12.5l4.2 4.2L19 7" />
  </BaseIcon>
);

export const SearchIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-3.5-3.5" />
  </BaseIcon>
);

export const CalendarIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <rect x="4" y="6" width="16" height="14" rx="2" />
    <path d="M8 4v4M16 4v4M4 10h16" />
  </BaseIcon>
);

export const CrownIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M4 17l2-10 6 5 6-5 2 10H4z" />
    <path d="M4 17h16v2H4z" />
    <circle cx="6" cy="7" r="1" />
    <circle cx="12" cy="9" r="1" />
    <circle cx="18" cy="7" r="1" />
  </BaseIcon>
);

export const FlagIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M5 4v16" />
    <path d="M6 5h9l-1.5 3L15 11H6z" />
  </BaseIcon>
);

export const SparklesIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M12 3l1.5 3.5L17 8l-3.5 1.5L12 13l-1.5-3.5L7 8l3.5-1.5L12 3z" />
    <path d="M5 15l1 2 2 1-2 1-1 2-1-2-2-1 2-1 1-2z" />
  </BaseIcon>
);

export const MedalIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <circle cx="12" cy="14" r="4" />
    <path d="M8 3h8l-2 5h-4L8 3z" />
  </BaseIcon>
);

export const LifebuoyIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3" />
    <path d="M4.9 4.9l3 3M16.1 16.1l3 3M19.1 4.9l-3 3M7.9 16.1l-3 3" />
  </BaseIcon>
);

export const PlayIcon = ({ size = 28, ...props }: IconProps) => (
  <BaseIcon size={size} {...props} strokeWidth={2}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="m10 7.5 6.5 4.5-6.5 4.5v-9Z" fill="currentColor" stroke="none" />
  </BaseIcon>
);

export const UsersIcon = (props: IconProps) => {
  const fillColor = props.fill ?? 'none';
  return (
    <BaseIcon {...props}>
      <circle cx="9" cy="7" r="2.5" fill={fillColor} />
      <circle cx="16" cy="10" r="2.5" fill={fillColor} />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <path d="M12.5 19a4.5 4.5 0 0 1 8 0" />
    </BaseIcon>
  );
};

export const StarIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M12 3l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16l-5.2 2.9 1-5.8L3.6 9l5.8-.8L12 3z" />
  </BaseIcon>
);

export const UserIcon = (props: IconProps) => {
  const fillColor = props.fill ?? 'none';
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="8" r="3.5" fill={fillColor} />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </BaseIcon>
  );
};

export const BookIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M4 5h11a3 3 0 0 1 3 3v11H7a3 3 0 0 0-3 3V5z" />
    <path d="M7 5v14" />
  </BaseIcon>
);

export const ScrollIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <path d="M8 5h8a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V7a2 2 0 0 1 2-2z" />
    <path d="M9 9h6M9 13h6" />
  </BaseIcon>
);

export const GlobeIcon = (props: IconProps) => (
  <BaseIcon {...props}>
    <circle cx="12" cy="12" r="8" />
    <path d="M4 12h16" />
    <path d="M12 4a12 12 0 0 1 0 16" />
    <path d="M12 4a12 12 0 0 0 0 16" />
  </BaseIcon>
);

export default BaseIcon;

export const RefreshIcon = (props: IconProps) => (
  <BaseIcon {...props}><path d="M20 7v5h-5M4 17v-5h5M5.5 8a7.2 7.2 0 0 1 12-2L20 9M4 15l2.5 3a7.2 7.2 0 0 0 12-2" /></BaseIcon>
);

export const EmojiIcon = (props: IconProps) => <BaseIcon {...props}><circle cx="12" cy="12" r="9" /><path d="M8 14a4 4 0 0 0 8 0" /><path d="M8 9h.01M16 9h.01" /></BaseIcon>;
export const ClockIcon = (props: IconProps) => <BaseIcon {...props}><circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" /></BaseIcon>;
export const ChallengeIcon = (props: IconProps) => <BaseIcon {...props}>
  <path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6m-3 3 4 4m-1 1 2-2M14.5 6.5 18 3h3v3l-3.5 3.5M9.5 14.5 6.5 17.5M5 13l6 6m-3-3-4 4m-1-1 2 2" />
</BaseIcon>;
export const LeafIcon = (props: IconProps) => <BaseIcon {...props}><path d="M20 3c-1 7 2 13-5 16-5 2-10-1-10-6C5 7 12 8 20 3ZM3 21l12-10" /></BaseIcon>;
export const AppleIcon = (props: IconProps) => <BaseIcon {...props}><path d="M12 7c-6-4-11 2-8 9 2 6 5 5 8 4 3 1 6 2 8-4 3-7-2-13-8-9ZM12 7c0-3 2-5 5-5M12 7 9 3" /></BaseIcon>;
export const HeartIcon = (props: IconProps) => <BaseIcon {...props}><path d="M12 21 4 13C-3 6 6-2 12 5c6-7 15 1 8 8l-8 8Z" /></BaseIcon>;
