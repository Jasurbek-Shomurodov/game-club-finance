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
 * person's name). Any of them anywhere but in the payer's name wins over a
 * success phrase.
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

/** Whole refusal words, folded: these are never a person's name. */
const REFUSAL_WORDS = [
  'неуспешно', 'неудачно', 'отмена', 'отменен', 'отменена', 'отменено', 'отказ', 'отказано',
  'отклонен', 'отклонена', 'отклонено', 'аннулирован', 'аннулирована', 'аннулировано',
  'возврат', 'возвращен', 'возвращена', 'возвращено', 'ошибка', 'ожидание', 'ожидает', 'ожидается', 'обрабатывается',
  'cancelled', 'canceled', 'refund', 'refunded', 'reversed', 'failed', 'declined', 'rejected', 'pending', 'error',
];

/**
 * The whole words a masked message keeps, folded. Never a beginning of a word,
 * which could be the beginning of a customer's name.
 */
export const KEPT_WORDS: ReadonlySet<string> = new Set(['сум', 'сўм', "so'm", 'uzs', ...SUCCESS_WORDS, 'не', ...REFUSAL_WORDS]);

/** What stands before the payer's name on its line: 👤, or a label with a colon. */
const PAYER_LABEL = /👤|^[^\p{L}]*(?:плательщик|клиент|покупатель|отправитель|фамилия|имя|фио|ф\.\s?и\.\s?о\.?|payer|customer|client|sender|name|mijoz|to['‘’ʻʼ`´]lovchi|мижоз|тўловчи)\s*:/iu;

/** How a surname or a patronymic ends, folded. Of the words that begin like a refusal only plurals such as "возвратов" end so. */
const SURNAME = /(?:[ое]ва?|[иы]на?|[сц]к(?:ий|ая)|енко|[ое]в(?:ич|на)|[oe]va?|ina?|sk(?:iy|aya)|enko|[oe]v(?:ich|na))$/u;

const WORD = /[\p{L}\p{M}'‘’ʻʼ`´]+/gu;

/**
 * The line without the words of a payer's name, which can begin like a refusal
 * ("Кутилов", "Provalova"; "Ни" and "Не" are surnames too). After 👤 or a label
 * those are the words written as a name or ending like a surname; elsewhere
 * only the ones that end so, and only on a line whose words, two to four, all
 * have a capital. A whole refusal word is never a name: "👤 Возврат" refuses.
 */
export function withoutPayerName(line: string): string {
  const without = (text: string, isName: (word: string) => boolean) => (
    text.replace(WORD, (word) => (isName(word) && !REFUSAL_WORDS.includes(foldWord(word)) ? '' : word))
  );
  const surname = (word: string) => SURNAME.test(foldWord(word));
  const label = PAYER_LABEL.exec(line);
  if (label) {
    const name = label.index + label[0].length;
    return line.slice(0, name) + without(line.slice(name), (word) => surname(word) || /^\p{Lu}\p{Ll}+$/u.test(word));
  }
  const words = line.match(WORD) ?? [];
  const isName = words.length >= 2 && words.length <= 4 && words.every((word) => /^\p{Lu}/u.test(word));
  return isName ? without(line, surname) : line;
}

/** Whether one of the lines has a word, not a payer's name, that says the payment did not simply succeed. */
export const saysNotSuccessful = (lines: readonly string[]) => NOT_SUCCESSFUL.test(foldWord(lines.map(withoutPayerName).join('\n')));
