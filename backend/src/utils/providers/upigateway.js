const crypto = require("crypto");

class ProviderError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function config() {
  const url = String(process.env.UPIGW_URL || "").replace(/\/+$/, "");
  const key = process.env.UPIGW_API_KEY;
  const secret = process.env.UPIGW_API_SECRET;
  if (!url || !key || !secret) {
    console.error("UPI Gateway is not configured (UPIGW_URL / UPIGW_API_KEY / UPIGW_API_SECRET)");
    throw new ProviderError(503, "Online payments are not available right now");
  }
  return { url, headers: { "X-Api-Key": key, "X-Api-Secret": secret } };
}

async function createOrder({ amount, customerName, customerEmail, note }) {
  const { url, headers } = config();

  // Our own reference. The gateway accepts [A-Za-z0-9_-], max 64 chars, and
  // refuses a duplicate, so retries can never create two orders.
  const clientOrderId = `pj_${crypto.randomBytes(16).toString("hex")}`;

  const body = {
    amount: Number(amount).toFixed(2),
    client_order_id: clientOrderId,
  };
  if (customerName) body.customer_name = String(customerName).slice(0, 100);
  if (customerEmail) body.customer_email = String(customerEmail).slice(0, 255);
  if (note) body.note = String(note).slice(0, 50);
  if (process.env.UPIGW_QR_METHOD === "normal" || process.env.UPIGW_QR_METHOD === "unique") {
    body.qr_method = process.env.UPIGW_QR_METHOD;
  }

  let res;
  let json;
  try {
    res = await fetch(`${url}/api/v1/orders`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "Idempotency-Key": clientOrderId,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    json = await res.json();
  } catch (err) {
    console.error("UPI Gateway create request failed:", err.message);
    throw new ProviderError(502, "Payment gateway connection error");
  }

  if (!res.ok || !json?.success || !json.data?.order_id) {
    console.error("UPI Gateway create failed:", res.status, json);
    // 409 = every unique amount near this price is taken right now
    if (res.status === 409) {
      throw new ProviderError(
        409,
        "Many payments are in progress right now. Please try again in a minute.",
      );
    }
    throw new ProviderError(502, "Could not start the payment. Please try again.");
  }

  const d = json.data;
  return {
    orderId: clientOrderId,
    providerOrderNo: d.order_id,
    // The gateway serves a QR PNG only for plain UPI accounts. Hosted
    // providers (Paytm PG / PhonePe PG) have no QR and no intent link: the
    // customer pays on the hosted page (checkoutUrl) instead.
    qrUrl: d.upi_intent ? `${url}/api/pay/${encodeURIComponent(d.order_id)}/qr` : null,
    checkoutUrl: d.payment_url || null,
    upiIntent: d.upi_intent || null,
    payAmount: Number(d.payable_amount ?? d.amount),
    expiresAt: d.expires_at || null,
  };
}

// The gateway rate-limits its API per key, and one student polls every few
// seconds, so remember each answer briefly.
const recent = new Map();
const CACHE_MS = 2500;

async function checkOrder(rec) {
  const hit = recent.get(rec.orderId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const value = await fetchStatus(rec);
  if (!value.unreachable) {
    recent.set(rec.orderId, { at: Date.now(), value });
    if (recent.size > 500) {
      for (const [k, v] of recent) if (Date.now() - v.at > CACHE_MS) recent.delete(k);
    }
  }
  return value;
}

async function fetchStatus(rec) {
  const { url, headers } = config();

  let res;
  let json;
  try {
    // Accepts our client_order_id as well as the gateway's own order number.
    res = await fetch(`${url}/api/v1/orders/${encodeURIComponent(rec.orderId)}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    json = await res.json();
  } catch (err) {
    console.error("UPI Gateway status request failed:", err.message);
    return { paid: false, unreachable: true, data: {} };
  }

  if (!res.ok || !json?.success || !json.data) {
    console.error("UPI Gateway status error:", res.status, json?.message || "");
    return { paid: false, unreachable: res.status >= 429, data: {} };
  }

  const d = json.data;
  const status = String(d.status || "").toLowerCase();
  if (d.client_order_id && String(d.client_order_id) !== String(rec.orderId)) {
    console.error("UPI Gateway status for the wrong order", d.client_order_id, rec.orderId);
    return { paid: false, status: "mismatch", data: {} };
  }

  const info = {
    amount: d.amount,
    payable_amount: d.payable_amount,
    utr: d.utr || undefined,
  };

  if (status === "paid") return { paid: true, status, data: info };

  const messages = {
    review:
      "We have your payment details and the merchant is confirming them. This can take a little while, you don't need to pay again.",
    expired:
      "This payment session has expired. Please start a new payment. If you already paid, contact support with your order ID.",
    failed: "The payment failed. Please try again.",
  };
  return {
    paid: false,
    status,
    data: info,
    message:
      messages[status] ||
      "We haven't received your payment yet. If you paid with a UPI app, open the payment page and submit your UTR (transaction number) so it can be confirmed.",
  };
}

/**
 * Verify X-Signature = "t=<ts>,v1=<hex>" where v1 = HMAC-SHA256("<ts>.<raw body>").
 * Same rules as the gateway: only t and v1, v1 is 64 hex chars, and the
 * timestamp must be within 5 minutes (stops replays of old requests).
 */
function verifyWebhookSignature(rawBody, header, secret, toleranceSeconds = 300) {
  if (!header || !secret) return false;

  const parts = {};
  for (const pair of String(header).split(",")) {
    const bits = pair.trim().split("=");
    if (bits.length !== 2 || !bits[0] || !bits[1]) return false;
    if (!["t", "v1"].includes(bits[0]) || bits[0] in parts) return false;
    parts[bits[0]] = bits[1].trim();
  }
  if (!/^\d+$/.test(parts.t || "") || !/^[0-9a-fA-F]{64}$/.test(parts.v1 || "")) {
    return false;
  }
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(parts.t)) > toleranceSeconds) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${parts.t}.${rawBody}`)
    .digest("hex");
  return crypto.timingSafeEqual(
    Buffer.from(expected),
    Buffer.from(parts.v1.toLowerCase()),
  );
}

function webhookSecret() {
  return process.env.UPIGW_WEBHOOK_SECRET || process.env.UPIGW_API_SECRET || "";
}

module.exports = {
  name: "upigateway",
  ProviderError,
  createOrder,
  checkOrder,
  verifyWebhookSignature,
  webhookSecret,
  clearCache: () => recent.clear(), // for tests
};
