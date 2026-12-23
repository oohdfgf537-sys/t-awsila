// Pure server-side discount arithmetic. All values are whole LYD.
// Use only with a trusted, server-generated fare, never a fare supplied by a client.
export function normalizeCode(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw new Error('INVALID_COUPON');
  return code;
}

export function calculateDiscount(campaign, fareLYD, nowMs, usageExists = false) {
  const int = Number.isSafeInteger;
  if (!int(fareLYD) || fareLYD < 5 || !int(nowMs)) throw new Error('INVALID_FARE');
  if (!campaign || campaign.enabled !== true || !int(campaign.expiresAtMs)
      || campaign.expiresAtMs <= nowMs || usageExists) throw new Error('COUPON_UNAVAILABLE');
  const {type, value, maxDiscountLYD, minFareLYD, maxUses, usedCount, usedDiscountLYD} = campaign;
  if (!['percent','fixed'].includes(type) || !int(value) || value < 1
      || value > (type === 'percent' ? 100 : 100)
      || !int(maxDiscountLYD) || maxDiscountLYD < 1 || maxDiscountLYD > 100
      || !int(minFareLYD) || minFareLYD < 5 || minFareLYD > 10000
      || !int(maxUses) || maxUses < 1 || maxUses > 10000
      || !int(usedCount) || usedCount < 0 || usedCount >= maxUses
      || !int(usedDiscountLYD) || usedDiscountLYD < 0 || usedDiscountLYD > usedCount * maxDiscountLYD)
    throw new Error('COUPON_UNAVAILABLE');
  if (fareLYD < minFareLYD) throw new Error('MINIMUM_FARE');
  // No fractional LYD, no negative or zero cash fare in this rollout.
  const raw = type === 'percent' ? Math.floor(fareLYD * value / 100) : value;
  const discountLYD = Math.min(raw, maxDiscountLYD, fareLYD - 1);
  if (discountLYD < 1) throw new Error('COUPON_UNAVAILABLE');
  return {fareLYD, discountLYD, customerPayLYD: fareLYD - discountLYD};
}
