/**
 * FamGateway provider (https://famgateway.in).
 *
 * Both providers expose the same two functions so the rest of the payment code
 * doesn't care which one is active:
 *   createOrder(args) -> { orderId, providerOrderNo, qrUrl, checkoutUrl,
 *                          upiIntent, payAmount, expiresAt }
 *   checkOrder(rec)   -> { paid, status, data, message?, unreachable? }
 */
const BASE = "https://famgateway.in";

class ProviderError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function createOrder({ amount, customerName }) {
  let result;
  try {
    const response = await fetch(
      `${BASE}/api/qr.php?api_key=${encodeURIComponent(process.env.FAMPAY_API_KEY || "")}` +
        `&amount=${amount}` +
        `&customer_name=${encodeURIComponent(customerName || "Student")}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    result = await response.json();
  } catch (error) {
    console.error("FamGateway create request failed:", error.message);
    throw new ProviderError(502, "Payment gateway connection error");
  }

  if (result?.status !== "success" || !result.data?.order_id) {
    console.error("FamGateway create failed:", result);
    throw new ProviderError(400, "FamGateway generation failed");
  }

  const d = result.data;
  const payAmount = Number(d.payable_amount ?? d.amount ?? amount);

  let upiIntent = d.upi_intent || null;
  if (!upiIntent && d.upi_id) {
    upiIntent =
      `upi://pay?pa=${encodeURIComponent(d.upi_id)}` +
      `&pn=${encodeURIComponent(process.env.FAMPAY_PAYEE_NAME || "Payment")}` +
      `&am=${payAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(d.order_id)}`;
  }

  return {
    orderId: d.order_id,
    providerOrderNo: d.order_id,
    qrUrl: d.qr_url || null,
    checkoutUrl: d.checkout_url || null,
    upiIntent,
    payAmount,
    expiresAt: d.expires_at_ist || null,
  };
}

/**
 * GET /api/verify-order.php answers { status: "success" | "pending" | "expired",
 * data: {...} }. "success" means the money arrived (there is no data.status).
 */
async function checkOrder(rec) {
  const url =
    `${BASE}/api/verify-order.php` +
    `?api_key=${encodeURIComponent(process.env.FAMPAY_API_KEY || "")}` +
    `&order_id=${encodeURIComponent(rec.orderId)}`;

  let body;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    body = await r.json();
  } catch (err) {
    console.error("FamGateway verify request failed:", err.message);
    return { paid: false, unreachable: true, data: {} };
  }

  const data = body && typeof body.data === "object" && body.data ? body.data : {};
  const statusOk = String(body?.status || "").toLowerCase() === "success";
  const sameOrder = !data.order_id || String(data.order_id) === String(rec.orderId);

  if (!statusOk) console.log(`FamGateway order ${rec.orderId}: status=${body?.status}`);
  return { paid: statusOk && sameOrder, status: body?.status, data };
}

module.exports = { name: "famgateway", ProviderError, createOrder, checkOrder };
