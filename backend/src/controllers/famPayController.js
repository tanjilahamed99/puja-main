const crypto = require("crypto");
const asyncHandler = require("../utils/asyncHandler");
const Course = require("../models/Course");
const SpecificPujaPackage = require("../models/SpecificPujaPackage");
const FreeClass = require("../models/FreeClass");
const Enrollment = require("../models/Enrollment");
const FamPayOrder = require("../models/FamPayOrder");
const providers = require("../utils/providers");
const upigw = require("../utils/providers/upigateway");
const {
  HttpError,
  kindOf,
  gatewayCheckOrder,
  markOrderPaid,
  fulfillOrder,
  settlePaidOrder,
  validatePujaSlot,
} = require("../utils/famPay");

const MIN_DONATION = 10;

/* ───────────── 1. Create order (student clicks "Pay") ───────────── */
// POST /api/student/famgateway/create
// body: { amount, metadata: { courseId | packageId (+ booking) | isDonation (+ freeClassId) } }
exports.createFamPayOrder = asyncHandler(async (req, res) => {
  const { amount, metadata } = req.body;
  const { courseId, packageId, isDonation, freeClassId, booking } =
    metadata || {};

  console.log(metadata);

  let expectedAmount;
  const order = { user: req.user._id };

  if (courseId) {
    const course = await Course.findOne({ _id: courseId, status: "active" });
    if (!course) throw new HttpError(404, "Course not found or not available");

    const already = await Enrollment.findOne({
      student: req.user._id,
      course: course._id,
      status: { $ne: "cancelled" },
    });
    if (already)
      throw new HttpError(409, "You are already enrolled in this course");

    expectedAmount = Number(course.price);
    order.courseId = String(course._id);
  } else if (packageId) {
    const pkg = await SpecificPujaPackage.findOne({
      _id: packageId,
      status: "active",
    });
    if (!pkg)
      throw new HttpError(404, "Puja package not found or not available");

    if (!booking?.preferredDateTime) {
      throw new HttpError(400, "Please choose a date and time for your puja");
    }
    // Reject impossible slots BEFORE the student pays
    await validatePujaSlot(pkg, new Date(booking.preferredDateTime));

    expectedAmount = Number(pkg.price);
    order.packageId = String(pkg._id);
    order.booking = {
      participantInfo: booking.participantInfo || {},
      preferredDateTime: new Date(booking.preferredDateTime).toISOString(),
    };
  } else if (isDonation) {
    expectedAmount = Number(amount);
    if (!Number.isFinite(expectedAmount) || expectedAmount < MIN_DONATION) {
      throw new HttpError(400, `Minimum donation is ₹${MIN_DONATION}`);
    }
    if (freeClassId) {
      const fc = await FreeClass.findById(freeClassId);
      if (!fc) throw new HttpError(404, "Free class not found");
      order.freeClassId = String(fc._id);
    }
    order.isDonation = true;
  } else {
    throw new HttpError(400, "Invalid payment request");
  }

  if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) {
    throw new HttpError(400, "Invalid amount");
  }

  const provider = providers.active();
  let gw;
  try {
    gw = await provider.createOrder({
      amount: expectedAmount,
      customerName: req.user.name || "Student",
      customerEmail: req.user.email,
      note: order.courseId
        ? "Course"
        : order.packageId
          ? "Puja booking"
          : "Donation",
    });
  } catch (err) {
    if (err.statusCode) throw new HttpError(err.statusCode, err.message);
    throw err;
  }

  await FamPayOrder.create({
    ...order,
    provider: provider.name,
    orderId: gw.orderId,
    providerOrderNo: gw.providerOrderNo,
    expectedAmount,
  });

  res.json({
    order_id: gw.orderId,
    provider: provider.name,
    qr_url: gw.qrUrl,
    checkout_url: gw.checkoutUrl,
    upi_intent: gw.upiIntent,
    amount: gw.payAmount,
    expires_at_ist: gw.expiresAt,
  });
});

/* ───────────── 2. Verify (student's browser polls this) ───────────── */
// POST /api/student/famgateway/verify   body: { order_id }
// Once the payment is confirmed this ALSO creates the enrollment / booking /
// donation, so the browser doesn't need a second call.
exports.verifyFamPayPayment = asyncHandler(async (req, res) => {
  const { order_id } = req.body;
  if (!order_id) throw new HttpError(400, "Missing order_id");

  let done;
  try {
    done = await settlePaidOrder({ orderId: order_id, userId: req.user._id });
  } catch (err) {
    // 402 = not paid yet, 409 = being finalised: not errors, keep polling.
    if (err.statusCode === 402 || err.statusCode === 409) {
      return res.json({ success: false, pending: true, message: err.message });
    }
    // Paid, but an old puja order has no date saved: browser finishes it.
    if (err.code === "NEEDS_BOOKING") {
      return res.json({ success: true, needsBooking: true });
    }
    throw err;
  }

  res.json({
    success: true,
    kind: kindOf(done),
    amount: done.expectedAmount,
    enrollment: done.result?.enrollment || null,
    booking: done.result?.booking || null,
    donation: done.result?.donation || null,
    payment: done.result?.payment || null,
  });
});

