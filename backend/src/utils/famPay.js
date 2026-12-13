const Course = require("../models/Course");
const SpecificPujaPackage = require("../models/SpecificPujaPackage");
const SpecificPujaBooking = require("../models/SpecificPujaBooking");
const Enrollment = require("../models/Enrollment");
const Payment = require("../models/Payment");
const Donation = require("../models/Donation");
const FamPayOrder = require("../models/FamPayOrder");

const { forOrder } = require("./providers");
const STALE_PROCESSING_MS = 60 * 1000;

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

// Thrown when a puja order was paid but we don't have the date/participant
// details yet (old orders created before details were stored with the order).
class NeedsBookingDetails extends Error {
  constructor() {
    super("Booking details are required to finish this puja order");
    this.code = "NEEDS_BOOKING";
  }
}

function kindOf(rec) {
  if (rec.courseId) return "course";
  if (rec.packageId) return "puja";
  if (rec.isDonation) return "donation";
  return null;
}

/* ───────────────────────── gateway ───────────────────────── */

/**
 * Ask the gateway that created this order whether it has been paid.
 * Returns { paid, status, data, message?, unreachable? } (see utils/providers).
 */
async function gatewayCheckOrder(rec) {
  return forOrder(rec).checkOrder(rec);
}

/**
 * Record that the gateway confirmed the money. `info` is either the webhook
 * payload or the `data` object of verify-order.php (same field names).
 */
async function markOrderPaid(rec, info = {}) {
  if (rec.paid) return rec;

  const paidAmount = Number(info.amount ?? info.payable_amount);
  const amountKnown = Number.isFinite(paidAmount);

  // The gateway may add a few paise to make concurrent orders unique, so
  // allow a rupee of slack, but never accept less than the price.
  if (amountKnown && paidAmount + 1 < rec.expectedAmount) {
    console.error(
      `FamPay order ${rec.orderId}: paid ₹${paidAmount} but price is ₹${rec.expectedAmount}`,
    );
    throw new HttpError(
      400,
      "The amount received is less than the price. Please contact support.",
    );
  }

  const set = {
    paid: true,
    paidAt: new Date(),
    paidAmount: amountKnown ? paidAmount : rec.expectedAmount,
  };
  if (info.utr) set.utr = String(info.utr);
  if (info.transaction_id) set.transactionId = String(info.transaction_id);
  if (info.sender_name) set.payerName = String(info.sender_name);

  const updated = await FamPayOrder.findOneAndUpdate(
    { _id: rec._id, paid: { $ne: true } },
    { $set: set },
    { new: true },
  );
  return updated || (await FamPayOrder.findById(rec._id));
}

/* ───────────────────────── fulfilment ───────────────────────── */

async function findOrCreatePayment(rec, type, extra = {}) {
  let payment = await Payment.findOne({
    gatewayRef: rec.orderId,
    method: "fampay",
  });
  if (!payment) {
    payment = await Payment.create({
      user: rec.user,
      type,
      amount: rec.expectedAmount,
      method: "fampay",
      gatewayRef: rec.orderId,
      status: "success",
      ...extra,
    });
  }
  return payment;
}

async function fulfillCourse(rec) {
  const course = await Course.findById(rec.courseId);
  if (!course) throw new Error("The course for this payment no longer exists");

  const payment = await findOrCreatePayment(rec, "subscription", {
    course: course._id,
  });

  let enrollment = await Enrollment.findOne({
    student: rec.user,
    course: course._id,
  });
  if (!enrollment) {
    enrollment = await Enrollment.create({
      student: rec.user,
      course: course._id,
      payment: payment._id,
      status: "active",
      startDate: new Date(),
    });
  } else if (enrollment.status === "cancelled") {
    // (student, course) is unique, so re-activate instead of inserting again
    enrollment.status = "active";
    enrollment.payment = payment._id;
    enrollment.startDate = new Date();
    await enrollment.save();
  }

  return { payment: payment._id, enrollment: enrollment._id };
}

