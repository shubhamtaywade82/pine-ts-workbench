// Only resting size this many rows from the close can explain the move; farther is background.
const PRICE_REACH_ROWS = 8;
// A row smaller than this share of the local book is not worth a pulse.
const PROBE_MIN_FRACTION = 0.25;

/**
 * What a particle explains about price:
 * - trade: an aggressor consumed resting size and printed into price (ladder -> candle).
 * - pull: resting size left without trading, so price has less in its way (ladder -> candle).
 * - probe: price moved toward resting size and is leaning on it (candle -> ladder).
 */
export type FlowKind = "trade" | "pull" | "probe";
export type LadderSide = "bid" | "ask";

export interface FlowSeed {
  readonly key: number;
  readonly kind: FlowKind;
  readonly side: LadderSide;
  readonly quantity: number;
}

export interface FlowSeed {
  readonly key: number;
  readonly kind: FlowKind;
  readonly side: LadderSide;
  readonly quantity: number;
}

/** Resting size at `closeKey` and beyond that vanished without a print; the side is where it sat relative to price. */
export const pullSeed = (key: number, quantity: number, closeKey: number): FlowSeed => ({
  key, kind: "pull", side: key > closeKey ? "ask" : "bid", quantity,
});

/**
 * The wall price leans on after it moves: asks above on an up-move, bids below on a
 * down-move. Picks the largest row in reach, skipping it when it is small next to the local book.
 */
export const probeSeed = (
  move: { readonly up: boolean; readonly closeKey: number },
  rows: { readonly bids: readonly RowSize[]; readonly asks: readonly RowSize[] },
): FlowSeed | undefined => {
  const { up, closeKey } = move;
  const near = (row: RowSize): boolean => Math.abs(row.key - closeKey) <= PRICE_REACH_ROWS;
  const localMax = Math.max(0, ...rows.bids.filter(near).map((row) => row.quantity), ...rows.asks.filter(near).map((row) => row.quantity));
  let target: RowSize | undefined;
  for (const row of rows[up ? "asks" : "bids"]) {
    const ahead = up ? row.key > closeKey : row.key < closeKey;
    if (ahead && near(row) && row.quantity > (target?.quantity ?? 0)) target = row;
  }
  if (target === undefined || target.quantity < localMax * PROBE_MIN_FRACTION) return undefined;
  return { key: target.key, kind: "probe", side: up ? "ask" : "bid", quantity: target.quantity };
};

export interface RowSize { readonly key: number; readonly quantity: number }

export interface CauseInput {
  readonly bucketLabel: string | undefined;
  readonly closeKey: number | undefined;
  readonly lastPrice: number | undefined;
  /** Resting size that left each row without a print, over the activity window. */
  readonly pulled: ReadonlyMap<number, number>;
  readonly bids: readonly RowSize[];
  readonly asks: readonly RowSize[];
}

/** Turns book and price changes into the pull and probe particles that explain a move. */
export class FlowCauses {
  private label: string | undefined;
  private closeKey: number | undefined;
  private price: number | undefined;
  private direction = 0;
  private pulled = new Map<number, number>();

  public reset(): void {
    this.label = undefined;
    this.closeKey = undefined;
    this.price = undefined;
    this.direction = 0;
    this.pulled.clear();
  }

  public observe(input: CauseInput): FlowSeed[] {
    // New row width means new keys: diffing across it would invent pulls and moves.
    const comparable = input.bucketLabel === this.label;
    const up = this.leaning(input);
    const seeds = comparable ? this.diff(input, up) : [];
    this.label = input.bucketLabel;
    this.closeKey = input.closeKey;
    this.price = input.lastPrice;
    this.pulled = new Map(input.pulled);
    return seeds;
  }

  /**
   * Which way price is leaning, or undefined when it is not. A new close row counts at once; within
   * a row it takes two ticks the same way, so a last price bouncing between bid and ask stays quiet.
   */
  private leaning(input: CauseInput): boolean | undefined {
    const { closeKey, lastPrice } = input;
    const step = lastPrice === undefined || this.price === undefined ? 0 : Math.sign(lastPrice - this.price);
    const repeated = step !== 0 && step === this.direction;
    if (step !== 0) this.direction = step;
    if (closeKey !== undefined && this.closeKey !== undefined && closeKey !== this.closeKey) return closeKey > this.closeKey;
    return repeated ? step > 0 : undefined;
  }

  private diff(input: CauseInput, up: boolean | undefined): FlowSeed[] {
    const close = input.closeKey;
    if (close === undefined) return [];
    const seeds: FlowSeed[] = [];
    // Biggest first, so a pull cap downstream keeps the ones that matter.
    const pulled = [...input.pulled].sort((a, b) => b[1] - a[1]);
    for (const [key, quantity] of pulled) {
      const added = quantity - (this.pulled.get(key) ?? 0);
      if (added > 0 && Math.abs(key - close) <= PRICE_REACH_ROWS) seeds.push(pullSeed(key, added, close));
    }
    const probe = up === undefined ? undefined : probeSeed({ up, closeKey: close }, input);
    return probe === undefined ? seeds : [...seeds, probe];
  }
}
