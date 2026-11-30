"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, ExternalLink, QrCode } from "lucide-react";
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
  return `${days.join(", ")}${time ? ` · ${time}` : ""}${
    tz ? ` · ${tz}` : ""
  }`;
}

export default function BrowseCoursesPage() {
  const router = useRouter();
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Enrollment & Payment state
  const [openForm, setOpenForm] = useState(null);
  const [method, setMethod] = useState("fampay"); // Default to FamPay
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // FamPay specific state
  const [fampayOrder, setFampayOrder] = useState(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await browseCourses();
        setCourses(data.courses || []);
      } catch (err) {
        setError(
          err?.response?.data?.message ||
            "Could not load courses. Please try again."
        );
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // Reset state when opening/closing a new form
  const handleToggleForm = (courseId) => {
    if (openForm === courseId) {
      setOpenForm(null);
      setFampayOrder(null);
    } else {
      setOpenForm(courseId);
      setFampayOrder(null);
      setFormError("");
      setMethod("fampay");
    }
  };

  const handleEnroll = async (e, course) => {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);

    try {
      if (method === "fampay") {
        // 1. Generate FamPay Order via backend
        const { data } = await createFamPayOrder(course.price, {
          courseId: course._id,
        });

        if (!data || !data.order_id) {
          throw new Error("Failed to generate payment QR. Please try again.");
        }

        // 2. Show QR Code UI
        setFampayOrder(data);

        // 3. Auto open checkout in new tab if requested by backend
        if (data.checkout_url && data.open_in_new_tab) {
          window.open(data.checkout_url, "_blank");
        }
      } else {
        // Fallback for PhonePe / PayPal (direct enrollment logic)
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
          "Enrollment failed. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyFamPay = async (course) => {
    if (!fampayOrder?.order_id) return;
    setFormError("");
    setVerifying(true);

    try {
      // Verify payment with backend
      const { data } = await verifyFamPayPayment(fampayOrder.order_id, course._id);

      if (data.success || data.enrollment) {
        handleSuccess(course);
      } else {
        setFormError(data.message || "Payment not found. Please try again.");
      }
    } catch (err) {
      setFormError(
        err?.response?.data?.message ||
          "Payment verification failed. Are you sure you paid?"
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleSuccess = (course) => {
    setCourses((prev) =>
      prev.map((c) => (c._id === course._id ? { ...c, isEnrolled: true } : c))
    );
    setOpenForm(null);
    setFampayOrder(null);
    router.push(`/student/courses/${course._id}`);
  };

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
                  className="bg-surface border border-border rounded-xl overflow-hidden flex flex-col"
                >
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
                      className="self-start text-sm font-medium text-maroon hover:underline"
                    >
                      View details →
                    </button>

                    <div className="mt-auto pt-3 border-t border-border flex items-center justify-between">
                      <span className="font-display text-lg font-semibold">
                        {formatPrice(c.price)}
                      </span>

                      {enrolled ? (
                        <button
                          type="button"
                          onClick={() => router.push(`/student/courses/${c._id}`)}
                          className="bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-green-700"
                        >
                          Go to Course
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleToggleForm(c._id)}
                          className="bg-maroon text-ivory px-4 py-2 rounded-lg text-sm font-semibold"
                        >
                          {open ? "Cancel" : "Enroll"}
                        </button>
                      )}
                    </div>

                    {/* ─── PAYMENT / ENROLL FORM ─── */}
                    {open && !enrolled && (
                      <div className="pt-3 border-t border-border space-y-3">
                        {!isFamPayPending ? (
                          <form
                            onSubmit={(e) => handleEnroll(e, c)}
                            className="space-y-3"
                          >
                            <div>
                              <label className="block text-xs font-medium text-inkSoft mb-1">
                                Payment method
                              </label>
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
                              <p className="text-sm text-danger">{formError}</p>
                            )}
                            <button
                              type="submit"
                              disabled={submitting}
                              className="w-full bg-maroon text-ivory px-4 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2"
                            >
                              {submitting ? (
                                <>
                                  <Loader2 size={16} className="animate-spin" /> Generating...
                                </>
                              ) : (
                                `Pay ${formatPrice(c.price)}`
                              )}
                            </button>
                          </form>
                        ) : (
                          /* ─── FAMPAY QR UI ─── */
                          <div className="bg-ivory border border-border rounded-lg p-4 text-center space-y-4">
                            <div className="flex items-center justify-center gap-2 text-sm font-semibold text-ink">
                              <QrCode size={18} className="text-maroon" />
                              Scan to Pay {formatPrice(fampayOrder.amount)}
                            </div>
                            
                            <div className="bg-white p-2 rounded-xl inline-block border border-border shadow-sm">
                              <img
                                src={fampayOrder.qr_url}
                                alt="FamPay QR Code"
                                className="w-40 h-40 object-contain"
                              />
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
                              
                              {formError && (
                                <p className="text-sm text-danger mt-1">{formError}</p>
                              )}

                              <button
                                type="button"
                                onClick={() => handleVerifyFamPay(c)}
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