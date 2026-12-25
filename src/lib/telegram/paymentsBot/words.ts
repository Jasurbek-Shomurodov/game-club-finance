/**
 * The words the payments bot knows in a payment service's message: currency,
 * success, and everything that says a payment did not (or not yet) go
 * through. Closed lists: any other wording is not understood and is flagged.
 */

/** Lower case, "ё" as "е" and every apostrophe the same, for comparing words. */
export const foldWord = (word: string) => word.toLowerCase().replaceAll('ё', 'е').replace(/[‘’ʻʼ`´]/g, "'");

/** Currency words as they are written, apostrophes of any kind. For building patterns. */
export const CURRENCY_PATTERN = "(?:сум|сўм|so['‘’ʻʼ`´]m|uzs)";

/** The only wordings of a successful payment, folded. */
export const SUCCESS_PHRASE = /(?<![\p{L}\p{N}])успешно (?:оплачен|подтвержден)[ао]?(?![\p{L}\p{N}])/gu;

const SUCCESS_WORDS = ['успешно', ...['оплачен', 'подтвержден'].flatMap((word) => [word, `${word}а`, `${word}о`])];

/**
 * A negation, or a word of cancelling, refund, failure or waiting, at the
 * start of a word (or as a whole word where the start alone could be a
 * person's name). Any of them anywhere wins over a success phrase.
 */
const NOT_SUCCESSFUL = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[
  // Russian
  '(?:не|нет|ни)(?![\\p{L}\\p{N}])', 'неуда', 'неуспе', 'неопла', 'неподтв', 'недоста', 'невозм',
  'отмен', 'отказ', 'отклон', 'отозв', 'аннул', 'возвра', 'возмещ', 'вернул', 'вернут', 'сторн',
  'ошиб', 'сбо[йя]', 'провал', 'просроч', 'истек', 'заблок', 'приостан', 'прерва',
  'ожида', 'обраба', 'обработ', 'в процессе', 'частичн',
  // English
  'not(?![\\p{L}\\p{N}])', 'un(?:success|paid|confirm)', 'cancel', 'refund', 'revers', 'chargeback', 'void(?:ed)?(?![\\p{L}\\p{N}])',
  'fail', 'declin', 'reject', 'error', 'expired', 'pending', 'waiting', 'processing', 'partial',
  // Uzbek, both scripts
  'bekor', 'qaytar', 'muvaffaqiyatsiz', 'rad etil', "to'lanma", 'amalga oshma', 'xato(?:lik)?(?![\\p{L}\\p{N}])', 'kutil', 'jarayonda',
  'бекор', 'қайтар', 'муваффақиятсиз', 'рад этил', 'тўланма', 'амалга ошма', 'хато(?:лик)?(?![\\p{L}\\p{N}])', 'кутил', 'жараёнда',
].map((word) => word.replaceAll('ё', 'е')).join('|')})`, 'u');

/** Whether the text (folded) has a word that says the payment did not simply succeed. */
export const saysNotSuccessful = (folded: string) => NOT_SUCCESSFUL.test(folded);

/**
 * The whole words a masked message keeps, folded. Never a beginning of a word,
 * which could be the beginning of a customer's name.
 */
export const KEPT_WORDS: ReadonlySet<string> = new Set([
  'сум', 'сўм', "so'm", 'uzs',
  ...SUCCESS_WORDS,
  'не', 'неуспешно', 'неудачно', 'отмена', 'отменен', 'отменена', 'отменено', 'отказ', 'отказано',
  'отклонен', 'отклонена', 'отклонено', 'аннулирован', 'аннулирована', 'аннулировано',
  'возврат', 'возвращен', 'возвращена', 'возвращено', 'ошибка', 'ожидание', 'ожидает', 'ожидается', 'обрабатывается',
  'cancelled', 'canceled', 'refund', 'refunded', 'reversed', 'failed', 'declined', 'rejected', 'pending', 'error',
]);
