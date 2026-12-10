const asyncHandler = require("../utils/asyncHandler");
const Course = require("../models/Course");
const Enrollment = require("../models/Enrollment");
const Payment = require("../models/Payment");
const FreeClass = require("../models/FreeClass");
const FreeClassParticipant = require("../models/FreeClassParticipant");
const Donation = require("../models/Donation");
const SpecificPujaPackage = require("../models/SpecificPujaPackage");
const SpecificPujaBooking = require("../models/SpecificPujaBooking");
const Certificate = require("../models/Certificate");
const { createLiveKitToken } = require("../utils/livekit");
const { evaluateJoinability } = require("../utils/pujaSession");
const { evaluateFreeClassJoinability } = require("../utils/freeClassSession");
const { evaluateCourseJoinability } = require("../utils/courseSession");
const { zonedTimeToUtc } = require("../utils/timezone");
const { randomUUID } = require("crypto");

// @route GET /api/student/courses — browse active courses
// @route GET /api/student/courses
exports.browseCourses = asyncHandler(async (req, res) => {
  const courses = await Course.find({ status: "active" })
    .populate("teacher", "name")
    .sort({ createdAt: -1 });

  // Which of these courses is this student already enrolled in?
  const enrollments = await Enrollment.find({
    student: req.user._id,
    course: { $in: courses.map((c) => c._id) },
    status: { $ne: "cancelled" },
  }).select("course");

  const enrolledCourseIds = new Set(enrollments.map((e) => String(e.course)));

  const enriched = courses.map((c) => ({
    ...c.toObject(),
    isEnrolled: enrolledCourseIds.has(String(c._id)),
  }));

  res.json({ courses: enriched });
});

// @route GET /api/student/enrollments
exports.getMyEnrollments = asyncHandler(async (req, res) => {
  const enrollments = await Enrollment.find({ student: req.user._id })
    .populate({
      path: "course",
      populate: { path: "teacher", select: "name" },
    })
    .populate("certificate")
    .sort({ createdAt: -1 });

  const enriched = enrollments.map((e) => {
    if (!e.course) return e.toObject();
    const j = evaluateCourseJoinability(e.course);
    return {
      ...e.toObject(),
      joinability: {
        canJoin: j.canJoin,
        reason: j.reason || null,
        opensAt: j.opensAt,
        closesAt: j.closesAt,
        nextStart: j.nextStart || null,
      },
    };
  });

  res.json({ enrollments: enriched });
});

// @route POST /api/student/courses/:id/enroll
exports.enrollInCourse = asyncHandler(async (req, res) => {
  const course = await Course.findOne({
    _id: req.params.id,
    status: "active",
  });
  if (!course) {
    res.status(404);
    throw new Error("Course not found or not currently available");
  }

  const existing = await Enrollment.findOne({
    student: req.user._id,
    course: course._id,
    status: { $ne: "cancelled" },
  });
  if (existing) {
    res.status(409);
    throw new Error("You are already enrolled in this course");
  }

  const { method, gatewayRef } = req.body;
  if (!method) {
    res.status(400);
    throw new Error("Payment method is required");
  }

  const payment = await Payment.create({
    user: req.user._id,
    type: "subscription",
    course: course._id,
    amount: course.price,
    method,
    gatewayRef,
    status: "success",
  });

  const enrollment = await Enrollment.create({
    student: req.user._id,
    course: course._id,
    payment: payment._id,
    status: "active",
    startDate: new Date(),
  });

  res.status(201).json({ enrollment, payment });
});

// @route GET /api/student/courses/:id — single course detail (must be enrolled)
exports.getMyCourse = asyncHandler(async (req, res) => {
  const enrollment = await Enrollment.findOne({
    student: req.user._id,
    course: req.params.id,
    status: { $ne: "cancelled" },
  }).populate({
    path: "course",
    populate: { path: "teacher", select: "name email" },
  });

  if (!enrollment || !enrollment.course) {
    res.status(404);
    throw new Error("Course not found or you are not enrolled");
  }

  const j = evaluateCourseJoinability(enrollment.course);

  res.json({
    course: enrollment.course,
    enrollment,
    joinability: {
      canJoin: j.canJoin,
      reason: j.reason || null,
      opensAt: j.opensAt,
      closesAt: j.closesAt,
      nextStart: j.nextStart || null,
    },
  });
});

