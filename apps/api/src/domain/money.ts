export const euro = (cents: number) => `€${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const euroWhole = (eur: number) => `€${eur.toLocaleString("en-GB")}`;

/** "€45" for whole euros, "€45.50" otherwise. */
export const euroInText = (cents: number) => (cents % 100 === 0 ? euroWhole(cents / 100) : euro(cents));

/** `days` working days after `from` (Monday to Friday), at the same time of day. */
export function addWorkingDays(from: Date, days: number): Date {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

/**
 * One night's price by the apartment's size: the bookings carry no nightly price, so a suggestion
 * reads the list price of an apartment that size. A person still sets the amount.
 */
export const NIGHT_PRICE_EUR: Record<number, number> = { 1: 120, 2: 180, 3: 240 };
export const nightPriceEur = (bedrooms: number) => NIGHT_PRICE_EUR[bedrooms] ?? NIGHT_PRICE_EUR[3]! + (bedrooms - 3) * 60;

export const SUGGESTED_REFUND_PERCENT = 25;

/** Fixie's suggestion in whole euros. */
export const suggestedRefundEur = (bedrooms: number) => Math.round((nightPriceEur(bedrooms) * SUGGESTED_REFUND_PERCENT) / 100);
