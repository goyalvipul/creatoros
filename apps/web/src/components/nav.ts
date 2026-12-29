import {
  CalendarDays,
  Clapperboard,
  FolderKanban,
  Cpu,
  Bot,
  Handshake,
  HardDrive,
  Home,
  Inbox,
  Layers,
  LineChart,
  Lightbulb,
  MessagesSquare,
  Workflow,
  Plug,
  Settings,
  ContactRound,
  Share2,
} from 'lucide-react';

export type RibbonStage = 'home' | 'create' | 'produce' | 'publish' | 'grow' | 'system';

export const NAV = [
  { href: '/', label: 'Home', v5: 'Today', ribbon: 'Today', group: 'work', stage: 'home', icon: Home },
  {
    href: '/today',
    label: 'Inbox & Today',
    v5: 'Inbox & Tasks',
    ribbon: 'My Queue',
    group: 'work',
    stage: 'home',
    icon: Inbox,
  },
  {
    href: '/content',
    label: 'Content',
    v5: 'Content',
    ribbon: 'Ideas',
    group: 'work',
    stage: 'create',
    icon: Lightbulb,
  },
  {
    href: '/creator-profiles',
    label: 'Creator profiles',
    v5: 'Creator profiles',
    ribbon: 'Creator Profiles',
    group: 'system',
    stage: 'create',
    icon: ContactRound,
  },
  {
    href: '/production',
    label: 'Production',
    v5: 'Production',
    ribbon: 'Projects',
    group: 'work',
    stage: 'produce',
    icon: Clapperboard,
  },
  {
    href: '/agents',
    label: 'Agent Studio',
    v5: 'Agent Studio',
    ribbon: 'Agent Studio',
    group: 'work',
    stage: 'produce',
    icon: Bot,
  },
  {
    href: '/comfy',
    label: 'ComfyUI',
    v5: 'Creative Studio',
    ribbon: 'Creative Studio',
    group: 'work',
    stage: 'produce',
    icon: Cpu,
  },
  {
    href: '/library',
    label: 'Library',
    v5: 'Library',
    ribbon: 'Media Library',
    group: 'work',
    stage: 'produce',
    icon: FolderKanban,
  },
  {
    href: '/publishing',
    label: 'Publishing',
    v5: 'Publishing',
    ribbon: 'Publishing',
    group: 'work',
    stage: 'publish',
    icon: Share2,
  },
  {
    href: '/calendar',
    label: 'Calendar',
    v5: 'Calendar',
    ribbon: 'Calendar',
    group: 'work',
    stage: 'publish',
    icon: CalendarDays,
  },
  {
    href: '/socials',
    label: 'Socials',
    v5: 'Socials',
    ribbon: 'Inbox & Socials',
    group: 'grow',
    stage: 'publish',
    icon: MessagesSquare,
  },
  {
    href: '/channels',
    label: 'Channels',
    v5: 'Channels',
    ribbon: 'Channels',
    group: 'system',
    stage: 'publish',
    icon: Layers,
  },
  {
    href: '/collaborations',
    label: 'Collaborations',
    v5: 'Collaborations',
    ribbon: 'Deals & Invoices',
    group: 'grow',
    stage: 'grow',
    icon: Handshake,
  },
  {
    href: '/analytics',
    label: 'Analytics',
    v5: 'Analytics',
    ribbon: 'Analytics',
    group: 'grow',
    stage: 'grow',
    icon: LineChart,
  },
  {
    href: '/workflows',
    label: 'Workflows',
    v5: 'Workflows',
    ribbon: 'Automations',
    group: 'grow',
    stage: 'grow',
    icon: Workflow,
  },
  {
    href: '/storage',
    label: 'Storage & Devices',
    v5: 'Storage & Devices',
    ribbon: 'Storage & Devices',
    group: 'system',
    stage: 'system',
    icon: HardDrive,
  },
  {
    href: '/integrations',
    label: 'Integrations',
    v5: 'Integrations',
    ribbon: 'Integrations',
    group: 'system',
    stage: 'system',
    icon: Plug,
  },
  {
    href: '/settings',
    label: 'Settings',
    v5: 'Settings',
    ribbon: 'Settings',
    group: 'system',
    stage: 'system',
    icon: Settings,
  },
] as const;

export const NAV_GROUPS = [
  { id: 'work', label: 'Your work' },
  { id: 'grow', label: 'Grow & operate' },
  { id: 'system', label: 'System & settings' },
] as const;

/** Navigation groups mirroring the real Kemokem ribbon tagline: CREATE · PRODUCE · PUBLISH · GROW. */
export const RIBBON_GROUPS: readonly {
  id: RibbonStage;
  label: string;
  step?: string;
  collapsible?: boolean;
}[] = [
  { id: 'home', label: '' },
  { id: 'create', label: 'Create', step: 'Step 1' },
  { id: 'produce', label: 'Produce', step: 'Step 2' },
  { id: 'publish', label: 'Publish', step: 'Step 3' },
  { id: 'grow', label: 'Grow', step: 'Step 4' },
  { id: 'system', label: 'System & Setup', collapsible: true },
];

export function stageForPath(path: string): { stage: RibbonStage; label: string } {
  if (path === '/') return { stage: 'home', label: 'Today' };
  const hit = NAV.find((n) => n.href !== '/' && (path === n.href || path.startsWith(`${n.href}/`)));
  if (!hit) return { stage: 'home', label: 'Workspace' };
  const group = RIBBON_GROUPS.find((g) => g.id === hit.stage);
  const label = group?.step ? `${group.step} · ${group.label}` : group?.label || 'Home';
  return { stage: hit.stage, label };
}

/** Only the owner can open these. Editors and viewers keep Home, Inbox & Today, Content, Production and Library. */
export const OWNER_ONLY = [
  '/publishing',
  '/calendar',
  '/collaborations',
  '/socials',
  '/workflows',
  '/agents',
  '/comfy',
  '/analytics',
  '/channels',
  '/creator-profiles',
  '/storage',
  '/integrations',
  '/settings',
] as const;

/** Viewers also stay out of the inbox queue and the media library. */
const VIEWER_HIDDEN = ['/today', '/library'] as const;

export function navFor(role?: string) {
  if (role === 'OWNER') return NAV;
  const hidden: readonly string[] = role === 'VIEWER' ? [...OWNER_ONLY, ...VIEWER_HIDDEN] : OWNER_ONLY;
  return NAV.filter((n) => !hidden.includes(n.href));
}

export function canOpen(role: string | undefined, path: string) {
  if (role === 'OWNER') return true;
  const blocked = role === 'VIEWER' ? [...OWNER_ONLY, ...VIEWER_HIDDEN] : OWNER_ONLY;
  return !blocked.some((href) => path === href || path.startsWith(`${href}/`));
}
