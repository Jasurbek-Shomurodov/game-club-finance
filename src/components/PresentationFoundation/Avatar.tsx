import { cn } from '@/lib/utils';

export interface AvatarProps {
  /** The name; the first letters of up to two words are shown. */
  name: string;
  size?: 'sm' | 'md' | 'lg';
  /** `primary` for people, `neutral` for an object that has no picture of its own. Ignored when `tint` is set. */
  tone?: 'primary' | 'neutral';
  /**
   * People only: a soft colour picked from the name (`avatarTintOf`), so the same
   * person has the same colour in every list. Objects leave it off.
   */
  tint?: boolean;
  className?: string;
}

const sizeClasses = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
};

/** The five soft tints a person's avatar can take, all from existing hue scales. */
export const AVATAR_TINTS = ['accent', 'info', 'pink', 'purple', 'orange'] as const;
export type AvatarTint = (typeof AVATAR_TINTS)[number];

/** Each tint is the scale's 50 fill, 700 text (4.5:1 or more, toneContrast.test.ts) and 100 ring. */
const tintClasses: Record<AvatarTint, string> = {
  accent: 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-100',
  info: 'bg-info-50 text-info-700 ring-1 ring-inset ring-info-100',
  pink: 'bg-pink-50 text-pink-700 ring-1 ring-inset ring-pink-100',
  purple: 'bg-purple-50 text-purple-700 ring-1 ring-inset ring-purple-100',
  orange: 'bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-100',
};

const toneClasses = {
  primary: 'bg-primary-50 text-primary-700 ring-1 ring-inset ring-primary-100',
  neutral: 'bg-gray-100 text-gray-600',
};

export function initialsOf(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toUpperCase();
}

/**
 * The tint for a person's name: a stable hash (FNV-1a over the name's code
 * points, case and spacing ignored) picks one of `AVATAR_TINTS`, so the same
 * name always gets the same tint, on every page and every load.
 */
export function avatarTintOf(name: string): AvatarTint {
  const key = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  let hash = 0x811c9dc5;
  for (const char of key) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return AVATAR_TINTS[hash % AVATAR_TINTS.length];
}

/**
 * Initials badge for people. Decorative: the name is always shown next to it.
 * A bar product is shown by its picture: use `ProductImage`.
 */
export function Avatar({ name, size = 'md', tone = 'primary', tint = false, className }: AvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold',
        tint ? tintClasses[avatarTintOf(name)] : toneClasses[tone],
        sizeClasses[size],
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