async function fulfillPuja(rec, bookingOverride) {
  const pkg = await SpecificPujaPackage.findById(rec.packageId);
  if (!pkg) throw new Error("The puja package for this payment no longer exists");

  const details = rec.booking?.preferredDateTime
    ? rec.booking
    : bookingOverride;
  if (!details?.preferredDateTime) throw new NeedsBookingDetails();

  const proposed = new Date(details.preferredDateTime);
  if (isNaN(proposed.getTime())) throw new NeedsBookingDetails();

  const payment = await findOrCreatePayment(rec, "specificPuja");

  let booking = await SpecificPujaBooking.findOne({ payment: payment._id });
  if (!booking) {
    booking = await SpecificPujaBooking.create({
      package: pkg._id,
      user: rec.user,
      payment: payment._id,
      participantInfo: details.participantInfo || {},
      proposedDateTime: proposed,
      scheduledDateTime: proposed, // mirrors the request until admin confirms
      durationMinutes: pkg.durationMinutes || 60,
      status: "pending",
    });
  }
  if (!payment.pujaBooking) {
    await Payment.updateOne(
      { _id: payment._id },
      { $set: { pujaBooking: booking._id } },
    );
  }

  return { payment: payment._id, booking: booking._id };
}

async function fulfillDonation(rec) {
  let donation = await Donation.findOne({
    gatewayRef: rec.orderId,
    method: "fampay",
  });
  if (!donation) {
    donation = await Donation.create({
      user: rec.user,
      freeClass: rec.freeClassId || undefined,
      amount: rec.expectedAmount,
      method: "fampay",
      gatewayRef: rec.orderId,
      status: "success",
    });
  }
  return { donation: donation._id };
}

async function runFulfillment(rec, bookingOverride) {
  switch (kindOf(rec)) {
    case "course":
      return fulfillCourse(rec);
    case "puja":
      return fulfillPuja(rec, bookingOverride);
    case "donation":
      return fulfillDonation(rec);
    default:
      throw new Error(`Order ${rec.orderId} has no purchase attached`);
  }
}

async function waitForFulfilment(orderId, timeoutMs = 8000) {
  const until = Date.now() + timeoutMs;
  let rec = await FamPayOrder.findOne({ orderId });
  while (rec && rec.fulfillState === "processing" && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 250));
    rec = await FamPayOrder.findOne({ orderId });
  }
  return rec;
}

/**
 * Create the Payment + Enrollment/Booking/Donation for a PAID order.
 * Idempotent: running it twice (or from two requests at once) is harmless.
 * Returns the order document; check `fulfillState === "done"`.
 */
async function fulfillOrder(orderId, { booking } = {}) {
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS);

  // Atomically claim the order. A "processing" claim older than a minute is
  // treated as abandoned (e.g. the server restarted mid-way).
  const claimed = await FamPayOrder.findOneAndUpdate(
    {
      orderId,
      paid: true,
      $or: [
        { fulfillState: { $nin: ["processing", "done"] } },
        { fulfillState: "processing", fulfillStartedAt: { $lt: staleBefore } },
      ],
    },
    { $set: { fulfillState: "processing", fulfillStartedAt: new Date() } },
    { new: true },
  );

  if (!claimed) {
    // Already done, or another request is working on it right now.
    return waitForFulfilment(orderId);
  }

  try {
    const result = await runFulfillment(claimed, booking);
    return await FamPayOrder.findOneAndUpdate(
      { _id: claimed._id },
      {
        $set: {
          fulfillState: "done",
          fulfilledAt: new Date(),
          fulfillError: "",
          result,
        },
      },
      { new: true },
    );
  } catch (err) {
    await FamPayOrder.updateOne(
      { _id: claimed._id },
      { $set: { fulfillState: "none", fulfillError: String(err.message) } },
    );
    throw err;
  }
}

/**
 * Used by the student endpoints and the verify route: make sure this user's
 * order is paid (asking the gateway if we haven't heard yet) and fulfilled.
 *
 * `expect` pins the order to the thing being bought, so a paid order for one
 * item can't be replayed against another: { courseId | packageId |
 * isDonation, freeClassId }.
 */
