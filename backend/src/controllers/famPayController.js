const crypto = require("crypto");
const mongoose = require("mongoose");
const Course = require("../models/Course");
const SpecificPujaPackage = require("../models/SpecificPujaPackage");

const FAM_BASE = "https://famgateway.in";
const MIN_DONATION = 10;

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const famPayOrderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    courseId: { type: String },
    packageId: { type: String },
    isDonation: { type: Boolean, default: false },
    freeClassId: { type: String },
    expectedAmount: { type: Number, required: true },
    paid: { type: Boolean, default: false },
    used: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const FamPayOrder =
  mongoose.models.FamPayOrder ||
  mongoose.model("FamPayOrder", famPayOrderSchema);

// Ask FamGateway directly whether an order is paid
async function isOrderPaidAtGateway(orderId) {
  const r = await fetch(
    `${FAM_BASE}/api/verify-order.php?api_key=${encodeURIComponent(process.env.FAMPAY_API_KEY)}&order_id=${encodeURIComponent(orderId)}`,
  );
  const result = await r.json();
  return result.status === "success" && result.data?.status === "PAID";
}

// ---------------- 1. Create order ----------------
exports.createFamPayOrder = asyncHandler(async (req, res) => {
  const { amount, metadata } = req.body;
  const { courseId, packageId, isDonation, freeClassId } = metadata || {};

  let payableAmount;

  if (courseId) {
    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });
    payableAmount = Number(course.price);
  } else if (packageId) {
    const pkg = await SpecificPujaPackage.findById(packageId);
    if (!pkg)
      return res.status(404).json({ message: "Puja package not found" });
    payableAmount = Number(pkg.price);
  } else if (isDonation) {
    payableAmount = Number(amount);
    if (!Number.isFinite(payableAmount) || payableAmount < MIN_DONATION) {
      return res
        .status(400)
        .json({ message: `Minimum donation is ₹${MIN_DONATION}` });
    }
  } else {
    return res.status(400).json({ message: "Invalid payment request" });
  }

  if (!Number.isFinite(payableAmount) || payableAmount <= 0) {
    return res.status(400).json({ message: "Invalid amount" });
  }

  try {
    const apiKey = process.env.FAMPAY_API_KEY;

    const response = await fetch(
      `${FAM_BASE}/api/qr.php?api_key=${encodeURIComponent(apiKey)}` +
        `&amount=${payableAmount}` +
        `&customer_name=${encodeURIComponent(req.user.name || "Student")}`,
    );
    const result = await response.json();

    if (result.status !== "success" || !result.data?.order_id) {
      console.error("FamGateway create failed:", result);
      return res.status(400).json({ message: "FamGateway generation failed" });
    }

    const d = result.data;
    console.log("FamGateway order data:", d); // check fields once, then remove

    const payAmount = Number(d.payable_amount ?? d.amount ?? payableAmount);

    // Deep link that opens GPay / PhonePe / Paytm on mobile
    let upiIntent = d.upi_intent || null;
    if (!upiIntent && d.upi_id) {
      upiIntent =
        `upi://pay?pa=${encodeURIComponent(d.upi_id)}` +
        `&pn=${encodeURIComponent(process.env.FAMPAY_PAYEE_NAME || "Payment")}` +
        `&am=${payAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(d.order_id)}`;
    }

    await FamPayOrder.create({
      orderId: d.order_id,
      user: req.user._id,
      courseId,
      packageId,
      isDonation: !!isDonation,
      expectedAmount: payableAmount,
      freeClassId,
    });

    return res.json({
      order_id: d.order_id,
      qr_url: d.qr_url,
      checkout_url: d.checkout_url || null,
      upi_intent: upiIntent,
      amount: payAmount,
    });
  } catch (error) {
    console.error("FamGateway Error:", error);
    return res
      .status(500)
      .json({ message: "Payment gateway connection error" });
  }
});

// ---------------- 2. Verify (called from your frontend) ----------------
exports.verifyFamPayPayment = asyncHandler(async (req, res) => {
  const { order_id } = req.body;
  if (!order_id) return res.status(400).json({ message: "Missing order_id" });

  const record = await FamPayOrder.findOne({ orderId: order_id });
  if (!record || String(record.user) !== String(req.user._id)) {
    return res.status(404).json({ message: "Order not found" });
  }
  if (record.used) {
    return res
      .status(400)
      .json({ message: "This payment was already used for a booking." });
  }

  try {
    if (!record.paid) {
      const paid = await isOrderPaidAtGateway(order_id);
      if (!paid) {
        return res.status(400).json({
          message:
            "We haven't received your payment yet. If you just paid, please wait a few seconds and try again.",
        });
      }
      record.paid = true;
      await record.save();
    }
    return res.json({ success: true });
  } catch (err) {
    console.error("Verification Error:", err);
    return res.status(500).json({ message: "Verification failed" });
  }
});

// ---------------- 3. Webhook (called by FamGateway) ----------------
// Mounted in app.js with express.raw(). No auth, not wrapped in asyncHandler.
exports.famPayWebhook = async (req, res) => {
  try {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString("utf8")
      : JSON.stringify(req.body || {});

    // Signature: HMAC-SHA256 of the body, signed with your Default API Key
    const signature = req.get("X-FamGateway-Signature");
    const expected = crypto
      .createHmac("sha256", process.env.FAMPAY_API_KEY)
      .update(rawBody)
      .digest("hex");

    const sigOk =
      !!signature &&
      signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));

    if (!sigOk) {
      console.warn("FamPay webhook: signature mismatch");
      if (process.env.STRICT_WEBHOOK_SIGNATURE === "true") {
        return res.status(401).send("Invalid signature");
      }
      // Not strict yet: continue, the order is re-verified through the API below
    }

    let payload = {};
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return res.status(400).send("Bad JSON");
    }

    console.log("FamPay webhook payload:", payload); // check field names once
    const orderId = payload.order_id || payload.data?.order_id;
    if (!orderId) {
      console.log("FamPay webhook: no order_id (test ping?)");
      return res.status(200).send("OK");
    }

    const record = await FamPayOrder.findOne({ orderId });
    if (!record) {
      console.log("FamPay webhook: unknown/test order", orderId);
      return res.status(200).send("OK (unknown order ignored)");
    }
    if (record.paid) return res.status(200).send("OK");

    // Never trust the webhook body alone: confirm with the gateway
    const paid = await isOrderPaidAtGateway(orderId);
    if (!paid) return res.status(200).send("Not paid yet");

    record.paid = true;
    await record.save();

    return res.status(200).send("OK");
  } catch (err) {
    console.error("FamPay webhook error:", err);
    return res.status(500).send("Error");
  }
};

// ---------------- 4. Use inside bookPujaPackage / course enroll ----------------
// await consumeFamPayOrder(gatewayRef, req.user._id, { packageId: pkg._id });
// Throws if the order is missing, unpaid, not yours, for another item, or already used.
exports.consumeFamPayOrder = async (
  orderId,
  userId,
  { packageId, courseId, isDonation },
) => {
  const filter = { orderId, user: userId, paid: true, used: false };
  if (packageId) filter.packageId = String(packageId);
  else if (courseId) filter.courseId = String(courseId);
  else if (isDonation) filter.isDonation = true;
  else throw new Error("Invalid payment target");

  const rec = await FamPayOrder.findOneAndUpdate(
    filter,
    { $set: { used: true } },
    { new: true },
  );
  if (!rec) throw new Error("Invalid or already used payment");
  return rec;
};