// @route GET /api/student/courses/:id/livekit-token
exports.getCourseLiveKitToken = asyncHandler(async (req, res) => {
  const course = await Course.findOne({ _id: req.params.id, status: "active" });
  if (!course) {
    res.status(404);
    throw new Error("Course not found or not currently available");
  }

  const enrollment = await Enrollment.findOne({
    student: req.user._id,
    course: course._id,
    status: { $ne: "cancelled" },
  });
  if (!enrollment) {
    res.status(403);
    throw new Error("You are not enrolled in this course");
  }

  const j = evaluateCourseJoinability(course);
  if (!j.canJoin) {
    res.status(403);
    throw new Error(j.reason || "The class is not open right now");
  }

  const token = await createLiveKitToken({
    roomName: course.liveKitRoomId,
    identity: String(req.user._id),
    name: req.user.name,
    roomAdmin: false,
  });

  enrollment.lastJoinedAt = new Date();
  await enrollment.save();

  res.json({
    token,
    roomName: course.liveKitRoomId,
    serverUrl: process.env.LIVEKIT_URL,
    opensAt: j.opensAt,
    closesAt: j.closesAt,
    nextStart: j.nextStart,
  });
});

exports.getFreeClassLiveKitToken = asyncHandler(async (req, res) => {
  const freeClass = await FreeClass.findById(req.params.id);
  if (!freeClass) {
    res.status(404);
    throw new Error("Free class not found");
  }

  if (!freeClass.liveKitRoomId) {
    res.status(400);
    throw new Error("This class does not have a session room yet");
  }

  const JOIN_WINDOW_MS = 5 * 60 * 1000;
  const opensAt = new Date(freeClass.dateTime).getTime() - JOIN_WINDOW_MS;
  if (Date.now() < opensAt) {
    res.status(403);
    throw new Error("This class is not open to join yet");
  }

  const token = await createLiveKitToken({
    roomName: freeClass.liveKitRoomId,
    identity: String(req.user._id),
    name: req.user.name,
  });

  res.json({
    token,
    roomName: freeClass.liveKitRoomId,
    serverUrl: process.env.LIVEKIT_URL,
  });
});

// ---------------- Free classes ----------------

// @route POST /api/student/free-classes/:id/donate
// body: { amount, method: 'paypal' | 'phonepe', gatewayRef }
exports.donateToFreeClass = asyncHandler(async (req, res) => {
  const freeClass = await FreeClass.findById(req.params.id);
  if (!freeClass) {
    res.status(404);
    throw new Error("Free class not found");
  }

  const { amount, method, gatewayRef } = req.body;
  if (!amount || !method) {
    res.status(400);
    throw new Error("Amount and payment method are required");
  }

  const donation = await Donation.create({
    user: req.user._id,
    freeClass: freeClass._id,
    amount,
    method,
    gatewayRef,
    status: "success",
  });

  res.status(201).json({ donation });
});

// @route GET /api/student/free-classes
// @route GET /api/student/free-classes
exports.browseFreeClasses = asyncHandler(async (req, res) => {
  const now = new Date();

  const enrich = (list) =>
    list.map((fc) => {
      const j = evaluateFreeClassJoinability(fc);
      return {
        ...fc.toObject(),
        joinability: {
          canJoin: j.canJoin,
          reason: j.reason || null,
          opensAt: j.opensAt,
          closesAt: j.closesAt,
        },
      };
    });

  // 1) Upcoming / still-in-window classes (soonest first)
  const upcoming = await FreeClass.find({
    status: { $in: ["scheduled", "live"] },
    $expr: {
      $gte: [
        {
          $add: [
            "$dateTime",
            { $multiply: [{ $ifNull: ["$durationMinutes", 60] }, 60000] },
          ],
        },
        now,
      ],
    },
  })
    .populate("teacher", "name")
    .sort({ dateTime: 1 });

  if (upcoming.length > 0) {
    return res.json({
      freeClasses: enrich(upcoming),
      source: "upcoming",
    });
  }

  // 2) Fallback — most recent completed classes so the page isn't empty
  const recentCompleted = await FreeClass.find({ status: "completed" })
    .populate("teacher", "name")
    .sort({ dateTime: -1 }) // newest completed first
    .limit(6); // small, curated list

  res.json({
    freeClasses: enrich(recentCompleted),
    source: recentCompleted.length ? "completed" : "none",
  });
});