/* ───────────── 3. Webhook (FamGateway calls this) ───────────── */
// Mounted in app.js with express.raw(): no login, no JSON parsing.
// Always answer 200 unless we want FamGateway to retry (it retries on non-2xx).
exports.famPayWebhook = async (req, res) => {
  try {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString("utf8")
      : JSON.stringify(req.body || {});

    // X-FamGateway-Signature = HMAC-SHA256(raw body) keyed with your API key
    const signature = req.get("X-FamGateway-Signature") || "";
    const expected = crypto
      .createHmac("sha256", process.env.FAMPAY_API_KEY || "")
      .update(rawBody)
      .digest("hex");
    const sigOk =
      signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));

    if (!sigOk) {
      console.warn("FamPay webhook: signature mismatch");
      if (process.env.STRICT_WEBHOOK_SIGNATURE === "true") {
        return res.status(401).send("Invalid signature");
      }
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return res.status(400).send("Bad JSON");
    }

    const orderId = payload.order_id || payload.data?.order_id;
    if (!orderId || payload.is_test) {
      console.log("FamPay webhook: test/ping ignored", orderId || "");
      return res.status(200).send("OK");
    }

    let rec = await FamPayOrder.findOne({ orderId: String(orderId) });
    if (!rec) {
      console.log("FamPay webhook: unknown order ignored", orderId);
      return res.status(200).send("OK");
    }

    if (!rec.paid) {
      let info;
      const claimsPaid =
        String(payload.status || "").toLowerCase() === "success";

      if (sigOk && claimsPaid) {
        // Authentic (signed by us-and-gateway key) and says paid
        info = payload;
      } else {
        // Unsigned / unclear: don't trust the body, ask the gateway
        const g = await gatewayCheckOrder(rec);
        if (!g.paid) {
          console.log("FamPay webhook: gateway says not paid", rec.orderId);
          return res.status(200).send("Not paid yet");
        }
        info = g.data;
      }

      try {
        rec = await markOrderPaid(rec, info);
      } catch (err) {
        // e.g. underpaid: retrying won't help, an admin must look at it
        console.error("FamPay webhook: cannot mark paid:", err.message);
        return res.status(200).send("Rejected");
      }
    }

    try {
      await fulfillOrder(rec.orderId);
    } catch (err) {
      if (err.code === "NEEDS_BOOKING") {
        // Browser will finish it with the puja details
        return res.status(200).send("OK (waiting for booking details)");
      }
      console.error("FamPay webhook: fulfilment failed:", err);
      return res.status(500).send("Fulfilment failed"); // gateway retries
    }

    return res.status(200).send("OK");
  } catch (err) {
    console.error("FamPay webhook error:", err);
    return res.status(500).send("Error");
  }
};

/* ───────────── 4. UPI Gateway webhook ───────────── */
// POST /api/webhooks/upigateway  (mounted in app.js with express.raw())
// Signature: X-Signature: t=<unix>,v1=HMAC_SHA256("<t>.<raw body>", webhook secret)
// Always 200 unless we want the gateway to retry (it retries non-2xx).
exports.upiGatewayWebhook = async (req, res) => {
  try {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString("utf8")
      : JSON.stringify(req.body || {});

    let ok = false;
    try {
      ok = upigw.verifyWebhookSignature(
        rawBody,
        req.get("X-Signature"),
        upigw.webhookSecret(),
      );
    } catch {
      ok = false;
    }
    if (!ok) {
      console.warn("UPI Gateway webhook: bad signature");
      return res.status(401).send("Invalid signature");
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return res.status(400).send("Bad JSON");
    }

    const d = payload.data || {};
    if (
      payload.event !== "order.paid" ||
      String(d.status).toLowerCase() !== "paid"
    ) {
      return res.status(200).send("Ignored"); // expired / review / etc.
    }

    let rec = d.client_order_id
      ? await FamPayOrder.findOne({
          orderId: String(d.client_order_id),
          provider: "upigateway",
        })
      : null;
    if (!rec) {
      console.log(
        "UPI Gateway webhook: unknown order ignored",
        d.client_order_id,
      );
      return res.status(200).send("OK");
    }

    if (!rec.paid) {
      try {
        rec = await markOrderPaid(rec, {
          amount: d.amount,
          payable_amount: d.payable_amount,
          utr: d.utr,
        });
      } catch (err) {
        console.error("UPI Gateway webhook: cannot mark paid:", err.message);
        return res.status(200).send("Rejected");
      }
    }

    try {
      await fulfillOrder(rec.orderId);
    } catch (err) {
      if (err.code === "NEEDS_BOOKING") return res.status(200).send("OK");
      console.error("UPI Gateway webhook: fulfilment failed:", err);
      return res.status(500).send("Fulfilment failed");
    }
    return res.status(200).send("OK");
  } catch (err) {
    console.error("UPI Gateway webhook error:", err);
    return res.status(500).send("Error");
  }
};
