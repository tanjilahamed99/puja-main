"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Loader2,
  ExternalLink,
  QrCode,
  Smartphone,
} from "lucide-react";
import Topbar from "@/components/admin/Topbar";
import PageHeader from "@/components/admin/PageHeader";
import {
  browseCourses,
  enrollInCourse,
  createFamPayOrder,
  verifyFamPayPayment,
} from "@/action/student";

function formatPrice(p) {
  if (p == null) return "—";
  return `₹${Number(p).toLocaleString("en-IN")}`;
}

function scheduleText(course) {
  const days = course?.schedule?.days;
  const time = course?.schedule?.time;
  const tz = course?.schedule?.timezone;
  if (!days || days.length === 0) return "Schedule TBD";
  return `${days.join(", ")}${time ? ` · ${time}` : ""}${tz ? ` · ${tz}` : ""}`;
}

export default function BrowseCoursesPage() {
  const router = useRouter();
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [openForm, setOpenForm] = useState(null);
  const [method, setMethod] = useState("fampay");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const [fampayOrder, setFampayOrder] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const inFlight = useRef(false); // prevents double enroll (poll + button)

  useEffect(() => {
    (async () => {
      try {
        const { data } = await browseCourses();
        setCourses(data.courses || []);
      } catch (err) {
        setError(
          err?.response?.data?.message ||
            "Could not load courses. Please try again.",
        );
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleToggleForm = (courseId) => {
    setFampayOrder(null);
    setFormError("");
    setSubmitting(false);
    setMethod("fampay");
    setOpenForm(openForm === courseId ? null : courseId);
  };

  const handleEnroll = async (e, course) => {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);

    try {
      if (method === "fampay") {
        const { data } = await createFamPayOrder(course.price, {
          courseId: course._id,
        });
        if (!data?.order_id) {
          throw new Error("Failed to generate payment. Please try again.");
        }
        setFampayOrder(data); // no auto window.open anymore
      } else {
        const { data } = await enrollInCourse(course._id, { method });
        if (!data.enrollment) {
          setFormError(data.message || "Enrollment failed.");
          return;
        }
        handleSuccess(course);
      }
    } catch (err) {
      setFormError(
        err?.response?.data?.message ||
          err.message ||
          "Enrollment failed. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Ask our backend whether the payment arrived. isAuto = silent polling.
  const handleVerifyFamPay = async (course, isAuto = false) => {
    if (!fampayOrder?.order_id || !course) return;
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

      // Payment confirmed. The server has already created the payment and
      // the enrollment (so it works even if this page had been closed).
      handleSuccess(course);
    } catch (err) {
      setFormError(
        err?.response?.data?.message ||
          "Payment received, but enrollment failed. Please contact support.",
      );
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  const handleSuccess = (course) => {
    setCourses((prev) =>
      prev.map((c) => (c._id === course._id ? { ...c, isEnrolled: true } : c)),
    );
    setOpenForm(null);
    setFampayOrder(null);
    router.push(`/student/courses/${course._id}`);
  };

  // Poll our own backend every 3s while a payment is pending
  useEffect(() => {
    if (!fampayOrder?.order_id || !openForm) return;
    const course = courses.find((c) => c._id === openForm);
    if (!course) return;

    const timer = setInterval(() => handleVerifyFamPay(course, true), 3000);
    const stop = setTimeout(() => {
      clearInterval(timer);
      setFormError("Payment timed out. If you paid, tap 'I have paid'.");
    }, 10 * 60 * 1000);

    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fampayOrder, openForm]);

  // Check right away when the user comes back from their UPI app
  useEffect(() => {
    if (!fampayOrder?.order_id || !openForm) return;
    const course = courses.find((c) => c._id === openForm);
    const onVisible = () => {
      if (document.visibilityState === "visible")
        handleVerifyFamPay(course, true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fampayOrder, openForm]);

  return (
    <>
      <Topbar
        title="Courses"
        subtitle="Full-package subscription courses with live classes"
      />
      <main className="px-6 lg:px-10 py-8 space-y-6">
        <PageHeader
          title="Available Courses"
          description="One-time payment. Full access to every scheduled live session."
        />

        {loading && <p className="text-sm text-inkSoft">Loading courses…</p>}
        {!loading && error && <p className="text-sm text-danger">{error}</p>}
        {!loading && !error && courses.length === 0 && (
          <p className="text-sm text-inkSoft">
            No courses are available right now.
          </p>
        )}

        {!loading && !error && courses.length > 0 && (
          <div className="grid sm:grid-cols-2 gap-5">
            {courses.map((c) => {
              const open = openForm === c._id;
              const enrolled = !!c.isEnrolled;
              const isFamPayPending = open && fampayOrder !== null;

              return (
                <div
                  key={c._id}
                  className="bg-surface border border-border rounded-xl overflow-hidden flex flex-col">
                  {c.image && (
                    <img
                      src={c.image}
                      alt={c.title}
                      className="h-40 w-full object-cover"
                    />
                  )}
                  <div className="p-5 flex-1 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-lg font-semibold">
                        {c.title}
                      </h3>
                      {enrolled && (
                        <span className="inline-flex items-center gap-1 shrink-0 text-[11px] font-semibold text-green-700 bg-green-50 px-2 py-1 rounded-full border border-green-200">
                          <CheckCircle2 size={11} />
                          Enrolled
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-inkSoft">
                      {c.teacher?.name || "Teacher TBD"} · {scheduleText(c)}
                    </p>
                    <p className="text-sm text-inkSoft">{c.description}</p>

                    <button
                      type="button"
                      onClick={() => router.push(`/student/courses/${c._id}`)}
                      className="self-start text-sm font-medium text-maroon hover:underline">
                      View details →
                    </button>

                    <div className="mt-auto pt-3 border-t border-border flex items-center justify-between">
                      <span className="font-display text-lg font-semibold">
                        {formatPrice(c.price)}
                      </span>

                      {enrolled ? (
                        <button
                          type="button"
                          onClick={() =>
                            router.push(`/student/courses/${c._id}`)
                          }
                          className="bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-green-700">
                          Go to Course
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleToggleForm(c._id)}
                          className="bg-maroon text-ivory px-4 py-2 rounded-lg text-sm font-semibold">
                          {open ? "Cancel" : "Enroll"}
                        </button>
                      )}
                    </div>

                    {open && !enrolled && (
                      <div className="pt-3 border-t border-border space-y-3">
                        {!isFamPayPending ? (
                          <form
                            onSubmit={(e) => handleEnroll(e, c)}
                            className="space-y-3">
                            <div>
                              <label className="block text-xs font-medium text-inkSoft mb-1">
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
                                <option value="paypal">PayPal</option>
                              </select>
                            </div>
                            {formError && (
                              <p className="text-sm text-danger">{formError}</p>
                            )}
                            <button
                              type="submit"
                              disabled={submitting}
                              className="w-full bg-maroon text-ivory px-4 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2">
                              {submitting ? (
                                <>
                                  <Loader2
                                    size={16}
                                    className="animate-spin"
                                  />{" "}
                                  Generating...
                                </>
                              ) : (
                                `Pay ${formatPrice(c.price)}`
                              )}
                            </button>
                          </form>
                        ) : (
                          <div className="bg-ivory border border-border rounded-lg p-4 text-center space-y-4">
                            <div className="flex items-center justify-center gap-2 text-sm font-semibold text-ink">
                              <QrCode size={18} className="text-maroon" />
                              Pay {formatPrice(fampayOrder.amount)}
                            </div>

                            {/* Mobile: open UPI app directly */}
                            {fampayOrder.upi_intent && (
                              <a
                                href={fampayOrder.upi_intent}
                                className="md:hidden w-full flex items-center justify-center gap-2 bg-maroon text-ivory py-3 rounded-lg text-sm font-semibold">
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
                                className="w-40 h-40 object-contain"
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

                            <p className="text-[11px] text-inkSoft">
                              Order ID:{" "}
                              <span className="font-mono">
                                {fampayOrder.order_id}
                              </span>
                            </p>

                            {formError && (
                              <p className="text-sm text-danger">{formError}</p>
                            )}

                            <div className="flex flex-col gap-2">
                              {fampayOrder.checkout_url && (
                                <a
                                  href={fampayOrder.checkout_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="w-full flex items-center justify-center gap-1.5 bg-surface border border-maroon text-maroon py-2 rounded-lg text-xs font-semibold hover:bg-maroon/5">
                                  <ExternalLink size={14} /> Open payment page
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => handleVerifyFamPay(c, false)}
                                disabled={verifying}
                                className="w-full bg-maroon text-ivory py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2">
                                {verifying ? (
                                  <>
                                    <Loader2
                                      size={16}
                                      className="animate-spin"
                                    />{" "}
                                    Verifying...
                                  </>
                                ) : (
                                  "I have paid"
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setFampayOrder(null);
                                  setFormError("");
                                }}
                                className="text-xs text-inkSoft hover:text-ink underline">
                                Cancel Payment
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}