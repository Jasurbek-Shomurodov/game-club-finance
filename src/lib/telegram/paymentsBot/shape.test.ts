import { describe, expect, it } from 'vitest';
import { BEEPUL_MESSAGE, CLICK_MESSAGE } from './__tests__/messages';
import { messageShape, SHAPE_MAX_LENGTH } from './shape';

describe('messageShape', () => {
  it('keeps the form, the currency and the status, and nothing about a person', () => {
    expect(messageShape(BEEPUL_MESSAGE)).toBe([
      '🔷 xxxxxx xxxxxx - xxxxx xxxx xxxx (#####)',
      '👤 xxxxxxxxx xxxxxxxx',
      '📱 ###*****####',
      '💳 ######******####',
      '🇺🇿 ## ###.## UZS',
      '🕓 ##:##:## ##.##.####',
      '🆔 ##x#######################',
      '✅ Успешно оплачен',
    ].join('\n'));
    expect(messageShape(CLICK_MESSAGE)).toContain('🇺🇿 ###,###.## сум');
  });

  it('masks letters and digits of any script, and names that begin like a known word', () => {
    expect(messageShape('Отказов Возвратов Суммаев')).toBe('xxxxxxx xxxxxxxxx xxxxxxx');
    expect(messageShape('٣४½ Ⓐ李 é')).toBe('### xx x');
    expect(messageShape('so‘m so\'m so\'mov')).toBe('so‘m so\'m xx\'xxx');
    expect(messageShape('a\u200Bb\tc\u0000')).toBe('xx xx');
  });

  it('never leaves a letter or digit outside the known words', () => {
    const left = messageShape(`${CLICK_MESSAGE}\n${BEEPUL_MESSAGE}`).replace(/сум|UZS|Успешно|подтвержден|оплачен|x/g, '');
    expect(left).not.toMatch(/[\p{L}\p{Nd}]/u);
  });

  it('is cut at the column\'s limit without halving an emoji', () => {
    const shape = messageShape('🆔'.repeat(5_000));
    expect(Array.from(shape)).toHaveLength(SHAPE_MAX_LENGTH);
    expect(shape.endsWith('🆔')).toBe(true);
  });
});
