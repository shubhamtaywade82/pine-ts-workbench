import type { Venue } from "./terminal-venue";

/** Binance spot taker fee is 0.1% per side; ignoring costs flatters every short-horizon signal. */
export const SPOT_ROUND_TRIP_COST_BPS = 20;
/**
 * USDⓈ-M perpetuals: 0.05% taker per side, a regular user's rate in Binance's futures fee FAQ
 * (updated 2026-05-01; check the live fee table for the current rate):
 * https://www.binance.com/en/support/faq/binance-futures-fee-structure-fee-calculations-360033544231
 * Maker fills (0.02%), BNB and VIP discounts would lower it; slippage and funding are not included.
 */
export const PERP_ROUND_TRIP_COST_BPS = 10;

export const roundTripCostBps = (venue: Venue): number => (venue === "perp" ? PERP_ROUND_TRIP_COST_BPS : SPOT_ROUND_TRIP_COST_BPS);

/** Same rate from a journal key, where perpetuals carry the ".P" suffix. */
export const costBpsForScope = (symbol: string): number => roundTripCostBps(symbol.endsWith(".P") ? "perp" : "spot");
