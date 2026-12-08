/**
 * One vocabulary for "what does this colour mean", shared by icon chips,
 * tappable surfaces, meters and badges, so the same meaning is the same shade
 * on every page:
 *
 *   neutral      no meaning, structure only
 *   primary      ink: actions, debts repaid (the app's buttons are ink)
 *   club         the game club, and the current or selected thing (accent blue)
 *   info         informational, money still with the admin (teal)
 *   success      money in, profit, done
 *   danger       money out, loss, debt
 *   warning      needs attention (yellow)
 *   bar          the bar's side of the business (orange)
 *   playstation  PlayStation (pink)
 *   reserve      the owner's reserve and other set-aside money (purple)
 *
 * Info, warning and the money piles never carry meaning by colour alone: they
 * sit beside an icon and a label. Every hue's text shade reads at 4.5:1 on a
 * card and on its own tint in both themes (toneContrast.test.ts).
 */
export type Tone =
  | 'neutral'
  | 'primary'
  | 'club'
  | 'info'
  | 'success'
  | 'danger'
  | 'warning'
  | 'bar'
  | 'playstation'
  | 'reserve';

export interface ToneClasses {
  /** Loud text on a plain surface (a figure, a link). */
  text: string;
  /** Tinted tile behind an icon. */
  chip: string;
  /** Faint fill + hairline for a whole surface. */
  surface: string;
  /** Solid fill for a meter or a dot. */
  solid: string;
  /** Border and glow a tappable surface takes on hover. */
  hover: string;
}

export const toneClasses: Record<Tone, ToneClasses> = {
  neutral: {
    text: 'text-gray-950',
    chip: 'bg-gray-100 text-gray-600',
    surface: 'border-gray-200 bg-gray-50',
    solid: 'bg-gray-400',
    hover: 'hover:border-gray-300',
  },
  primary: {
    text: 'text-gray-950',
    chip: 'bg-gray-100 text-gray-900',
    surface: 'border-gray-200 bg-gray-100/60',
    solid: 'bg-gray-950',
    hover: 'hover:border-gray-400',
  },
  club: {
    text: 'text-accent-600',
    chip: 'bg-accent-50 text-accent-600',
    surface: 'border-accent-100 bg-accent-50/50',
    solid: 'bg-accent-500',
    hover: 'hover:border-accent-500/50',
  },
  info: {
    text: 'text-info-600',
    chip: 'bg-info-50 text-info-600',
    surface: 'border-info-100 bg-info-50/50',
    solid: 'bg-info-500',
    hover: 'hover:border-info-500/50',
  },
  success: {
    text: 'text-success-600',
    chip: 'bg-success-50 text-success-600',
    surface: 'border-success-100 bg-success-50/50',
    solid: 'bg-success-500',
    hover: 'hover:border-success-500/50',
  },
  danger: {
    text: 'text-danger-600',
    chip: 'bg-danger-50 text-danger-600',
    surface: 'border-danger-100 bg-danger-50/50',
    solid: 'bg-danger-500',
    hover: 'hover:border-danger-400/60',
  },
  warning: {
    text: 'text-warning-600',
    chip: 'bg-warning-50 text-warning-600',
    surface: 'border-warning-100 bg-warning-50/50',
    solid: 'bg-warning-500',
    hover: 'hover:border-warning-500/50',
  },
  bar: {
    text: 'text-orange-600',
    chip: 'bg-orange-50 text-orange-600',
    surface: 'border-orange-100 bg-orange-50/50',
    solid: 'bg-orange-500',
    hover: 'hover:border-orange-500/50',
  },
  playstation: {
    text: 'text-pink-600',
    chip: 'bg-pink-50 text-pink-600',
    surface: 'border-pink-100 bg-pink-50/50',
    solid: 'bg-pink-500',
    hover: 'hover:border-pink-500/50',
  },
  reserve: {
    text: 'text-purple-600',
    chip: 'bg-purple-50 text-purple-600',
    surface: 'border-purple-100 bg-purple-50/50',
    solid: 'bg-purple-500',
    hover: 'hover:border-purple-500/50',
  },
};
