// Shared application data types.

export type UserRole = 'owner' | 'admin' | 'viewer';
export const PAYMENT_METHODS = ['terminal', 'cash', 'card'] as const;
export type EntryPaymentMethod = (typeof PAYMENT_METHODS)[number];
/**
 * Methods an expense can name: the configurable ones, plus PlayStation money
 * (migration 114) and the club's US dollars (124) for Game Club expenses.
 */
export const EXPENSE_PAYMENT_METHODS = [...PAYMENT_METHODS, 'playstation', 'usd'] as const;
export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];
export type ExpensePaymentSource = 'game_club' | 'bar';
export const OWNER_WITHDRAWAL_SOURCES = ['game_club', 'bar'] as const;
export type OwnerWithdrawalSource = (typeof OWNER_WITHDRAWAL_SOURCES)[number];
/** Game Club money buckets an owner withdrawal can be taken from (migration 066). */
export const OWNER_WITHDRAWAL_PAYMENT_METHODS = ['cash', 'terminal', 'card', 'playstation'] as const;
export type OwnerWithdrawalPaymentMethod = (typeof OWNER_WITHDRAWAL_PAYMENT_METHODS)[number];
/** What the owner reserve holds money in: the Game Club methods, plus the club's US dollars (143). */
export const OWNER_RESERVE_METHODS = [...OWNER_WITHDRAWAL_PAYMENT_METHODS, 'usd'] as const;
export type OwnerReserveMethod = (typeof OWNER_RESERVE_METHODS)[number];
export type DebtStatus = 'unpaid' | 'partial' | 'paid';

export interface Profile {
  id: string;
  full_name: string;
  email: string | null;
  role: UserRole;
  /** Set when an owner rejected the access request (072); cleared when access is granted. */
  access_rejected_at: string | null;
  access_rejected_by: string | null;
  created_at: string;
  updated_at: string;
}

/** How a club records its bar each day (`clubs.stock_entry_mode`, migration 223). */
export type StockEntryMode = 'sold' | 'closing';

