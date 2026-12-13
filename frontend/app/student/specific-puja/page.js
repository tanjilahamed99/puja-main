"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Topbar from "@/components/admin/Topbar";
import PageHeader from "@/components/admin/PageHeader";
import {
  browsePujaPackages,
  bookPujaPackage,
  getMyPujaBookings,
  getPujaPackageSlots,
  createPaytmOrder,
  createFamPayOrder,
  verifyFamPayPayment,
} from "@/action/student";
import {
  Loader2,
  QrCode,
  ExternalLink,
  CheckCircle2,
  Info,
  Smartphone,
} from "lucide-react";

// --- Helpers ---
function formatPrice(price) {
  if (price === undefined || price === null) return "—";
  return `₹${Number(price).toLocaleString("en-IN")}`;
}
function groupSlotsByDay(slots) {
  const map = new Map();
  for (const iso of slots) {
    const d = new Date(iso);
    const key = d.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(iso);
  }
  return Array.from(map.entries()).map(([day, times]) => ({ day, times }));
}

export default function SpecificPujaPage() {
  const router = useRouter();

  const [packages, setPackages] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [openForm, setOpenForm] = useState(null);
  const [method, setMethod] = useState("fampay");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // FamPay states
  const [fampayOrder, setFampayOrder] = useState(null);
  const [pendingPayload, setPendingPayload] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const bookingInFlight = useRef(false); // stops double booking (poll + button)

  // Slots states
  const [slots, setSlots] = useState({});
  const [slotsLoading, setSlotsLoading] = useState({});
  const [slotsError, setSlotsError] = useState({});
  const [selectedSlot, setSelectedSlot] = useState({});
  const [customMode, setCustomMode] = useState({});
  const [selectedDay, setSelectedDay] = useState({});

  const loadBookings = async () => {
    const { data } = await getMyPujaBookings();
    setBookings(data.bookings || []);
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [packagesRes] = await Promise.all([
          browsePujaPackages(),
          loadBookings(),
        ]);
        setPackages(packagesRes.data.packages || []);
      } catch (err) {
        setLoadError(
          err?.response?.data?.message ||
            "Could not load specific puja packages.",
        );
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  // --- Verify + book (auto = silent when payment not received yet) ---
  const handleVerifyFamPay = async (isAuto = false) => {
    if (!fampayOrder?.order_id || !pendingPayload) return;
    if (bookingInFlight.current) return;
    bookingInFlight.current = true;
    if (!isAuto) {
      setFormError("");
      setVerifying(true);
    }

    try {
      let verifyRes;
      try {
        ({ data: verifyRes } = await verifyFamPayPayment(fampayOrder.order_id));
      } catch (err) {
        if (!isAuto)
          setFormError(
            err?.response?.data?.message ||
              "We haven't received your payment yet.",
          );
        return;
      }
      if (!verifyRes?.success) {
        if (!isAuto)
          setFormError(
            verifyRes?.message || "We haven't received your payment yet.",
          );
        return;
      }

      const { pkg, payload } = pendingPayload;

      // Normally the server already created the booking from the details
      // saved with the order. Only an older order without them needs this.
      if (verifyRes.needsBooking) {
        const { data: bookRes } = await bookPujaPackage(pkg._id, {
          ...payload,
          method: "fampay",
          gatewayRef: fampayOrder.order_id,
        });
        if (!bookRes.booking) {
          setFormError(
            "Payment received, but booking failed. Please contact support with order " +
              fampayOrder.order_id,
          );
          return;
        }
      }
      await handleBookingSuccess(pkg);
    } catch (err) {
      setFormError(
        err?.response?.data?.message ||
          "Payment received, but booking failed. Please contact support.",
      );
    } finally {
      bookingInFlight.current = false;
      setVerifying(false);
    }
  };

  // --- Polling (only while a QR order is open) ---
  // --- Polling: ask OUR backend (webhook sets paid=true there) ---
  useEffect(() => {
    if (!fampayOrder?.order_id || !pendingPayload) return;

    const pollTimer = setInterval(() => {
      handleVerifyFamPay(true); // silent: verify, then book if paid
    }, 3000);

    // stop polling after 10 minutes
    const stopTimer = setTimeout(
      () => {
        clearInterval(pollTimer);
        setFormError("Payment timed out. If you paid, tap 'I have paid'.");
      },
      10 * 60 * 1000,
    );

    return () => {
      clearInterval(pollTimer);
      clearTimeout(stopTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fampayOrder, pendingPayload]);

  // --- When user returns from the UPI app, check immediately ---
  useEffect(() => {
    if (!fampayOrder?.order_id) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") handleVerifyFamPay(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fampayOrder, pendingPayload]);

  const fetchSlots = async (pkgId) => {
    setSlotsLoading((s) => ({ ...s, [pkgId]: true }));
    try {
      const { data } = await getPujaPackageSlots(pkgId);
      setSlots((s) => ({ ...s, [pkgId]: data.slots || [] }));
    } catch (err) {
      setSlotsError((s) => ({
        ...s,
        [pkgId]: "Could not load available slots.",
      }));
    } finally {
      setSlotsLoading((s) => ({ ...s, [pkgId]: false }));
    }
  };

  const openBookingForm = async (pkg) => {
    setFormError("");
    setMethod("fampay");
    setFampayOrder(null);
    setPendingPayload(null);
    setSubmitting(false);
    const next = openForm === pkg._id ? null : pkg._id;
    setOpenForm(next);
    if (next) await fetchSlots(pkg._id);
  };

  const handleBook = async (e, pkg) => {
    e.preventDefault();
    setFormError("");
    const form = new FormData(e.target);
    const participantInfo = {};
    (pkg.requiredInfoFields || []).forEach((f) => {
      participantInfo[f] = form.get(f);
    });

    const preferredDateTime = customMode[pkg._id]
      ? form.get("customDateTime")
      : selectedSlot[pkg._id];
    if (!preferredDateTime)
      return setFormError("Please choose a date and time for your puja.");

    const payload = {
      method,
      participantInfo,
      preferredDateTime: new Date(preferredDateTime).toISOString(),
    };
    setSubmitting(true);

    try {
      if (method === "paytm") {
        const { data } = await createPaytmOrder(pkg.price, {
          packageId: pkg._id,
        });
        if (!data?.paymentUrl)
          throw new Error("Failed to generate Paytm link.");

        localStorage.setItem(
          "pendingPujaBooking",
          JSON.stringify({ pkgId: pkg._id, payload }),
        );
        window.location.href = data.paymentUrl;
      } else if (method === "fampay") {
        // The date and participant details travel with the order, so the
        // booking can be created on the server as soon as the money arrives.
        const { data } = await createFamPayOrder(pkg.price, {
          packageId: pkg._id,
          booking: {
            participantInfo,
            preferredDateTime: payload.preferredDateTime,
          },
        });
        if (!data?.order_id) throw new Error("Failed to generate QR.");

        setPendingPayload({ pkg, payload });
        setFampayOrder(data);
        setSubmitting(false); // IMPORTANT: no auto window.open anymore
      } else {
        const { data } = await bookPujaPackage(pkg._id, payload);
        if (!data.booking) throw new Error(data.message || "Booking failed.");
        await handleBookingSuccess(pkg);
        setSubmitting(false);
      }
    } catch (err) {
      setFormError(
        err?.response?.data?.message || err.message || "Could not book.",
      );
      setSubmitting(false);
    }
  };

  const handleBookingSuccess = async (pkg) => {
    await loadBookings();
    setShowSuccessModal(true);
    setOpenForm(null);
    setFampayOrder(null);
    setPendingPayload(null);
    setSubmitting(false);
    setSelectedSlot((s) => ({ ...s, [pkg._id]: null }));
    setCustomMode((c) => ({ ...c, [pkg._id]: false }));
  };

  const renderSlotPicker = (pkg) => {
    const isLoading = slotsLoading[pkg._id];
    const err = slotsError[pkg._id];
    const grouped = groupSlotsByDay(slots[pkg._id] || []);
    const isCustom = !!customMode[pkg._id];
    const activeDay =
      selectedDay[pkg._id] || (grouped[0] ? grouped[0].day : null);
    const activeDaySlots =
      grouped.find((g) => g.day === activeDay)?.times || [];

    return (
      <div className="pt-3 border-t border-border space-y-3">
        {isLoading && <p className="text-xs text-inkSoft">Loading slots…</p>}
        {!isLoading && err && (
          <p className="text-xs text-red-600">
            {err}{" "}
            <button
              type="button"
              onClick={() => fetchSlots(pkg._id)}
              className="underline">
              Retry
            </button>
          </p>
        )}
        {!isLoading && !isCustom && grouped.length > 0 && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
              {grouped.map(({ day }) => (
                <button
                  key={day}
                  type="button"
                  onClick={() =>
                    setSelectedDay((d) => ({ ...d, [pkg._id]: day }))
                  }
                  className={`whitespace-nowrap text-xs px-3 py-1.5 rounded-full border transition ${day === activeDay ? "bg-maroon text-ivory border-maroon" : "bg-surface border-border"}`}>
                  {day}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {activeDaySlots.map((iso) => (
                <button
                  key={iso}
                  type="button"
                  onClick={() =>
                    setSelectedSlot((s) => ({ ...s, [pkg._id]: iso }))
                  }
                  className={`text-xs px-2 py-2 rounded-lg border transition ${selectedSlot[pkg._id] === iso ? "bg-maroon text-ivory border-maroon" : "bg-surface border-border"}`}>
                  {new Date(iso).toLocaleTimeString("en-US", {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </button>
              ))}
            </div>
          </>
        )}
        <label className="flex items-center gap-2 text-xs text-inkSoft cursor-pointer">
          <input
            type="checkbox"
            checked={isCustom}
            onChange={(e) => {
              setCustomMode((c) => ({ ...c, [pkg._id]: e.target.checked }));
              if (e.target.checked)
                setSelectedSlot((s) => ({ ...s, [pkg._id]: null }));
            }}
          />
          Pick a custom date &amp; time
        </label>
        {isCustom && (
          <input
            type="datetime-local"
            name="customDateTime"
            required
            className="input"
          />
        )}
      </div>
    );
  };

  return (
    <>
      <Topbar
        title="Specific Puja"
        subtitle="A private, one-on-one puja booked just for you"
      />

      {/* SUCCESS MODAL */}
      {showSuccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-surface border border-border rounded-2xl p-8 max-w-sm w-full text-center space-y-4 shadow-xl">
            <CheckCircle2 size={40} className="text-green-600 mx-auto" />
            <h2 className="font-display text-2xl font-semibold text-ink">
              Payment Successful!
            </h2>
            <p className="text-sm text-inkSoft">
              Your puja has been booked. The priest will confirm your requested
              time shortly.
            </p>
            <button
              onClick={() => setShowSuccessModal(false)}
              className="w-full bg-maroon text-ivory py-3 rounded-lg text-sm font-semibold mt-4">
              Go to My Bookings
            </button>
          </div>
        </div>
      )}

      <main className="px-6 lg:px-10 py-8 space-y-10">
        <div>
          <PageHeader
            title="Available Puja Packages"
            description="After payment, this is scheduled individually."
          />
          {loading && <p className="text-sm text-inkSoft">Loading packages…</p>}
          {!loading && loadError && (
            <p className="text-sm text-red-600">{loadError}</p>
          )}

          {!loading && !loadError && packages.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-5">
              {packages.map((pkg) => {
                const isOpen = openForm === pkg._id;
                const isFamPayPending = isOpen && fampayOrder !== null;
                const existingBooking = bookings.find(
                  (b) =>
                    b.package?._id === pkg._id &&
                    ["pending", "confirmed"].includes(b.status),
                );
                const isAlreadyBooked = !!existingBooking;

                return (
                  <div
                    key={pkg._id}
                    className="bg-surface border border-border rounded-xl p-5 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-lg font-semibold">
                        {pkg.name}
                      </h3>
                      {isAlreadyBooked && (
                        <span className="text-[10px] font-semibold text-green-700 bg-green-50 px-2 py-0.5 rounded-full border border-green-200">
                          Already Booked
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-inkSoft">{pkg.teacher?.name}</p>
                    <p className="text-sm text-inkSoft">{pkg.description}</p>

                    <div className="mt-auto pt-3 border-t border-border flex items-center justify-between">
                      <span className="font-display text-lg font-semibold">
                        {formatPrice(pkg.price)}
                      </span>
                      {isAlreadyBooked ? (
                        <span className="text-xs text-inkSoft">Booked</span>
                      ) : (
                        <button
                          onClick={() => openBookingForm(pkg)}
                          className="bg-maroon text-ivory px-4 py-2 rounded-lg text-sm font-semibold">
                          {isOpen ? "Cancel" : "Book Puja"}
                        </button>
                      )}
                    </div>

                    {isOpen && !isAlreadyBooked && (
                      <div className="pt-3 border-t border-border space-y-4">
                        {!isFamPayPending ? (
                          <form
                            onSubmit={(e) => handleBook(e, pkg)}
                            className="space-y-4">
                            {(pkg.requiredInfoFields || []).map((f) => (
                              <div key={f}>
                                <label className="block text-xs font-medium mb-1">
                                  {f}
                                </label>
                                <input name={f} required className="input" />
                              </div>
                            ))}

                            {renderSlotPicker(pkg)}

                            <div className="pt-3 border-t border-border">
                              <label className="block text-xs font-medium mb-1">
                                Payment Method
                              </label>
                              <select
                                value={method}
                                onChange={(e) => setMethod(e.target.value)}
                                className="input">
                                <option value="fampay">
                                  UPI (Pay with any UPI app / QR)
                                </option>
                                <option value="paytm">Paytm (Redirect)</option>
                              </select>
                            </div>

                            {formError && (
                              <div className="bg-red-50 text-red-700 px-3 py-2 rounded-lg text-sm">
                                {formError}
                              </div>
                            )}

                            <button
                              type="submit"
                              disabled={submitting}
                              className="w-full bg-maroon text-ivory py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60">
                              {submitting
                                ? "Processing…"
                                : `Confirm & Pay ${formatPrice(pkg.price)}`}
                            </button>
                          </form>
                        ) : (
                          <div className="bg-ivory border border-border rounded-lg p-4 text-center space-y-4">
                            <p className="flex items-center justify-center gap-2 font-semibold">
                              <QrCode size={18} /> Pay{" "}
                              {formatPrice(fampayOrder.amount)}
                            </p>

                            {/* Mobile: open UPI app directly */}
                            {fampayOrder.upi_intent && (
                              <a
                                href={fampayOrder.upi_intent}
                                className="md:hidden w-full flex justify-center items-center gap-2 bg-maroon text-ivory py-3 rounded-lg text-sm font-semibold">
                                <Smartphone size={16} /> Pay with UPI App
                              </a>
                            )}

                            {/* Desktop: scan QR (hidden on phones, can't scan own screen) */}
                            {fampayOrder.qr_url && (
                            <>
                            <div className="hidden md:inline-block bg-white p-2 rounded-xl border shadow-sm">
                              <img
                                src={fampayOrder.qr_url}
                                alt="UPI QR code"
                                className="w-48 h-48 object-contain"
                              />
                            </div>
                            <p className="hidden md:block text-xs text-inkSoft">
                              Scan with any UPI app
                            </p>
                            </>
                            )}
                            {!fampayOrder.upi_intent && !fampayOrder.qr_url && fampayOrder.checkout_url && (
                              <a href={fampayOrder.checkout_url} target="_blank" rel="noreferrer" className="w-full flex items-center justify-center gap-2 bg-maroon text-ivory py-3 rounded-lg text-sm font-semibold">
                                Pay on the secure payment page
                              </a>
                            )}
                            <p className="text-[11px] text-inkSoft">Pay exactly ₹{Number(fampayOrder.amount).toFixed(2)}. The few extra paise identify your payment.</p>

                            <div className="flex items-center justify-center gap-1 text-xs text-inkSoft">
                              <Loader2 size={14} className="animate-spin" />{" "}
                              Waiting for payment...
                            </div>

                            {formError && (
                              <div className="bg-red-50 text-red-700 p-2 rounded-lg text-xs flex items-start gap-2 text-left">
                                <Info size={16} />
                                <p>{formError}</p>
                              </div>
                            )}

                            <div className="flex flex-col gap-2">
                              {fampayOrder.checkout_url && (
                                <a
                                  href={fampayOrder.checkout_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="w-full flex justify-center items-center gap-1 bg-surface border border-maroon text-maroon py-2 rounded-lg text-xs font-semibold">
                                  <ExternalLink size={14} /> Open payment page
                                </a>
                              )}
                              <button
                                onClick={() => handleVerifyFamPay(false)}
                                disabled={verifying}
                                className="w-full bg-maroon text-ivory py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60">
                                {verifying ? "Verifying..." : "I have paid"}
                              </button>
                              <button
                                onClick={() => {
                                  setFampayOrder(null);
                                  setPendingPayload(null);
                                  setSubmitting(false);
                                  setFormError("");
                                }}
                                className="text-xs text-inkSoft underline">
                                Cancel Payment
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </>
  );
}
