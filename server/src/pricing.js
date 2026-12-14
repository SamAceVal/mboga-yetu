import { num } from './db.js';

/** Buyer price = farm price + commission, rounded UP to the price step (tracker: CEILING(H*(1+rate), step)). */
export function buyerPrice(farmPrice, settings) {
  const rate = num(settings, 'commission_rate');
  const step = num(settings, 'price_rounding') || 1;
  return Math.ceil((farmPrice * (1 + rate)) / step - 1e-9) * step;
}

export function deliveryFee(buyerType, settings) {
  if (buyerType === 'Vendor') return num(settings, 'delivery_fee_vendor');
  if (buyerType === 'Household') return num(settings, 'delivery_fee_household');
  return 0;
}

/**
 * The visible split for an order: what the farmers, the rider and Mboga Yetu each get.
 * Matches the tracker: earns = total charged - farmer payouts - rider pay - refund.
 */
export function orderSplit(order, items) {
  const farmers = {};
  for (const it of items) {
    farmers[it.farmer_id] = (farmers[it.farmer_id] || 0) + it.qty * it.farm_price;
  }
  const farmerTotal = Object.values(farmers).reduce((a, b) => a + b, 0);
  const platform = order.total_charged - farmerTotal - order.rider_pay - (order.refund || 0);
  return { farmers, farmer_total: farmerTotal, rider: order.rider_pay, platform, refund: order.refund || 0 };
}