export interface Club {
  id: string;
  name: string;
  address: string | null;
  /** Club logo image (107); null shows the default badge. */
  logo_url?: string | null;
  business_day_start_hour?: number | null;
  enabled_payment_methods?: EntryPaymentMethod[] | null;
  /** Day of the month (1-31) the internet bill is due; read by Settings and the Telegram report (087). */
  internet_payment_day?: number | null;
  /** How staff record the bar (223): 'sold' = enter units sold, 'closing' = count closing stock, null = not chosen (name rule). */
  stock_entry_mode?: StockEntryMode | null;
  /** The business date from which Daily Cash has the QR field (243); null: off. */
  qr_income_from?: string | null;
  /** The business date from which Terminal comes from approved report photos (265); null: off. */
  terminal_reports_from?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ClubMembership {
  club_id: string;
  user_id: string;
  role: UserRole;
  feature_access?: string[] | null;
  created_at: string;
  updated_at: string;
  clubs?: Club | Club[] | null;
}

/** Units a bar product can be counted in (migration 263). */
export type ProductUnit = 'pcs' | 'g' | 'ml';

export interface Product {
  id: string;
  club_id: string;
  /** The main name: pictures, exports and reports use it. */
  name: string;
  /** The owner's name for the product in each app language; absent before 235, blank means the main name. */
  name_uz?: string | null;
  name_ru?: string | null;
  name_en?: string | null;
  category: string | null;
  sale_price: number;
  cost_price: number;
  current_stock: number;
  tracks_inventory?: boolean;
  /** Bought and counted but never sold: used up by tech cards (263). Absent before it. */
  is_ingredient?: boolean;
  /** What its stock, purchases and tech card amounts are counted in (263); absent means pieces. */
  unit?: ProductUnit;
  low_stock_threshold: number | null;
  sort_order?: number | null;
  is_active: boolean;
  is_deleted?: boolean;
  deleted_at?: string | null;
  /** Set by delete_stock_purchase when a delete does not restore its own cost_before (224); internal to that RPC. */
  purchase_deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** One source's payments inside a day's automatic QR amount (243), as they were when it was counted. */
export type QrServiceTotals = { name: string; count: number; total: number };

export interface DailyCashEntry {
  id: string;
  club_id: string;
  date: string;
  cash_income: number;
  terminal_income: number;
  card_income: number;
  playstation_income: number;
  /** The day's QR payments, apart from Terminal (243); null: a day without the QR field, or payments not counted yet (`qr_kind` auto). */
  qr_income?: number | null;
  /** Who sets the QR amount: `auto` the database from the payment groups, `manual` the admin; null: a day without the QR field. */
  qr_kind?: 'auto' | 'manual' | null;
  /** An automatic day's counted time range and its services; null otherwise. */
  qr_counted_from?: string | null;
  qr_counted_until?: string | null;
  qr_services?: QrServiceTotals[] | null;
  /** Where Terminal comes from (265): `report` the approved report photos, `missing` none was approved (Terminal is 0), `maintenance` written without a user; null: typed. */
  terminal_kind?: 'report' | 'missing' | 'maintenance' | null;
  comment: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** The count of the day's online payments its last save named (239); not among the columns the app reads. */
  payment_count_id?: string | null;
}

export interface StockPurchase {
  id: string;
  club_id: string;
  date: string;
  product_id: string;
  quantity: number;
  cost_price: number;
  sale_price: number | null;
  payment_method: string;
  comment: string | null;
  created_by: string | null;
  created_at: string;
  /** Paid in cash from collected bar money, not the bar till (migration 203); absent before it. */
  paid_from_collected?: boolean;
  /** The product's cost price just before this purchase was averaged in (224); null for older rows. */
  cost_before?: number | null;
  /** The product's stock just before this purchase was added (224); null for older rows. */
  stock_before?: number | null;
}

export interface DailyStockCount {
  id: string;
  club_id: string;
  date: string;
  product_id: string;
  previous_stock: number;
  added_today: number;
  closing_stock: number;
  sold_quantity: number;
  sale_price: number;
  cost_price: number;
  bar_income: number;
  bar_cost: number;
  bar_profit: number;
  /** Manual stock correction recorded with the count (034). */
  adjustment_quantity: number;
  adjustment_reason: string | null;
  adjustment_recorded_by: string | null;
  adjustment_recorded_at: string | null;
  giveaway_quantity?: number;
  giveaway_cost?: number;
  /** Cost of a shortage/expired write-off; included in bar_cost (migration 141). */
  writeoff_cost?: number;
  /** What shortage charges to staff brought back of writeoff_cost, capped at it; bar_cost is already net of it (migration 228). */
  charge_credit?: number;
  /** What the day's sales used of an ingredient by tech card (263); 0 for every other product. */
  recipe_used_quantity?: number;
  promotion_id?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A club bonus rule: `free_quantity` of `product_id` free for a bill of at least `min_spend`. */
export interface Promotion {
  id: string;
  club_id: string;
  product_id: string;
  name: string;
  free_quantity: number;
  min_spend: number;
  starts_on: string;
  ends_on: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Expense {
  id: string;
  club_id: string;
  date: string;
  amount: number;
  payment_method: string;
  payment_source: ExpensePaymentSource;
  /** Dollars spent and UZS per dollar, on an expense paid from the club's dollars (124); null otherwise. */
  usd_amount?: number | string | null;
  usd_rate?: number | string | null;
  category: string;
  comment: string | null;
  telegram_chat_id: string | null;
  telegram_message_id: number | null;
  /** The salary payment this expense mirrors (059); null for ordinary expenses. */
  salary_entry_id: string | null;
  /** Set on the expense a cash shortage writes (migration 135). */
  cash_shortage_id?: string | null;
  /** Paid from the owner reserve (migration 136), not from the month's money. */
  paid_from_reserve?: boolean;
  /** Paid from collected money, not the admin's till (169); absent before migration 169. */
  paid_from_collected?: boolean;
  /** The planned expense this payment counts against (091); null when none was picked. */
  preset_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface NewDebt {
  id: string;
  club_id: string;
  person_name: string;
  date: string;
  amount: number;
  paid_amount: number;
  remaining_amount: number;
  category: string | null;
  comment: string | null;
  status: DebtStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DebtPayment {
  id: string;
  club_id: string;
  debt_id: string;
  date: string;
  amount: number;
  payment_method: string;
  comment: string | null;
  /** Author; null for payments recorded before migration 086. */
  created_by: string | null;
  created_at: string;
}

export interface OwnerWithdrawal {
  id: string;
  club_id: string;
  /** First day of the calendar month represented by this withdrawal. */
  period_month: string;
  source: OwnerWithdrawalSource;
  /** Game Club only; null for Bar and for withdrawals recorded without a method. */
  payment_method?: OwnerWithdrawalPaymentMethod | null;
  amount: number;
  comment: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  /** Taken from collected money (218): it also lowered what collected money holds. Absent before 218. */
  paid_from_collected?: boolean;
  /** The business day the money left collected money (218); null for a month-profit withdrawal. */
  taken_on?: string | null;
  /** The Owner Profit form's request id (222), shared by the rows one save wrote; null before 222 and on older calls. */
  request_id?: string | null;
}

/**
 * Money the owner took out of the reserve's sums (218, an `owner_withdrawals`
 * row with source 'reserve'). It lowers what the reserve holds and is no
 * month's profit: no earned, withdrawn or left-to-take figure counts it.
 */
// A type, not an interface: it is a subset of `owner_withdrawals` columns, not a table of its own.
export type OwnerReserveWithdrawal = Pick<OwnerWithdrawal, 'id' | 'club_id' | 'amount' | 'comment' | 'period_month' | 'created_by' | 'created_at'> & {
  /** The business day the money left the reserve; `period_month` is its month's first day. */
  taken_on: string;
};

/** Unwithdrawn profit moved from one month into the next (migration 071). */
export interface OwnerProfitCarryover {
  id: string;
  club_id: string;
  /** First day of the month the money leaves. */
  from_month: string;
  /** First day of the following month, which receives the money. */
  to_month: string;
  source: OwnerWithdrawalSource;
  /** Required for Game Club; null for Bar. */
  payment_method: OwnerWithdrawalPaymentMethod | null;
  amount: number;
  comment: string | null;
  created_by: string;
  created_at: string;
}

export const CASH_SHORTAGE_REASONS = ['stolen', 'short_handover', 'unknown'] as const;
export type CashShortageReason = (typeof CASH_SHORTAGE_REASONS)[number];
/** Money a shortage can be missing from: Game Club methods include PlayStation, Bar does not. */
export type CashShortageMethod = 'cash' | 'terminal' | 'card' | 'playstation';

/** Money missing from the till (migration 135); owners read it, it writes its own `shortage` expense. */
export interface CashShortage {
  id: string;
  club_id: string;
  date: string;
  payment_source: OwnerWithdrawalSource;
  payment_method: CashShortageMethod;
  amount: number;
  reason: CashShortageReason;
  /** The salary employee held responsible, when known. */
  employee_id: string | null;
  comment: string;
  created_by: string;
  created_at: string;
}

/** Owner profit set aside in the club (migration 136): a deposit leaves a month, a return goes back into one. */
export interface OwnerReserveEntry {
  id: string;
  club_id: string;
  kind: 'deposit' | 'return';
  /** First day of the month whose owner profit the money leaves or joins. */
  period_month: string;
  source: OwnerWithdrawalSource;
  /** Required for Game Club; null for Bar. `usd` only on entries made from exchanges (143). */
  payment_method: OwnerReserveMethod | null;
  amount: number;
  comment: string | null;
  /** The collected business date that made this deposit (137); undone with that collection. */
  collection_date: string | null;
  /** The business day the money moved (162), inside `period_month`; absent before migration 162. */
  entry_date?: string | null;
  /** A deposit made from collected money, not the till (169); absent before migration 169. */
  from_collected?: boolean;
  /** The exchange this entry is the sums half of: dollars bought or sold inside the reserve (170). */
  paired_exchange_id?: string | null;
  created_by: string;
  created_at: string;
}

/** Ledgers whose edits and deletes are kept in the entry history (migration 111). */
export type AuditedTable =
  | 'daily_cash_entries'
  | 'expenses'
  | 'money_exchanges'
  | 'stock_purchases'
  | 'owner_withdrawals'
  | 'owner_profit_carryovers'
  | 'new_debts'
  | 'debt_payments'
  | 'daily_cash_collections'
  // Since migration 278: a month an owner closed.
  | 'month_closes'
  | 'cash_shortages'
  | 'owner_reserve_entries'
  | 'money_collections'
  // Logged since migration 183 (record_activity_audit): the bar, team access and club settings.
  | 'products'
  | 'daily_stock_counts'
  | 'promotions'
  | 'club_memberships'
  | 'clubs'
  | 'expense_presets'
  | 'salary_employees'
  | 'salary_entries';

/**
 * One creation, edit or delete of a club record (migrations 111 and 183);
 * owners read it, nobody writes it.
 */
export interface EntryAuditLog {
  id: number;
  club_id: string;
  table_name: AuditedTable;
  /** The entry's id (a team member's user id); null for collected ticks, keyed by club and date. */
  row_id: string | null;
  action: 'insert' | 'update' | 'delete';
  /** The row before the change; null for an insert. */
  old_row: Record<string, unknown> | null;
  /** The row after the change; null for a delete. */
  new_row: Record<string, unknown> | null;
  /** Null when a server job made the change or the user was removed. */
  changed_by: string | null;
  changed_at: string;
  /** Club business date of the change. */
  changed_on: string;
  /** A Telegram activity notice for this change is still to be sent (183). */
  notice_pending?: boolean;
}

/** Per-language texts of a public page (101) or offer (102). */
export type ShowcaseTranslations = Partial<Record<'headline' | 'tagline' | 'title' | 'description' | 'name' | 'branch' | 'landmark' | 'address', Partial<Record<'ru' | 'uz' | 'en', string>>>>;

export interface ClubShowcase {
  club_id: string;
  slug: string;
  is_published: boolean;
  headline: string | null;
  tagline: string | null;
  translations?: ShowcaseTranslations;
  hero_image_url: string | null;
  address: string | null;
  phone: string | null;
  opening_hours: string | null;
  telegram_url: string | null;
  instagram_url: string | null;
  email?: string | null;
  youtube_url?: string | null;
  /** The club's Yandex Maps place link (140). */
  yandex_maps_url?: string | null;
  /** The club's Google Maps place link (178). */
  google_maps_url?: string | null;
  /** Keys of what the club offers, from SHOWCASE_AMENITIES (178). */
  amenities?: string[];
  /** Photo links of the club, in display order (178). */
  gallery?: string[];
  /** Position among the owner's clubs on the brand page, lowest first (105). */
  sort_order?: number;
  updated_at: string;
}

export interface ShowcaseGame {
  id: string;
  club_id: string;
  title: string;
  genre: string | null;
  image_url: string | null;
  sort_order: number;
  created_at: string;
}

/** A PC zone, or a PlayStation zone whose pc_count is its number of consoles (104). */
export type ShowcaseZoneKind = 'pc' | 'playstation';

export interface ShowcasePcZone {
  id: string;
  club_id: string;
  kind?: ShowcaseZoneKind;
  name: string;
  /** Zone name per language (106). */
  translations?: ShowcaseTranslations;
  pc_count: number;
  console?: string | null;
  controllers?: number | null;
  cpu: string | null;
  gpu: string | null;
  ram: string | null;
  storage: string | null;
  monitor: string | null;
  monitor_size_inches: number | null;
  monitor_refresh_hz: number | null;
  mouse: string | null;
  keyboard: string | null;
  headset: string | null;
  chair: string | null;
  peripherals: string | null;
  price_per_hour: number | null;
  image_url: string | null;
  sort_order: number;
  created_at: string;
}

export interface ShowcaseBrand {
  owner_id: string;
  slug: string;
  name: string;
  tagline: string | null;
  translations?: ShowcaseTranslations;
  hero_image_url: string | null;
  telegram_url: string | null;
  instagram_url: string | null;
  phone?: string | null;
  email?: string | null;
  opening_hours?: string | null;
  youtube_url?: string | null;
  telegram_channel_url?: string | null;
  telegram_group_url?: string | null;
  is_published: boolean;
  updated_at: string;
}

export interface ShowcaseOffer {
  id: string;
  club_id: string;
  title: string;
  description: string | null;
  translations?: ShowcaseTranslations;
  badge: string | null;
  price: number | null;
  time_window: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
}

/** The owner bot's Telegram account for one app user (190); the user reads and deletes only their own. */
export interface OwnerTelegramLink {
  user_id: string;
  telegram_user_id: number;
  telegram_username: string | null;
  linked_at: string;
  /** Whether the person is told of failed pages; null while the database cannot keep it. */
  notify_page_failures: boolean | null;
}