// @route GET /api/student/courses/:id/preview
// Shows course info + schedule + teacher, no enrollment check.
exports.getCoursePreview = asyncHandler(async (req, res) => {
  const course = await Course.findOne({
    _id: req.params.id,
    status: "active",
  })
    .populate("teacher", "name email")
    .lean();

  if (!course) {
    res.status(404);
    throw new Error("Course not found or not currently available");
  }

  // If the student is already enrolled, tell the frontend
  const enrollment = await Enrollment.findOne({
    student: req.user._id,
    course: course._id,
    status: { $ne: "cancelled" },
  }).lean();

  const j = evaluateCourseJoinability(course);

  res.json({
    course,
    enrollment: enrollment || null,
    isEnrolled: !!enrollment,
    joinability: {
      canJoin: j.canJoin,
      reason: j.reason || null,
      opensAt: j.opensAt,
      closesAt: j.closesAt,
      nextStart: j.nextStart || null,
    },
  });
});

// @route GET /api/student/free-classes/:id
exports.getFreeClass = asyncHandler(async (req, res) => {
  const fc = await FreeClass.findById(req.params.id).populate(
    "teacher",
    "name",
  );
  if (!fc) {
    res.status(404);
    throw new Error("Free class not found");
  }

  const j = evaluateFreeClassJoinability(fc);

  res.json({
    freeClass: fc,
    joinability: {
      canJoin: j.canJoin,
      reason: j.reason || null,
      opensAt: j.opensAt,
      closesAt: j.closesAt,
    },
  });
});

