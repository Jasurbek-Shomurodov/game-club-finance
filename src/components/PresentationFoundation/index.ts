/**
 * PresentationFoundation
 * ----------------------
 * Every reusable presentational building block lives here. Pages should
 * compose these instead of writing bespoke Tailwind class strings.
 *
 * Layout & surfaces: Card, CardHeader, CardBody, CardFooter, SectionHeading, PageHeader, TopBarSlotProvider
 * Actions:           Button, ButtonLink, IconButton, ActionMenu, Stepper, NavTab
 * Forms:             Field, Input, CurrencyInput, DecimalInput, Textarea, Select, NativeSelectOverlay, Checkbox, SearchInput, FilterMenu, NoteField/useEntryNoteGuard,
 *                    SegmentedControl, ChoiceList, DatePicker, DateRangePicker, MonthPicker, MonthScrubber
 * Progress:          NumberedSteps
 * Feedback:          InlineAlert, LoadErrorAlert, Toast/useToast, Modal, Drawer, ConfirmDialog/useConfirm, EmptyState, Disclosure, HelpButton,
 *                    Badge, Spinner, skeletons (page, table and chart shapes)
 * Data display:      MetricCard, AmountCard, StatTile (+ StatTileRow), DataTable, DetailList, DetailHero, Sparkline,
 *                    ProductImage (a bar product's picture; Avatar is for people)
 * Misc:              LanguageSwitcher, ThemeToggle
 */
export { ActionMenu, type ActionMenuItem, type ActionMenuProps } from './ActionMenu';
export { FilterMenu, type FilterMenuGroup, type FilterMenuOption, type FilterMenuProps } from './FilterMenu';
export { AVATAR_TINTS, Avatar, avatarTintOf, initialsOf, type AvatarProps, type AvatarTint } from './Avatar';
export { ChoiceList, type ChoiceListOption, type ChoiceListProps } from './ChoiceList';
export { ClubLogo, DEFAULT_CLUB_LOGO } from './ClubLogo';
export { CategoryIcon, type CategoryIconTone } from './CategoryIcon';
export { Badge, type BadgeVariant } from './Badge';
export { Button, ButtonLink, buttonClassName, type ButtonProps, type ButtonVariant, type ButtonSize } from './Button';
export { DatePicker, DateRangePicker, MonthPicker, PickerTodayProvider } from './CalendarPicker';
export { Card, CardBody, CardFooter, CardHeader, SectionHeading } from './Card';
export { ConfirmDialog, useConfirm } from './ConfirmDialog';
export { DataTable, type DataTableColumn, type DataTableGroup, type DataTableProps } from './DataTable';
export { DetailHero, DetailList, type DetailHeroProps, type DetailListItem, type DetailListProps } from './DetailList';
export { Disclosure, type DisclosureProps } from './Disclosure';
export { Drawer, type DrawerProps } from './Drawer';
export { EmptyState } from './EmptyState';
export {
  Checkbox,
  CurrencyInput,
  DecimalInput,
  Field,
  Input,
  NativeSelectOverlay,
  Select,
  Textarea,
  controlClassName,
  labelClassName,
} from './Field';
export { HelpButton } from './HelpButton';
export { IconButton } from './IconButton';
export { IconChip, type IconChipSize } from './IconChip';
export { TappableSurface, tappableClassName, type TappableCardProps } from './Tappable';
export { focusRingClassName, focusRingInsetClassName, highlightRingClassName } from './focusRing';
export { toneClasses, type Tone, type ToneClasses } from './tone';
export { InlineAlert, type InlineAlertVariant } from './InlineAlert';
export { LanguageSwitcher } from './LanguageSwitcher';
export { LoadErrorAlert, type LoadErrorAlertProps } from './LoadErrorAlert';
export { ThemeToggle } from './ThemeToggle';
export { AmountCard, MetricCard, MetricMoney, StatTile, StatTileRow, metricGridClassName, metricToneClassName, toneForAmount, type MetricTone } from './MetricCard';
export { Modal } from './Modal';
export { MonthScrubber, type MonthScrubberProps } from './MonthScrubber';
export { NumberedSteps, type NumberedStep, type NumberedStepsProps } from './NumberedSteps';
export { NavTab, type NavTabProps } from './NavTab';
export { NoteField, useEntryNoteGuard, type EntryNoteGuard, type NoteFieldProps } from './NoteField';
export { textEntryProps } from './textEntry';
export { PageHeader } from './PageHeader';
export { ProductImage, ProductImageSkeleton, type ProductImageProps, type ProductImageSize } from './ProductImage';
export { TopBarSlotProvider, useTopBarSlot } from './TopBarSlot';
export { SearchInput } from './SearchInput';
export { SegmentedControl, type SegmentedOption } from './SegmentedControl';
export {
  DetailListSkeleton,
  EmployeeCardGridSkeleton,
  FormSkeleton,
  MetricGridSkeleton,
  PageSkeleton,
  Skeleton,
  SkeletonStatus,
  TableSkeleton,
} from './Skeleton';
export {
  BalanceFlowChartSkeleton,
  CalendarSkeleton,
  ChartCardHeadingSkeleton,
  DonutCardSkeleton,
  DonutSkeleton,
  GlanceStatSkeleton,
  HeadingSkeleton,
  InOutChartCardSkeleton,
  InOutChartSkeleton,
  LegendPillsSkeleton,
  PlotSkeleton,
  SkeletonCard,
  type PlotSkeletonKind,
  type PlotSkeletonProps,
} from './ChartSkeletons';
export { Spinner } from './Spinner';
export { Stepper } from './Stepper';
export { TextLink, type TextLinkProps } from './TextLink';
export { IntentLink, type IntentLinkProps } from './IntentLink';
export { Toast, useToast, type ToastType } from './Toast';
export { stickyOffsetBelow, useElementHeight } from './useElementHeight';
export { Money } from './Money';
export { RollingText, rollingColumns } from './RollingText';
export { Sparkline, sparklinePaths, type SparklineProps } from './Sparkline';
export { PresenceCell, PresenceItem, mergePresence, presenceProps, useListPresence, type Presence, type PresenceEntry } from './listPresence';
