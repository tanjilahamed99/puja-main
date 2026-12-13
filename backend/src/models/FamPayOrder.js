const mongoose = require("mongoose");

/**
 * One FamGateway order. Created when the student clicks "Pay", marked `paid`
 * when the gateway confirms the money arrived (webhook or verify call), and
 * `fulfilled` once we have created the Payment + Enrollment / Booking /
 * Donation that the student actually bought.
 *
 * Everything the purchase needs (which course / package, the puja date and
 * participant info) is stored here at order time, so the purchase can be
 * completed on the server even if the student closes the browser after paying.
 */
const famPayOrderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true },
    // Which gateway created it: "famgateway" (default, also for old orders) or "upigateway"
    provider: { type: String, enum: ["famgateway", "upigateway"], default: "famgateway" },
    // The gateway's own order number (UPI Gateway: ORD...). FamGateway: same as orderId.
    providerOrderNo: { type: String },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

    // What is being bought (exactly one of these is set)
    courseId: { type: String },
    packageId: { type: String },
    isDonation: { type: Boolean, default: false },
    freeClassId: { type: String },

    // Puja only: { participantInfo, preferredDateTime }
    booking: { type: mongoose.Schema.Types.Mixed },

    // Price we expect (taken from our DB, never from the browser)
    expectedAmount: { type: Number, required: true },

    // Payment confirmation from the gateway
    paid: { type: Boolean, default: false },
    paidAmount: { type: Number },
    paidAt: { type: Date },
    utr: { type: String },
    transactionId: { type: String },
    payerName: { type: String },

    // Fulfilment (creating Payment / Enrollment / Booking / Donation)
    fulfillState: {
      type: String,
      enum: ["none", "processing", "done"],
      default: "none",
    },
    fulfillStartedAt: { type: Date },
    fulfilledAt: { type: Date },
    fulfillError: { type: String },
    result: {
      payment: { type: mongoose.Schema.Types.ObjectId },
      enrollment: { type: mongoose.Schema.Types.ObjectId },
      booking: { type: mongoose.Schema.Types.ObjectId },
      donation: { type: mongoose.Schema.Types.ObjectId },
    },
  },
  { timestamps: true },
);

famPayOrderSchema.index({ user: 1, createdAt: -1 });

module.exports =
  mongoose.models.FamPayOrder || mongoose.model("FamPayOrder", famPayOrderSchema);