// @route POST /api/student/free-classes/:id/join
// Records (or updates) this user's participation. Idempotent on rejoin.
exports.joinFreeClass = asyncHandler(async (req, res) => {
  const freeClass = await FreeClass.findById(req.params.id);
  if (!freeClass) {
    res.status(404);
    throw new Error("Free class not found");
  }

  const j = evaluateFreeClassJoinability(freeClass);
  if (!j.canJoin) {
    res.status(403);
    throw new Error(j.reason || "The class is not open yet");
  }

  const participant = await FreeClassParticipant.findOneAndUpdate(
    { freeClass: freeClass._id, user: req.user._id },
    {
      $set: { lastJoinedAt: new Date(), leftAt: null },
      $inc: { joinCount: 1 },
      $setOnInsert: { joinedAt: new Date() },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  res.status(201).json({
    participant,
    liveKitRoomId: freeClass.liveKitRoomId,
  });
});

// @route GET /api/student/free-classes/:id/livekit-token
exports.getFreeClassLiveKitToken = asyncHandler(async (req, res) => {
  const freeClass = await FreeClass.findById(req.params.id);
  if (!freeClass) {
    res.status(404);
    throw new Error("Free class not found");
  }

  const j = evaluateFreeClassJoinability(freeClass);
  if (!j.canJoin) {
    res.status(403);
    throw new Error(j.reason || "The class is not open yet");
  }

  // Ensure a participant record exists — so a user can't join without
  // appearing in the admin's attendance list.
  await FreeClassParticipant.findOneAndUpdate(
    { freeClass: freeClass._id, user: req.user._id },
    {
      $set: { lastJoinedAt: new Date(), leftAt: null },
      $inc: { joinCount: 1 },
      $setOnInsert: { joinedAt: new Date() },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const token = await createLiveKitToken({
    roomName: freeClass.liveKitRoomId,
    identity: String(req.user._id),
    name: req.user.name,
    roomAdmin: false,
  });

  res.json({
    token,
    roomName: freeClass.liveKitRoomId,
    serverUrl: process.env.LIVEKIT_URL,
    opensAt: j.opensAt,
    closesAt: j.closesAt,
  });
});

// ---------------- Specific puja ----------------

// @route GET /api/student/specific-puja/packages
exports.browsePujaPackages = asyncHandler(async (req, res) => {
  const packages = await SpecificPujaPackage.find({ status: "active" })
    .populate("teacher", "name")
    .sort({ createdAt: -1 });
  res.json({ packages });
});

// @route POST /api/student/specific-puja/packages/:id/book
// body: { method, gatewayRef, participantInfo, preferredDateTime }
exports.bookPujaPackage = asyncHandler(async (req, res) => {
  const pkg = await SpecificPujaPackage.findOne({
    _id: req.params.id,
    status: "active",
  });
  if (!pkg) {
    res.status(404);
    throw new Error("Puja package not found or not currently available");
  }

  const { method, gatewayRef, participantInfo, preferredDateTime } = req.body;

  if (!method) {
    res.status(400);
    throw new Error("Payment method is required");
  }
  if (!preferredDateTime) {
    res.status(400);
    throw new Error("Please choose a date and time for your puja");
  }

  // ---- Validate the preferred datetime ----
  const proposed = new Date(preferredDateTime);
  if (isNaN(proposed.getTime())) {
    res.status(400);
    throw new Error("Invalid date/time provided");
  }

  const now = Date.now();
  const minTime = now + (pkg.minLeadTimeHours ?? 24) * 60 * 60 * 1000;
  const maxTime = now + (pkg.maxLeadTimeDays ?? 60) * 24 * 60 * 60 * 1000;

  if (proposed.getTime() < minTime) {
    res.status(400);
    throw new Error(
      `Please choose a time at least ${pkg.minLeadTimeHours ?? 24} hours from now`,
    );
  }
  if (proposed.getTime() > maxTime) {
    res.status(400);
    throw new Error(
      `Please choose a time within the next ${pkg.maxLeadTimeDays ?? 60} days`,
    );
  }

  // ---- Prevent double-booking the same teacher in an overlapping window ----
  // controllers/studentController.js (inside bookPujaPackage, replace the conflict block)

  if (pkg.teacher) {
    const duration = pkg.durationMinutes || 60;
    const windowStart = new Date(proposed.getTime() - duration * 60 * 1000);
    const windowEnd = new Date(proposed.getTime() + duration * 60 * 1000);

    const conflict = await SpecificPujaBooking.findOne({
      package: {
        $in: await SpecificPujaPackage.find({
          teacher: pkg.teacher,
        }).distinct("_id"),
      },
      status: { $in: ["pending", "confirmed"] },
      scheduledDateTime: { $gt: windowStart, $lt: windowEnd },
    });

    if (conflict) {
      res.status(409);
      // Send a machine-readable response so the frontend can auto-refresh the slot list
      return res.json({
        message:
          "That time slot has just been booked by someone else. Please pick another time.",
        conflict: {
          scheduledDateTime: conflict.scheduledDateTime,
          durationMinutes: conflict.durationMinutes,
        },
        refreshSlots: true,
      });
    }
  }

  // ---- Payment (unchanged — still assumes gateway confirmed client-side) ----
  const payment = await Payment.create({
    user: req.user._id,
    type: "specificPuja",
    amount: pkg.price,
    method,
    gatewayRef,
    status: "success",
  });

  // ---- Booking ----
  const booking = await SpecificPujaBooking.create({
    package: pkg._id,
    user: req.user._id,
    payment: payment._id,
    participantInfo,
    proposedDateTime: proposed,
    scheduledDateTime: proposed, // mirror until admin confirms
    durationMinutes: pkg.durationMinutes || 60,
    status: "pending", // admin confirms later
  });

  payment.pujaBooking = booking._id;
  await payment.save();

  res.status(201).json({ booking, payment });
});

// @route GET /api/student/specific-puja/bookings/:id
exports.getMyPujaBooking = asyncHandler(async (req, res) => {
  const booking = await SpecificPujaBooking.findOne({
    _id: req.params.id,
    user: req.user._id,
  }).populate("package", "name description price durationMinutes teacher");

  if (!booking) {
    res.status(404);
    throw new Error("Booking not found");
  }

  const joinability = evaluateJoinability(booking);

  res.json({
    booking,
    joinability: {
      canJoin: joinability.canJoin,
      reason: joinability.reason || null,
      opensAt: joinability.opensAt,
      closesAt: joinability.closesAt,
    },
  });
});

// @route GET /api/student/specific-puja/bookings/:id/livekit-token
exports.getPujaBookingLiveKitToken = asyncHandler(async (req, res) => {
  const booking = await SpecificPujaBooking.findOne({
    _id: req.params.id,
    user: req.user._id,
  });
  if (!booking) {
    res.status(404);
    throw new Error("Booking not found");
  }

  const joinability = evaluateJoinability(booking);
  if (!joinability.canJoin) {
    res.status(403);
    throw new Error(joinability.reason || "The session is not open yet");
  }

  const token = await createLiveKitToken({
    roomName: booking.liveKitRoomId,
    identity: String(req.user._id),
    name: req.user.name,
    roomAdmin: false,
  });

  res.json({
    token,
    roomName: booking.liveKitRoomId,
    serverUrl: process.env.LIVEKIT_URL,
    opensAt: joinability.opensAt,
    closesAt: joinability.closesAt,
  });
});

// controllers/studentController.js (specific puja section only)

// @route GET /api/student/specific-puja/packages/:id/slots
exports.getPujaPackageSlots = asyncHandler(async (req, res) => {
  const pkg = await SpecificPujaPackage.findOne({
    _id: req.params.id,
    status: "active",
  });
  if (!pkg) {
    res.status(404);
    throw new Error("Puja package not found");
  }

  const duration = pkg.durationMinutes || 60;
  const stepMinutes = 60;
  const days = Math.min(pkg.maxLeadTimeDays ?? 60, 30);
  const leadHours = pkg.minLeadTimeHours ?? 24;

  const pkgIds = await SpecificPujaPackage.find({
    teacher: pkg.teacher,
  }).distinct("_id");

  const windowStart = new Date(Date.now() + leadHours * 3600 * 1000);
  const windowEnd = new Date(Date.now() + days * 24 * 3600 * 1000);

  const busy = await SpecificPujaBooking.find({
    package: { $in: pkgIds },
    status: { $in: ["pending", "confirmed"] },
    scheduledDateTime: { $gte: windowStart, $lte: windowEnd },
  })
    .select("scheduledDateTime durationMinutes")
    .lean();

  const busyWindows = busy.map((b) => ({
    start: new Date(b.scheduledDateTime).getTime(),
    end:
      new Date(b.scheduledDateTime).getTime() +
      (b.durationMinutes || 60) * 60_000,
  }));

  // Build slots in the package's timezone so everyone sees the same wall-clock time.
  const tz = pkg.timezone || "Asia/Kolkata";
  const slots = [];

  // Iterate day-by-day from windowStart to windowEnd in the priest's TZ
  const cursor = new Date(windowStart);
  const endTime = windowEnd.getTime();

  while (cursor.getTime() <= endTime) {
    // Local time in target TZ for this calendar day
    const localStr = cursor.toLocaleString("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }); // MM/DD/YYYY

    const [mm, dd, yyyy] = localStr.split("/").map(Number);
    const localDateUTC = new Date(Date.UTC(yyyy, mm - 1, dd));

    const dayOfWeek = localDateUTC.getUTCDay(); // 0..6 in local

    if (!pkg.preferredDays?.length || pkg.preferredDays.includes(dayOfWeek)) {
      // 08:00 → 20:00 local, hour-by-hour
      for (let hour = 8; hour <= 20; hour += stepMinutes / 60) {
        // Compose a UTC instant for "hour:00 local on this date"
        const slotLocalStr = `${yyyy}-${String(mm).padStart(2, "0")}-${String(
          dd,
        ).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00`;

        // Resolve it to an absolute instant using Intl's timezone
        const slotInstant = zonedTimeToUtc(slotLocalStr, tz);

        if (slotInstant < windowStart.getTime()) continue;
        if (slotInstant > endTime) continue;

        const slotEnd = slotInstant + duration * 60_000;
        const overlaps = busyWindows.some(
          (w) => slotInstant < w.end && slotEnd > w.start,
        );
        if (overlaps) continue;

        slots.push(new Date(slotInstant).toISOString());
      }
    }

    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  res.json({ slots, timezone: tz, durationMinutes: duration });
});

// ---------------- Certificates ----------------

// @route GET /api/student/certificates
exports.getMyCertificates = asyncHandler(async (req, res) => {
  const certificates = await Certificate.find({ student: req.user._id })
    .populate("course", "title")
    .sort({ issuedAt: -1 });
  res.json({ certificates });
});

// @route GET /api/student/specific-puja/bookings
// List all bookings for the logged-in student
exports.getMyPujaBookings = asyncHandler(async (req, res) => {
  const bookings = await SpecificPujaBooking.find({ user: req.user._id })
    .populate("package", "name description price durationMinutes")
    .sort({ scheduledDateTime: -1 });

  const enriched = bookings.map((b) => {
    const joinability = evaluateJoinability(b);
    return {
      ...b.toObject(),
      joinability: {
        canJoin: joinability.canJoin,
        reason: joinability.reason || null,
        opensAt: joinability.opensAt,
        closesAt: joinability.closesAt,
      },
    };
  });

  res.json({ bookings: enriched });
});

// @route POST /api/student/specific-puja/bookings/:id/cancel
// Student cancels their own booking (only if pending or confirmed, and not in the past)
exports.cancelPujaBooking = asyncHandler(async (req, res) => {
  const booking = await SpecificPujaBooking.findOne({
    _id: req.params.id,
    user: req.user._id,
  });

  if (!booking) {
    res.status(404);
    throw new Error("Booking not found");
  }

  if (booking.status === "cancelled") {
    res.status(400);
    throw new Error("This booking is already cancelled");
  }

  if (booking.status === "completed") {
    res.status(400);
    throw new Error("Completed bookings cannot be cancelled");
  }

  // Disallow cancelling past sessions
  const when = booking.confirmedDateTime || booking.scheduledDateTime;
  if (when && new Date(when).getTime() < Date.now()) {
    res.status(400);
    throw new Error("This session has already started and cannot be cancelled");
  }

  booking.status = "cancelled";
  booking.cancelledAt = new Date();
  booking.cancelledBy = req.user._id;
  await booking.save();

  res.json({ booking });
});

// ✅ FIXED createOrder
exports.createOrder = asyncHandler(async (req, res) => {
  const { amount, metadata } = req.body;
  const { courseId, packageId, isDonation } = metadata || {};

  let payableAmount = amount;

  if (courseId) {
    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });
    payableAmount = course.price;
  } else if (packageId) {
    const pkg = await SpecificPujaPackage.findById(packageId);
    if (!pkg)
      return res.status(404).json({ message: "Puja package not found" });
    payableAmount = pkg.price;
  } else if (isDonation && amount < 10) {
    return res.status(400).json({ message: "Minimum donation is ₹10" });
  }

  try {
    // ✅ DYNAMIC IMPORT: Correctly placed inside the function
    const { UPIPay } = await import("upipay");

    const paytmClient = new UPIPay({
      provider: "paytm",
      environment: "production",
      credentials: {
        merchantId: process.env.PAYTM_MERCHANT_ID,
        merchantKey: process.env.PAYTM_MERCHANT_KEY,
      },
    });

    const orderId = `ORD_${randomUUID()}`;

    const payment = await paytmClient.createPayment({
      amount: payableAmount * 100,
      orderId: orderId,
      customerPhone: req.user.phone || "9999999999",
      callbackUrl: `${process.env.APP_BASE_URL}/api/student/paytm-callback`,
      redirectUrl: `${process.env.FRONTEND_URL}/student/payment-success`,
      idempotencyKey: randomUUID(),
    });

    return res.json({ paymentUrl: payment.paymentUrl, order_id: orderId });
  } catch (error) {
    console.error("Paytm Error:", error);
    return res.status(500).json({ message: "Payment gateway error" });
  }
});

// ✅ FIXED verifyPayment
exports.verifyPayment = async (req, res) => {
  try {
    // ✅ DYNAMIC IMPORT: Correctly placed inside the function
    const { UPIPay } = await import("upipay");

    const paytmClient = new UPIPay({
      provider: "paytm",
      environment: "production",
      credentials: {
        merchantId: process.env.PAYTM_MERCHANT_ID,
        merchantKey: process.env.PAYTM_MERCHANT_KEY,
      },
    });

    const rawBody = new URLSearchParams(req.body).toString();
    const event = paytmClient.verifyWebhook(
      rawBody,
      req.body.CHECKSUMHASH ?? "",
    );

    if (!event.verified) {
      return res.redirect(`${process.env.FRONTEND_URL}/student/payment-failed`);
    }

    const status = await paytmClient.checkStatus(event.orderId, {
      expectedAmount: event.amount,
    });

    if (status.status === "SUCCESS") {
      return res.redirect(
        `${process.env.FRONTEND_URL}/student/payment-success`,
      );
    }

    return res.redirect(`${process.env.FRONTEND_URL}/student/payment-failed`);
  } catch (err) {
    console.error("Callback Error:", err);
    return res.redirect(`${process.env.FRONTEND_URL}/student/payment-failed`);
  }
};

// fam gateway integration
exports.createFamPayOrder = asyncHandler(async (req, res) => {
  const { amount, metadata } = req.body;
  const { courseId, packageId, isDonation } = metadata || {};

  let payableAmount = amount;

  if (courseId) {
    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });
    payableAmount = course.price;
  } else if (packageId) {
    const pkg = await SpecificPujaPackage.findById(packageId);
    if (!pkg)
      return res.status(404).json({ message: "Puja package not found" });
    payableAmount = pkg.price;
  } else if (isDonation && amount < 10) {
    return res.status(400).json({ message: "Minimum donation is ₹10" });
  }

  try {
    const apiKey = process.env.FAMPAY_API_KEY;
    // Call FamGateway API
    const response = await fetch(
      `https://famgateway.in/api/qr.php?api_key=${encodeURIComponent(apiKey)}&amount=${payableAmount}&customer_name=${encodeURIComponent(req.user.name)}`,
    );
    const result = await response.json();

    if (result.status === "success") {
      return res.json({ ...result.data, open_in_new_tab: true });
    } else {
      return res.status(400).json({ message: "FamGateway generation failed" });
    }
  } catch (error) {
    console.error("FamGateway Error:", error);
    return res
      .status(500)
      .json({ message: "Payment gateway connection error" });
  }
});

exports.verifyFamPayPayment = asyncHandler(async (req, res) => {
  const { order_id, courseId, packageId } = req.body;

  if (!order_id) {
    return res.status(400).json({ message: "Missing order_id" });
  }

  try {
    // Call FamGateway Status API
    const response = await fetch(
      `https://famgateway.in/api/verify-order.php?api_key=${process.env.FAMPAY_API_KEY}&order_id=${order_id}`,
    );
    const result = await response.json();

    // If payment is not successful yet
    if (result.status !== "success" || result.data?.status !== "PAID") {
      return res.status(400).json({
        message:
          "We haven't received your payment yet. If you just paid, please wait a few seconds and try again.",
      });
    }

    // Payment is successful. Return success so the frontend can create the booking.
    return res.json({ success: true });
  } catch (err) {
    console.error("Verification Error:", err);
    return res.status(500).json({ message: "Verification failed" });
  }
});
