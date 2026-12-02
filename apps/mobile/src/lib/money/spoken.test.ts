import { createInstance, type TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en';
import es from '@/i18n/es';
import { spokenMoney } from './spoken';

async function translator(lng: 'es' | 'en'): Promise<TFunction> {
  const i18n = createInstance();
  await i18n.init({ lng, resources: { es: { translation: es }, en: { translation: en } } });
  return i18n.t;
}

describe('spokenMoney', () => {
  it('spells amounts out in Spanish with singular and plural forms', async () => {
    const t = await translator('es');
    expect(spokenMoney(1250, t)).toBe('12 euros con 50 céntimos');
    expect(spokenMoney(100, t)).toBe('1 euro');
    expect(spokenMoney(101, t)).toBe('1 euro con 1 céntimo');
    expect(spokenMoney(-300, t)).toBe('menos 3 euros');
    expect(spokenMoney(5, t)).toBe('0 euros con 5 céntimos');
  });

  it('spells amounts out in English', async () => {
    const t = await translator('en');
    expect(spokenMoney(1250, t)).toBe('12 euros and 50 cents');
    expect(spokenMoney(101, t)).toBe('1 euro and 1 cent');
    expect(spokenMoney(-100, t)).toBe('minus 1 euro');
  });
});
