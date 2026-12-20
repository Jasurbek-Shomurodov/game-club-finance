/** Russian labels for expense categories in Telegram messages and reports. */
export const RUSSIAN_EXPENSE_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  rent: 'Аренда',
  salary: 'Зарплата',
  electricity: 'Электричество',
  internet: 'Интернет',
  repair: 'Ремонт',
  cleaning: 'Уборка',
  food_drinks: 'Еда / Напитки',
  hotdog: 'Хот-доги',
  marketing: 'Маркетинг',
  equipment: 'Оборудование',
  tax: 'Налог',
  correction: 'Исправление / ошибка',
  discount: 'Скидки и бонусы клиентам',
  supplies: 'Расходные материалы и хозтовары',
  investments: 'Инвестиции',
  shortage: 'Недостача',
  // Not an expense row: shortages repaid from salary, in profit with no cash (228).
  salaryRepaidShortages: 'Удержано из зарплаты за недостачи',
  other: 'Другое',
};