async function settlePaidOrder({ orderId, userId, expect = {}, booking }) {
  if (!orderId) throw new HttpError(400, "Payment reference is required");

  let rec = await FamPayOrder.findOne({ orderId: String(orderId), user: userId });
  if (!rec) throw new HttpError(404, "Payment order not found");

  const mismatch =
    (expect.courseId && rec.courseId !== String(expect.courseId)) ||
    (expect.packageId && rec.packageId !== String(expect.packageId)) ||
    (expect.isDonation && !rec.isDonation) ||
    (expect.freeClassId &&
      rec.freeClassId &&
      rec.freeClassId !== String(expect.freeClassId));
  if (mismatch) {
    throw new HttpError(400, "This payment belongs to a different item");
  }

  if (!rec.paid) {
    const g = await gatewayCheckOrder(rec);
    if (!g.paid) {
      throw new HttpError(
        402,
        g.message ||
          "We haven't received your payment yet. If you just paid, please wait a few seconds.",
      );
    }
    rec = await markOrderPaid(rec, g.data);
  }

  const done = await fulfillOrder(rec.orderId, { booking });
  if (!done || done.fulfillState !== "done") {
    throw new HttpError(
      409,
      "Your payment was received and your order is being finalised. Please wait a moment.",
    );
  }
  return done;
}

/* ───────────────────────── background reconciler ───────────────────────── */

/**
 * The UPI Gateway only sends webhooks when its cron runs (once a day on the
 * free Vercel plan), so a student who pays and closes the page would wait
 * for a long time. This loop asks the gateway about recent unpaid orders every
 * minute and finishes the ones that were paid, with no browser or webhook needed.
 */
async function reconcileOpenOrders() {
  const since = new Date(Date.now() - 45 * 60 * 1000);
  const open = await FamPayOrder.find({
    provider: "upigateway",
    paid: false,
    createdAt: { $gte: since },
  })
    .sort({ createdAt: 1 })
    .limit(50);

  for (const rec of open) {
    try {
      const g = await gatewayCheckOrder(rec);
      if (!g.paid) continue;
      const paid = await markOrderPaid(rec, g.data);
      await fulfillOrder(paid.orderId);
    } catch (err) {
      if (err.code !== "NEEDS_BOOKING") {
        console.error(`Reconcile ${rec.orderId} failed:`, err.message);
      }
    }
  }
}

let reconcileTimer = null;
function startReconciler(intervalMs = 60 * 1000) {
  if (reconcileTimer) return reconcileTimer;
  let running = false;
  reconcileTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await reconcileOpenOrders();
    } catch (err) {
      console.error("Reconciler error:", err.message);
    } finally {
      running = false;
    }
  }, intervalMs);
  reconcileTimer.unref?.();
  return reconcileTimer;
}

/* ───────────────────────── puja slot rules ───────────────────────── */

/**
 * The same rules bookPujaPackage enforces, checked BEFORE taking money so a
 * student never pays for a time that can't be booked.
 */
async function validatePujaSlot(pkg, proposed) {
  if (isNaN(proposed.getTime())) {
    throw new HttpError(400, "Invalid date/time provided");
  }
  const now = Date.now();
  const minLead = pkg.minLeadTimeHours ?? 24;
  const maxDays = pkg.maxLeadTimeDays ?? 60;

  if (proposed.getTime() < now + minLead * 3600 * 1000) {
    throw new HttpError(
      400,
      `Please choose a time at least ${minLead} hours from now`,
    );
  }
  if (proposed.getTime() > now + maxDays * 24 * 3600 * 1000) {
    throw new HttpError(
      400,
      `Please choose a time within the next ${maxDays} days`,
    );
  }

  if (pkg.teacher) {
    const duration = pkg.durationMinutes || 60;
    const windowStart = new Date(proposed.getTime() - duration * 60 * 1000);
    const windowEnd = new Date(proposed.getTime() + duration * 60 * 1000);
    const teacherPkgIds = await SpecificPujaPackage.find({
      teacher: pkg.teacher,
    }).distinct("_id");

    const conflict = await SpecificPujaBooking.findOne({
      package: { $in: teacherPkgIds },
      status: { $in: ["pending", "confirmed"] },
      scheduledDateTime: { $gt: windowStart, $lt: windowEnd },
    });
    if (conflict) {
      throw new HttpError(
        409,
        "That time slot has just been booked by someone else. Please pick another time.",
      );
    }
  }
}

module.exports = {
  HttpError,
  NeedsBookingDetails,
  kindOf,
  gatewayCheckOrder,
  markOrderPaid,
  fulfillOrder,
  settlePaidOrder,
  validatePujaSlot,
  reconcileOpenOrders,
  startReconciler,
};
