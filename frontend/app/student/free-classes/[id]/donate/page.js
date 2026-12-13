"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import Link from "next/link";
import {
  Heart,
  CheckCircle2,
  QrCode,
  ExternalLink,
  Loader2,
  Info,
  Smartphone,
} from "lucide-react";
import Topbar from "@/components/admin/Topbar";
import { useFreeClass } from "@/lib/useFreeClass";
import {
  donateToFreeClass,
  createFamPayOrder,
  verifyFamPayPayment,
} from "@/action/student";

const PRESET_AMOUNTS = [51, 101, 251, 501];

export default function FreeClassDonatePage() {
  const params = useParams();
  const router = useRouter();
  const { freeClass, loading, notFound, error } = useFreeClass(params.id);

  const [amount, setAmount] = useState("");
  const [preset, setPreset] = useState(null);
  const [method, setMethod] = useState("fampay");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const [fampayOrder, setFampayOrder] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const inFlight = useRef(false); // prevents recording the donation twice

  const handleVerifyFamPay = async (isAuto = false) => {
    if (!fampayOrder?.order_id) return;
    if (inFlight.current) return;
    inFlight.current = true;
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

      // Payment confirmed. The server has already recorded the donation.
      if (verifyRes.amount) setAmount(String(verifyRes.amount));
      setShowSuccessModal(true);
      setFampayOrder(null);
    } catch (err) {
      setFormError(
        err?.response?.data?.message ||
          "Payment received, but we could not record it. Please contact support with order " +
            fampayOrder.order_id,
      );
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  // Poll our own backend while a payment is pending
  useEffect(() => {
    if (!fampayOrder?.order_id) return;
    const timer = setInterval(() => handleVerifyFamPay(true), 3000);
    const stop = setTimeout(() => {
      clearInterval(timer);
      setFormError("Payment timed out. If you paid, tap 'I have paid'.");
    }, 10 * 60 * 1000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fampayOrder]);

  // Check right away when the user returns from their UPI app
  useEffect(() => {
    if (!fampayOrder?.order_id) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") handleVerifyFamPay(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fampayOrder]);

  const handlePreset = (value) => {
    setPreset(value);
    setAmount(String(value));
    setFormError("");
  };
  const handleAmountChange = (e) => {
    setAmount(e.target.value);
    setPreset(null);
    setFormError("");
  };

  const handleDonate = async (e) => {
    e.preventDefault();
    const numeric = Number(amount);
    if (!numeric || numeric <= 0)
      return setFormError("Please enter a valid donation amount.");

    setFormError("");
    setSubmitting(true);
    try {
      if (method === "fampay") {
        const { data } = await createFamPayOrder(numeric, {
          isDonation: true,
          freeClassId: params.id,
        });
        if (!data?.order_id) throw new Error("Failed to generate payment.");
        setFampayOrder(data); // no auto window.open anymore
      } else {
        await donateToFreeClass(params.id, { amount: numeric, method });
        setShowSuccessModal(true);
      }
    } catch (err) {
      setFormError(
        err?.response?.data?.message ||
          err.message ||
          "Could not process donation.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading)
    return (
      <>
        <Topbar title="Loading…" />
        <main className="p-8 text-sm text-inkSoft">Loading…</main>
      </>
    );
  if (notFound || error)
    return (
      <>
        <Topbar title="Thanks!" />
        <main className="p-8">
          <Link href="/student/free-classes" className="text-maroon">
            Back to classes
          </Link>
        </main>
      </>
    );

  return (
    <>
      <Topbar title="Thanks for joining!" subtitle={freeClass.title} />

      {/* SUCCESS MODAL */}
      {showSuccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-surface border border-border rounded-2xl p-8 max-w-sm w-full text-center space-y-4 shadow-xl">
            <CheckCircle2 size={40} className="text-green-600 mx-auto" />
            <h2 className="font-display text-2xl font-semibold text-ink">
              Thank you! 🙏
            </h2>
            <p className="text-sm text-inkSoft">
              Your donation of{" "}
              <span className="font-semibold text-ink">
                ₹{Number(amount).toLocaleString("en-IN")}
              </span>{" "}
              helps keep these free classes running.
            </p>
            <button
              onClick={() => router.push("/student/free-classes")}
              className="w-full bg-maroon text-ivory py-3 rounded-lg text-sm font-semibold mt-4">
              Back to Free Classes
            </button>
          </div>
        </div>
      )}

      <main className="px-6 lg:px-10 py-8 max-w-lg">
        <div className="bg-surface border border-border rounded-xl p-6 sm:p-8">
          {!fampayOrder ? (
            <>
              <div className="flex items-center gap-2 text-sm font-medium mb-1">
                <Heart size={16} className="text-maroon" /> Enjoyed{" "}
                {freeClass.title}?
              </div>
              <p className="text-sm text-inkSoft mb-6">
                Consider a donation to support{" "}
                {freeClass.teacher?.name || "the teacher"} — entirely optional.
              </p>

              <form onSubmit={handleDonate} className="space-y-5">
                <div>
                  <label className="block text-sm font-medium mb-2">
                    Choose an amount
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {PRESET_AMOUNTS.map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => handlePreset(val)}
                        className={`rounded-lg border px-3 py-2.5 text-sm font-semibold transition ${preset === val ? "bg-maroon text-ivory border-maroon" : "bg-surface border-border hover:border-maroon"}`}>
                        ₹{val}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">
                    Or enter custom amount (₹)
                  </label>
                  <input
                    type="number"
                    min="10"
                    required
                    value={amount}
                    onChange={handleAmountChange}
                    className="input"
                    placeholder="e.g. 200"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">
                    Payment method
                  </label>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    className="input">
                    <option value="fampay">
                      UPI (Pay with any UPI app / QR)
                    </option>
                    <option value="phonepe">PhonePe</option>
                  </select>
                </div>
                {formError && <p className="text-sm text-red-600">{formError}</p>}
                <div className="flex gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={submitting || !amount}
                    className="flex-1 bg-maroon text-ivory py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60">
                    {submitting
                      ? "Processing…"
                      : amount
                        ? `Donate ₹${Number(amount).toLocaleString("en-IN")}`
                        : "Donate"}
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push("/student/free-classes")}
                    className="text-sm text-inkSoft px-4 hover:text-ink">
                    Skip
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="bg-ivory border border-border rounded-lg p-4 text-center space-y-4 max-w-sm mx-auto">
              <p className="flex items-center justify-center gap-2 font-semibold text-ink">
                <QrCode size={18} /> Pay ₹{fampayOrder.amount}
              </p>

              {/* Mobile: open UPI app directly */}
              {fampayOrder.upi_intent && (
                <a
                  href={fampayOrder.upi_intent}
                  className="md:hidden w-full flex justify-center items-center gap-2 bg-maroon text-ivory py-3 rounded-lg text-sm font-semibold">
                  <Smartphone size={16} /> Pay with UPI App
                </a>
              )}

              {/* Desktop: scan the QR */}
              {fampayOrder.qr_url && (
              <>
              <div className="hidden md:inline-block bg-white p-2 rounded-xl border border-border shadow-sm">
                <img
                  src={fampayOrder.qr_url}
                  alt="UPI QR Code"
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
                <Loader2 size={14} className="animate-spin" /> Waiting for
                payment...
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
                    setFormError("");
                  }}
                  className="text-xs text-inkSoft underline mt-1">
                  Cancel Payment
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </>
  );
}