import { NextResponse } from "next/server";
import { adminFetch } from "@/lib/shopify";

export const dynamic = "force-dynamic";

// Các mã voucher theo dõi realtime (key hiển thị -> mã thật trên Shopify).
const CODES: Record<string, string> = {
  HUSSIO20K: "HUSSIO20K",
  HUSSIO50K: "HUSSIO50K",
  HUSSIO100K: "HUSSIO100K",
};

const ORIGIN = "https://hussio.com";
const TTL = 15_000; // 15 giây: tránh gọi Shopify quá dày.

interface ByCodeResp {
  [alias: string]: {
    codeDiscount: { asyncUsageCount?: number; usageLimit?: number | null } | null;
  } | null;
}

let cache: { at: number; codes: Record<string, { used: number; total: number } | null> } | null =
  null;

async function fetchUsage() {
  const keys = Object.keys(CODES);
  const query =
    `{` +
    keys
      .map(
        (k, i) =>
          `c${i}: codeDiscountNodeByCode(code: ${JSON.stringify(CODES[k])}) { ` +
          `codeDiscount { ... on DiscountCodeBasic { asyncUsageCount usageLimit } } }`
      )
      .join("\n") +
    `}`;
  const data = await adminFetch<ByCodeResp>(query);
  const out: Record<string, { used: number; total: number } | null> = {};
  keys.forEach((k, i) => {
    const d = data[`c${i}`]?.codeDiscount;
    out[k] = d ? { used: d.asyncUsageCount || 0, total: d.usageLimit || 0 } : null;
  });
  return out;
}

function cors(res: NextResponse) {
  res.headers.set("Access-Control-Allow-Origin", ORIGIN);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export function OPTIONS() {
  return cors(new NextResponse(null, { status: 204 }));
}

// GET /api/usage -> { at, codes: { HUSSIO20K: { used, total }, ... } }
export async function GET() {
  try {
    if (!cache || Date.now() - cache.at > TTL) {
      cache = { at: Date.now(), codes: await fetchUsage() };
    }
    return cors(NextResponse.json(cache));
  } catch {
    return cors(NextResponse.json({ error: "unavailable" }, { status: 502 }));
  }
}
