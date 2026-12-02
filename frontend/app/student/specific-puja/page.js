"use client";

import { useEffect, useState } from "react";
import Topbar from "@/components/admin/Topbar";
import PageHeader from "@/components/admin/PageHeader";
import Badge from "@/components/admin/Badge";
import JoinPujaButton from "@/components/JoinPujaButton";
import {
  browsePujaPackages,
  bookPujaPackage,
  getMyPujaBookings,
  getPujaPackageSlots,
  getPujaBookingLiveKitToken,
  cancelPujaBooking,
  createFamPayOrder,
  verifyFamPayPayment,
} from "@/action/student";
import { Loader2, QrCode, ExternalLink } from "lucide-react";

/* ------------------------------ helpers ------------------------------ */

function formatPrice(price) {
  if (price === undefined || price === null) return "—";
  return `₹${Number(price).toLocaleString("en-IN")}`;
}

function formatScheduled(dateTime) {
  if (!dateTime) return "To be scheduled";
  return new Date(dateTime).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDuration(minutes) {
  if (!minutes) return "—";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function toLocalInputValue(date) {
  const d = new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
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

const badgeVariant = {
  pending: "warning",
  confirmed: "success",
  completed: "neutral",
  cancelled: "danger",
};

const statusLabel = {
  pending: "Pending",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
};

/* ------------------------------ component ------------------------------ */

export default function SpecificPujaPage() {
  const [packages, setPackages] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [openForm, setOpenForm] = useState(null);
  const [method, setMethod] = useState("fampay");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // FamPay State
  const [pendingPayload, setPendingPayload] = useState(null); // Holds the data to send after payment
  const [fampayOrder, setFampayOrder] = useState(null);
  const [verifying, setVerifying] = useState(false);

  const [slots, setSlots] = useState({});
  const [slotsLoading, setSlotsLoading] = useState({});
  const [slotsError, setSlotsError] = useState({});
  const [selectedSlot, setSelectedSlot] = useState({});
  const [customMode, setCustomMode] = useState({});
  const [selectedDay, setSelectedDay] = useState({});

  const [cancellingId, setCancellingId] = useState(null);
  const [cancelError, setCancelError] = useState("");

  const loadBookings = async () => {
    const { data } = await getMyPujaBookings();
    setBookings(data.bookings || []);
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const [packagesRes] = await Promise.all([
          browsePujaPackages(),
          loadBookings(),
        ]);
        setPackages(packagesRes.data.packages || []);
      } catch (err) {
        setLoadError(
          err?.response?.data?.message ||
            "Could not load specific puja packages. Please try again."
        );
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  /* --------------------------- slot loading --------------------------- */

  const fetchSlots = async (pkgId) => {
    setSlotsLoading((s) => ({ ...s, [pkgId]: true }));
    setSlotsError((s) => ({ ...s, [pkgId]: "" }));
    try {
      const { data } = await getPujaPackageSlots(pkgId);
      setSlots((s) => ({ ...s, [pkgId]: data.slots || [] }));
    } catch (err) {
      setSlots((s) => ({ ...s, [pkgId]: [] }));
      setSlotsError((s) => ({
        ...s,
        [pkgId]:
          err?.response?.data?.message ||
          "Could not load available slots. You can still pick a custom time.",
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
    
    const next = openForm === pkg._id ? null : pkg._id;
    setOpenForm(next);
    if (next) {
      await fetchSlots(pkg._id);
    }
  };

  /* ------------------------------ booking ------------------------------ */

  const handleBook = async (e, pkg) => {
    e.preventDefault();
    setFormError("");

    const form = new FormData(e.target);
    const participantInfo = {};
    (pkg.requiredInfoFields || []).forEach((field) => {
      participantInfo[field] = form.get(field);
    });

    const preferredDateTime = customMode[pkg._id]
      ? form.get("customDateTime")
      : selectedSlot[pkg._id];

    if (!preferredDateTime) {
      setFormError("Please choose a date and time for your puja.");
      return;
    }

    const iso = new Date(preferredDateTime).toISOString();
    const payload = { method, participantInfo, preferredDateTime: iso };

    setSubmitting(true);
    try {
      if (method === "fampay") {
        // 1. Generate FamPay Order
        const { data } = await createFamPayOrder(pkg.price, {
          packageId: pkg._id,
        });

        if (!data || !data.order_id) {
          throw new Error("Failed to generate payment QR. Please try again.");
        }

        // 2. Save payload to use after payment verifies
        setPendingPayload({ pkg, payload });
        setFampayOrder(data);

        // 3. Auto open tab
        if (data.checkout_url && data.open_in_new_tab) {
          window.open(data.checkout_url, "_blank");
        }
      } else {
        // Direct booking for other methods
        const { data } = await bookPujaPackage(pkg._id, payload);
        if (!data.booking) {
          setFormError(data.message || "Could not book this puja.");
          return;
        }
        handleBookingSuccess(pkg);
      }
    } catch (err) {
      const status = err?.response?.status;
      const msg =
        err?.response?.data?.message ||
        err.message ||
        "Could not book this puja. Please try again.";

      setFormError(msg);

      if (status === 409) {
        await fetchSlots(pkg._id);
        setSelectedSlot((s) => ({ ...s, [pkg._id]: null }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyFamPay = async () => {
    if (!fampayOrder?.order_id || !pendingPayload) return;
    setFormError("");
    setVerifying(true);

    try {
      // 1. Verify payment
      const { data: verifyRes } = await verifyFamPayPayment(fampayOrder.order_id);
      if (!verifyRes.success) {
        setFormError(verifyRes.message || "Payment not found.");
        return;
      }

      // 2. Payment successful, create the booking
      const { pkg, payload } = pendingPayload;
      const { data: bookRes } = await bookPujaPackage(pkg._id, {
        ...payload,
        gatewayRef: fampayOrder.order_id, // attach ref
      });

      if (!bookRes.booking) {
        setFormError(bookRes.message || "Booking creation failed after payment.");
        return;
      }

      handleBookingSuccess(pkg);
    } catch (err) {
      setFormError(
        err?.response?.data?.message || "Verification or booking failed."
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleBookingSuccess = async (pkg) => {
    await loadBookings();
    setOpenForm(null);
    setFampayOrder(null);
    setPendingPayload(null);
    setSelectedSlot((s) => ({ ...s, [pkg._id]: null }));
    setCustomMode((c) => ({ ...c, [pkg._id]: false }));
    setSelectedDay((d) => ({ ...d, [pkg._id]: null }));
  };

  /* ------------------------------ cancel ------------------------------ */

  const canCancel = (booking) => {
    if (!["pending", "confirmed"].includes(booking.status)) return false;
    const when =
      booking.confirmedDateTime ||
      booking.proposedDateTime ||
      booking.scheduledDateTime;
    if (!when) return true;
    return new Date(when).getTime() > Date.now();
  };

  const handleCancelBooking = async (booking) => {
    if (!window.confirm("Cancel this puja booking?")) return;

    setCancelError("");
    try {
      setCancellingId(booking._id);
      await cancelPujaBooking(booking._id);
      await loadBookings();
    } catch (err) {
      const msg =
        err?.response?.data?.message || "Could not cancel the booking.";
      setCancelError(msg);
    } finally {
      setCancellingId(null);
    }
  };

  /* --------------------------- render: slots --------------------------- */

  const renderSlotPicker = (pkg) => {
    const isLoading = slotsLoading[pkg._id];
    const err = slotsError[pkg._id];
    const list = slots[pkg._id] || [];
    const grouped = groupSlotsByDay(list);
    const isCustom = !!customMode[pkg._id];
    const activeDay = selectedDay[pkg._id] || (grouped[0] ? grouped[0].day : null);
    const activeDaySlots = grouped.find((g) => g.day === activeDay)?.times || [];

    return (
      <div className="pt-3 border-t border-border space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-inkSoft">Choose a date &amp; time</p>
          {pkg.durationMinutes && (
            <span className="text-[11px] text-inkSoft">~{formatDuration(pkg.durationMinutes)}</span>
          )}
        </div>

        {isLoading && <p className="text-xs text-inkSoft">Loading available slots…</p>}
        {!isLoading && err && (
          <p className="text-xs text-danger">
            {err}{" "}
            <button type="button" onClick={() => fetchSlots(pkg._id)} className="underline">Retry</button>
          </p>
        )}

        {!isLoading && !isCustom && grouped.length > 0 && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
              {grouped.map(({ day }) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelectedDay((d) => ({ ...d, [pkg._id]: day }))}
                  className={`whitespace-nowrap text-xs px-3 py-1.5 rounded-full border transition ${
                    day === activeDay ? "bg-maroon text-ivory border-maroon" : "bg-surface border-border hover:border-maroon"
                  }`}
                >
                  {day}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {activeDaySlots.map((iso) => {
                const dt = new Date(iso);
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelectedSlot((s) => ({ ...s, [pkg._id]: iso }))}
                    className={`text-xs px-2 py-2 rounded-lg border transition ${
                      selectedSlot[pkg._id] === iso ? "bg-maroon text-ivory border-maroon" : "bg-surface border-border hover:border-maroon"
                    }`}
                  >
                    {dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {!isLoading && !isCustom && grouped.length === 0 && !err && (
          <p className="text-xs text-inkSoft">No preset slots available. Pick a custom time below.</p>
        )}

        <label className="flex items-center gap-2 text-xs text-inkSoft cursor-pointer">
          <input
            type="checkbox"
            checked={isCustom}
            onChange={(e) => {
              const on = e.target.checked;
              setCustomMode((c) => ({ ...c, [pkg._id]: on }));
              if (on) setSelectedSlot((s) => ({ ...s, [pkg._id]: null }));
            }}
          />
          Pick a custom date &amp; time instead
        </label>

        {isCustom && (
          <input
            type="datetime-local"
            name="customDateTime"
            required
            className="input"
            min={toLocalInputValue(new Date(Date.now() + (pkg.minLeadTimeHours ?? 24) * 3600 * 1000))}
            max={toLocalInputValue(new Date(Date.now() + (pkg.maxLeadTimeDays ?? 60) * 24 * 3600 * 1000))}
          />
        )}
      </div>
    );
  };

  /* --------------------------- render: bookings --------------------------- */

  const renderBookings = () => {
    return (
      <div className="bg-surface border border-border rounded-xl overflow-hidden">
        {cancelError && (
          <div className="border-b border-red-200 bg-red-50 px-5 py-3 text-sm text-red-700">{cancelError}</div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-inkSoft border-b border-border">
                <th className="px-5 py-3 font-medium">Package</th>
                <th className="px-5 py-3 font-medium">Scheduled</th>
                <th className="px-5 py-3 font-medium">Duration</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium text-right">Session</th>
              </tr>
            </thead>
            <tbody>
              {!loading && bookings.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-inkSoft">You haven&apos;t booked a specific puja yet.</td>
                </tr>
              )}
              {bookings.map((b) => {
                const proposed = b.proposedDateTime || b.scheduledDateTime || null;
                const canShowJoin = b.status === "confirmed" && b.liveKitRoomId && b.joinability;
                const showCancel = canCancel(b);

                return (
                  <tr key={b._id} className="border-b border-border last:border-0">
                    <td className="px-5 py-3.5 font-medium">{b.package?.name || "Package removed"}</td>
                    <td className="px-5 py-3.5 text-inkSoft">
                      {b.status === "pending" ? (
                        <span>Requested: <span className="text-ink">{formatScheduled(proposed)}</span></span>
                      ) : b.status === "cancelled" ? (
                        <span className="line-through">{formatScheduled(b.confirmedDateTime || proposed)}</span>
                      ) : (
                        formatScheduled(b.confirmedDateTime || b.scheduledDateTime)
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-inkSoft">{formatDuration(b.durationMinutes)}</td>
                    <td className="px-5 py-3.5">
                      <Badge variant={badgeVariant[b.status] || "neutral"}>{statusLabel[b.status] || b.status}</Badge>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {canShowJoin && (
                          <JoinPujaButton
                            bookingId={b._id}
                            opensAt={b.joinability.opensAt}
                            closesAt={b.joinability.closesAt}
                            canJoin={b.joinability.canJoin}
                            joinPath={`/live/specific-puja/student/${b._id}`}
                            fetchToken={getPujaBookingLiveKitToken}
                            label="Join"
                            size="sm"
                          />
                        )}
                        {showCancel && (
                          <button
                            type="button"
                            onClick={() => handleCancelBooking(b)}
                            disabled={cancellingId === b._id}
                            className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-50"
                          >
                            {cancellingId === b._id ? "Cancelling…" : "Cancel"}
                          </button>
                        )}
                        {!canShowJoin && !showCancel && <span className="text-xs text-inkSoft">—</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  /* ------------------------------ render ------------------------------ */

  return (
    <>
      <Topbar title="Specific Puja" subtitle="A private, one-on-one puja booked just for you" />
      <main className="px-6 lg:px-10 py-8 space-y-10">
        <div>
          <PageHeader
            title="Available Puja Packages"
            description="After payment, this is scheduled individually and conducted in a private session for you."
          />

          {loading && <p className="text-sm text-inkSoft">Loading packages…</p>}
          {!loading && loadError && <p className="text-sm text-danger">{loadError}</p>}
          {!loading && !loadError && packages.length === 0 && (
            <p className="text-sm text-inkSoft">No puja packages are available right now.</p>
          )}

          {!loading && !loadError && packages.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-5">
              {packages.map((pkg) => {
                const isOpen = openForm === pkg._id;
                const isFamPayPending = isOpen && fampayOrder !== null;

                // Check if user already has an active booking for this specific package
                const existingBooking = bookings.find(
                  (b) => b.package?._id === pkg._id && ["pending", "confirmed"].includes(b.status)
                );
                const isAlreadyBooked = !!existingBooking;

                return (
                  <div key={pkg._id} className="bg-surface border border-border rounded-xl p-5 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-lg font-semibold">{pkg.name}</h3>
                      <div className="flex flex-col items-end gap-1">
                        {pkg.durationMinutes && (
                          <span className="text-[11px] text-inkSoft border border-border rounded-full px-2 py-0.5">
                            {formatDuration(pkg.durationMinutes)}
                          </span>
                        )}
                        {isAlreadyBooked && (
                          <span className="text-[10px] font-semibold text-green-700 bg-green-50 px-2 py-0.5 rounded-full border border-green-200">
                            Already Booked
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-sm text-inkSoft">{pkg.teacher?.name || "Teacher TBD"}</p>
                    <p className="text-sm text-inkSoft">{pkg.description}</p>

                    {pkg.availabilityNote && <p className="text-xs text-inkSoft italic">{pkg.availabilityNote}</p>}

                    <div className="mt-auto pt-3 border-t border-border flex items-center justify-between">
                      <span className="font-display text-lg font-semibold">{formatPrice(pkg.price)}</span>
                      
                      {isAlreadyBooked ? (
                        <button
                          type="button"
                          disabled
                          className="bg-gray-100 text-gray-500 px-4 py-2 rounded-lg text-sm font-semibold cursor-not-allowed"
                        >
                          Already Booked
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openBookingForm(pkg)}
                          className="bg-maroon text-ivory px-4 py-2 rounded-lg text-sm font-semibold"
                        >
                          {isOpen ? "Cancel" : "Book This Puja"}
                        </button>
                      )}
                    </div>

                    {isOpen && !isAlreadyBooked && (
                      <div className="pt-3 border-t border-border space-y-4">
                        {!isFamPayPending ? (
                          <form onSubmit={(e) => handleBook(e, pkg)} className="space-y-4">
                            {(pkg.requiredInfoFields || []).length > 0 && (
                              <div className="space-y-3">
                                <p className="text-xs font-medium text-inkSoft">Your details</p>
                                {(pkg.requiredInfoFields || []).map((field) => (
                                  <div key={field}>
                                    <label className="block text-xs font-medium text-inkSoft mb-1">{field}</label>
                                    <input name={field} type="text" required className="input" />
                                  </div>
                                ))}
                              </div>
                            )}

                            {renderSlotPicker(pkg)}

                            <div className="pt-3 border-t border-border">
                              <label className="block text-xs font-medium text-inkSoft mb-1">Payment method</label>
                              <select
                                value={method}
                                onChange={(e) => setMethod(e.target.value)}
                                className="input"
                              >
                                <option value="fampay">UPI (FamPay)</option>
                                <option value="phonepe">PhonePe</option>
                                <option value="paypal">PayPal</option>
                              </select>
                            </div>

                            {formError && (
                              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                                {formError}
                              </div>
                            )}

                            <button
                              type="submit"
                              disabled={submitting}
                              className="w-full bg-maroon text-ivory px-4 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2"
                            >
                              {submitting ? (
                                <><Loader2 size={16} className="animate-spin" /> Processing…</>
                              ) : (
                                `Confirm & Pay ${formatPrice(pkg.price)}`
                              )}
                            </button>
                          </form>
                        ) : (
                          /* ─── FAMPAY QR UI ─── */
                          <div className="bg-ivory border border-border rounded-lg p-4 text-center space-y-4 max-w-sm mx-auto">
                            <div className="flex items-center justify-center gap-2 text-sm font-semibold text-ink">
                              <QrCode size={18} className="text-maroon" />
                              Scan to Pay {formatPrice(fampayOrder.amount)}
                            </div>
                            
                            <div className="bg-white p-2 rounded-xl inline-block border border-border shadow-sm">
                              <img src={fampayOrder.qr_url} alt="FamPay QR Code" className="w-48 h-48 object-contain" />
                            </div>

                            <p className="text-[11px] text-inkSoft">
                              Order ID: <span className="font-mono">{fampayOrder.order_id}</span><br/>
                              Expires at: {fampayOrder.expires_at_ist}
                            </p>

                            <div className="flex flex-col gap-2">
                              {fampayOrder.checkout_url && (
                                <a
                                  href={fampayOrder.checkout_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="w-full flex items-center justify-center gap-1.5 bg-surface border border-maroon text-maroon py-2 rounded-lg text-xs font-semibold hover:bg-maroon/5"
                                >
                                  <ExternalLink size={14} /> Open UPI App
                                </a>
                              )}
                              
                              {formError && <p className="text-sm text-danger mt-1">{formError}</p>}

                              <button
                                type="button"
                                onClick={handleVerifyFamPay}
                                disabled={verifying}
                                className="w-full bg-maroon text-ivory py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2 mt-1"
                              >
                                {verifying ? (
                                  <><Loader2 size={16} className="animate-spin" /> Verifying...</>
                                ) : (
                                  "I have paid"
                                )}
                              </button>
                              
                              <button
                                type="button"
                                onClick={() => setFampayOrder(null)}
                                className="text-xs text-inkSoft hover:text-ink mt-1 underline"
                              >
                                Cancel Payment
                              </button>
                            </div>
                          </div>
                        )}
                        
                        {!isFamPayPending && (
                          <p className="text-[11px] text-inkSoft text-center">
                            The priest will confirm your requested time shortly.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <h3 className="font-display font-semibold text-lg mb-4">My Bookings</h3>
          {renderBookings()}
        </div>
      </main>
    </>
  );
}