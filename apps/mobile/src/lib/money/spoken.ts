import type { TFunction } from 'i18next';
import { moneyParts } from './index';

/**
 * Screen-reader text for an amount, e.g. "12 euros con 50 céntimos" / "1 euro" / "menos 3 euros".
 * TalkBack reads "12,50 €" inconsistently across voices, so amounts are spelled out, with
 * singular and plural forms resolved by i18next.
 */
export function spokenMoney(cents: number, t: TFunction): string {
  const p = moneyParts(cents);
  const euros = t('money.euros', { count: p.euros });
  const text = p.cents === 0 ? euros : t('money.spoken', { euros, cents: t('money.cents', { count: p.cents }) });
  return p.negative ? t('money.minus', { amount: text }) : text;
}
