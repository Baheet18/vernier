import { HermesAuthError } from "./errors.ts";

export const HERMES_URL = "https://hermes.pyth.network";
export const SOL_USD_FEED_HEX = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

export interface HermesParsedPrice {
  id: string;
  price: string;
  conf: string;
  expo: number;
  publishTime: number;
}

export interface HermesUpdate {
  binary: string[];
  encoding: string;
  parsed: HermesParsedPrice;
}

interface HermesResponse {
  binary?: { encoding?: string; data?: string[] };
  parsed?: Array<{
    id?: string;
    price?: { price?: string; conf?: string; expo?: number; publish_time?: number };
  }>;
}

/**
 * Pulls a signed SOL/USD update from Hermes whose publish time sits inside
 * the pool's 30 second settlement window.
 */
export class HermesSettlementClient {
  constructor(
    private readonly options: { baseUrl?: string; apiKey?: string } = {},
  ) {}

  async latest(feedId = SOL_USD_FEED_HEX): Promise<HermesUpdate> {
    return this.get(`/v2/updates/price/latest?${query(feedId)}`);
  }

  async atTimestamp(timestamp: number, feedId = SOL_USD_FEED_HEX): Promise<HermesUpdate> {
    return this.get(`/v2/updates/price/${timestamp}?${query(feedId)}`);
  }

  /**
   * Prefer a price that was actually published inside [settleTs, settleTs + window].
   * The timestamp route returns the update that was current at that second, so its
   * publish time can be earlier. Callers must still check publishTime.
   */
  async findUpdateInWindow(settleTs: number, windowSecs = 30, feedId = SOL_USD_FEED_HEX): Promise<HermesUpdate> {
    const end = settleTs + windowSecs;
    const latest = await this.latest(feedId);
    if (latest.parsed.publishTime >= settleTs && latest.parsed.publishTime <= end) return latest;

    for (let ts = settleTs; ts <= end; ts += 1) {
      try {
        const update = await this.atTimestamp(ts, feedId);
        if (update.parsed.publishTime >= settleTs && update.parsed.publishTime <= end) return update;
      } catch (error) {
        if (error instanceof HermesAuthError) throw error;
      }
    }
    throw new Error(
      `No Hermes SOL/USD update was published between ${settleTs} and ${end}. The on-chain refund opens five minutes after settlement.`,
    );
  }

  private async get(path: string): Promise<HermesUpdate> {
    const base = (this.options.baseUrl ?? HERMES_URL).replace(/\/$/, "");
    const headers: Record<string, string> = { accept: "application/json" };
    const apiKey = this.options.apiKey ?? process.env.PYTH_API_KEY;
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    const response = await fetch(`${base}${path}`, { headers });
    if (response.status === 401 || response.status === 403) throw new HermesAuthError();
    if (!response.ok) {
      throw new Error(`Hermes ${response.status} for ${path}: ${(await response.text()).slice(0, 180)}`);
    }
    return parseHermes(await response.json() as HermesResponse);
  }
}

function query(feedId: string): string {
  const id = feedId.replace(/^0x/, "");
  return `ids[]=${id}&parsed=true&encoding=base64`;
}

function parseHermes(body: HermesResponse): HermesUpdate {
  const parsed = body.parsed?.[0];
  const data = body.binary?.data ?? [];
  if (!parsed?.price?.price || parsed.price.expo === undefined || parsed.price.publish_time === undefined) {
    throw new Error("Hermes response did not include a parsed price");
  }
  if (data.length === 0) throw new Error("Hermes response did not include signed update bytes");
  return {
    binary: data,
    encoding: body.binary?.encoding ?? "base64",
    parsed: {
      id: parsed.id ?? "",
      price: parsed.price.price,
      conf: parsed.price.conf ?? "0",
      expo: parsed.price.expo,
      publishTime: parsed.price.publish_time,
    },
  };
}
