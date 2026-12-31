import { createTranslator } from 'next-intl';
import { expect, it } from 'vitest';
import en from './en.json';
import ru from './ru.json';
import uz from './uz.json';

/** Copy that named pieces before ingredients had units (migration 263): in pieces it reads word for word as it did. */
const before = {
  en: ['Buy 5 pcs', 'Delete the purchase of 5 pcs of Cola from 1 Dec? Its quantity will be subtracted from current stock.', 'Quantity (pcs)', 'A write-off of 5 pcs is already recorded for this product. You can only add to it with the same reason; ask the owner to reduce or remove it.', '5 pcs of 2 products', '5 pcs · 10', 'Delete this product? Its remaining 5 units will be written off'],
  ru: ['Купить 5 шт', 'Удалить закупку Cola (5 шт) от 1 Dec? Это количество будет вычтено из текущего остатка.', 'Количество (шт)', 'Для этого товара уже записано списание 5 шт.', '5 шт, 2 товара', '5 шт · 10', 'Удалить этот товар? Оставшиеся 5 шт. будут списаны'],
  uz: ['5 dona olish', '1 Dec sanadagi Cola xaridi (5 dona) oʻchirilsinmi? Bu miqdor joriy qoldiqdan ayriladi.', 'Miqdor (dona)', 'Bu mahsulot uchun 5 dona hisobdan chiqarish allaqachon yozilgan.', '5 dona, 2 ta mahsulot', '5 dona · 10', 'Bu mahsulot oʻchirilsinmi? Qolgan 5 dona hisobdan chiqariladi'],
};

it.each([['en', en], ['ru', ru], ['uz', uz]] as const)('reads as before for pieces in %s, and names grams', (locale, messages) => {
  const t = createTranslator({ locale, messages: messages as typeof en });
  const copy = (unit: 'pcs' | 'g') => {
    const label = t(`common.productUnits.${unit}`);
    return [
      t('stockPurchase.suggestBuy', { count: '5', unit: label }),
      t('stockPurchase.deleteConfirmDetailed', { quantity: '5', unit: label, product: 'Cola', date: '1 Dec' }),
      t('closingStock.writeOffQuantity', { unit: label }),
      t('closingStock.writeOffOwnerOnlyChange', { quantity: '5', unit: label }),
      t('salaries.shortageCharge.coversValue', { units: `5 ${label}`, products: 2 }),
      t('salaries.shortageCharge.lineValue', { units: `5 ${label}`, amount: '10' }),
      t('products.deleteConfirmWithStock', { amount: unit === 'pcs' ? t('products.stockUnits', { count: '5' }) : `5 ${label}` }),
    ];
  };
  copy('pcs').forEach((text, index) => expect(text.startsWith(before[locale][index]), `${text} / ${before[locale][index]}`).toBe(true));
  const grams = t('common.productUnits.g');
  for (const text of copy('g')) expect(text).toContain(grams);
});
