import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Theo dõi realtime 3 mã voucher Kho (key hiển thị -> mã thật trên Shopify).
const CODES = ["HUSSIO20K", "HUSSIO50K", "HUSSIO100K"];

const TTL = 15_000; // 15 giây: hạn chế gọi Shopify.

// Cho phép storefront hussio.com (và www) gọi chéo.
function originFor(req: Request): string {
  const o = req.headers.get("origin") || "";
  if (/^https:\/\/([a-z0-9-]+\.)?hussio\.com$/i.test(o)) return o;
  return "https://hussio.com";
}

function shop() {
  return process.env.SHOPIFY_SHOP || process.env.SHOPIFY_STORE_DOMAIN || "";
}
function version() {
  return process.env.SHOPIFY_API_VERSION || "2026-10";
}

// Token lấy qua client_credentials của app voucher-live (scope read_discounts).
let token: string | null = null;
let tokenExp = 0;
async function getToken(): Promise<string> {
  if (token && Date.now() < tokenExp) return token;
  const res = await fetch(`https://${shop()}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: process.env.SHOPIFY_CLIENT_ID,
      client_secret: process.env.SHOPIFY_CLIENT_SECRET,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("token " + res.status);
  const j = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new Error("no token");
  token = j.access_token;
  tokenExp = Date.now() + (j.expires_in ? j.expires_in * 1000 - 60_000 : 3_600_000);
  return token;
}

interface ByCode {
  [alias: string]: {
    codeDiscount: { asyncUsageCount?: number; usageLimit?: number | null } | null;
  } | null;
}

async function fetchUsage() {
  const t = await getToken();
  const query =
    `{` +
    CODES.map(
      (c, i) =>
        `c${i}: codeDiscountNodeByCode(code: ${JSON.stringify(c)}) { ` +
        `codeDiscount { ... on DiscountCodeBasic { asyncUsageCount usageLimit } } }`
    ).join("\n") +
    `}`;
  const res = await fetch(`https://${shop()}/admin/api/${version()}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": t },
    body: JSON.stringify({ query }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("graphql " + res.status);
  const j = (await res.json()) as { data?: ByCode };
  const out: Record<string, { used: number; total: number } | null> = {};
  CODES.forEach((c, i) => {
    const d = j.data?.[`c${i}`]?.codeDiscount;
    out[c] = d ? { used: d.asyncUsageCount || 0, total: d.usageLimit || 0 } : null;
  });
  return out;
}

let cache: { at: number; codes: Record<string, { used: number; total: number } | null> } | null =
  null;

function cors(res: NextResponse, req: Request) {
  res.headers.set("Access-Control-Allow-Origin", originFor(req));
  res.headers.set("Vary", "Origin");
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export function OPTIONS(req: Request) {
  return cors(new NextResponse(null, { status: 204 }), req);
}

// GET /api/usage -> { at, codes: { HUSSIO20K: { used, total }, ... } }
export async function GET(req: Request) {
  try {
    if (!cache || Date.now() - cache.at > TTL) {
      cache = { at: Date.now(), codes: await fetchUsage() };
    }
    return cors(NextResponse.json(cache), req);
  } catch {
    return cors(NextResponse.json({ error: "unavailable" }, { status: 502 }), req);
  }
}
