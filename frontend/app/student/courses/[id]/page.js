"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ChevronLeft,
  CalendarDays,
  Clock3,
  Loader2,
  BookOpen,
  GraduationCap,
  Users,
  CheckCircle2,
  Sparkles,
  Play,
  QrCode,
  ExternalLink,
} from "lucide-react";
import Topbar from "@/components/admin/Topbar";
import JoinPujaButton from "@/components/JoinPujaButton";
import {
  getCoursePreview,
  enrollInCourse,
  getCourseLiveKitToken,
  createFamPayOrder,
  verifyFamPayPayment,
} from "@/action/student";

function formatDateTime(v) {
  if (!v) return "—";
  return new Date(v).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatDate(v) {
  if (!v) return "—";
  return new Date(v).toLocaleDateString("en-US", { dateStyle: "medium" });
}

function formatPrice(p) {
  if (p == null) return "—";
  return `₹${Number(p).toLocaleString("en-IN")}`;
}

export default function StudentCourseDetailPage() {
  const { id } = useParams();
  const router = useRouter();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Payment State
  const [method, setMethod] = useState("fampay");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  
  // FamPay State
  const [fampayOrder, setFampayOrder] = useState(null);
  const [verifying, setVerifying] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const res = await getCoursePreview(id);
      setData(res.data);
    } catch (err) {
      setError(err?.response?.data?.message || "Could not load this course.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleEnroll = async (e) => {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);

    try {
      if (method === "fampay") {
        const { data: res } = await createFamPayOrder(data.course.price, {
          courseId: data.course._id,
        });

        if (!res || !res.order_id) {
          throw new Error("Failed to generate payment QR. Please try again.");
        }

        setFampayOrder(res);

        if (res.checkout_url && res.open_in_new_tab) {
          window.open(res.checkout_url, "_blank");
        }
      } else {
        const { data: res } = await enrollInCourse(id, { method });
        if (!res.enrollment) {
          setFormError(res.message || "Enrollment failed.");
          return;
        }
        await load();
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

  const handleVerifyFamPay = async () => {
    if (!fampayOrder?.order_id) return;
    setFormError("");
    setVerifying(true);

    try {
      const { data: res } = await verifyFamPayPayment(fampayOrder.order_id, id);
      if (res.success || res.enrollment) {
        setFampayOrder(null);
        await load(); // Reload page to flip into enrolled state
      } else {
        setFormError(res.message || "Payment not found. Please try again.");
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

  /* ------------------------------ loading ------------------------------ */

  if (loading) {
    return (
      <>
        <Topbar title="Course" subtitle="Loading..." />
        <main className="px-6 lg:px-10 py-8 flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-inkSoft" />
        </main>
      </>
    );
  }

  if (error || !data?.course) {
    return (
      <>
        <Topbar title="Course not found" subtitle={error} />
        <main className="px-6 lg:px-10 py-8">
          <Link
            href="/student/courses"
            className="inline-flex items-center gap-1 text-maroon font-medium text-sm hover:underline"
          >
            <ChevronLeft size={16} /> Back to courses
          </Link>
        </main>
      </>
    );
  }

  const { course, enrollment, isEnrolled, joinability } = data;
  const isFamPayPending = fampayOrder !== null;

  return (
    <>
      <Topbar title={course.title} subtitle="Course details" />
      <main className="px-6 lg:px-10 py-8 max-w-4xl">
        <Link
          href={isEnrolled ? "/student/my-courses" : "/student/courses"}
          className="inline-flex items-center gap-1 text-sm text-inkSoft mb-6 hover:text-maroon"
        >
          <ChevronLeft size={16} />
          {isEnrolled ? "Back to my courses" : "Back to courses"}
        </Link>

        {/* Live session card (only for enrolled active students) */}
        {isEnrolled &&
          enrollment?.status === "active" &&
          course.liveKitRoomId &&
          joinability && (
            <div className="bg-surface border border-border rounded-xl p-6 mb-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-maroon/10">
                    <Play size={18} className="text-maroon" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-ink">
                      Next Live Session
                    </p>
                    <p className="text-xs text-inkSoft mt-1">
                      {joinability.nextStart
                        ? formatDateTime(joinability.nextStart)
                        : "Schedule pending"}
                    </p>
                    {!joinability.canJoin && joinability.reason && (
                      <p className="text-xs text-inkSoft mt-1">
                        {joinability.reason}
                      </p>
                    )}
                  </div>
                </div>

                <JoinPujaButton
                  bookingId={course._id}
                  opensAt={joinability.opensAt}
                  closesAt={joinability.closesAt}
                  canJoin={joinability.canJoin}
                  joinPath={`/live/course/student/${course._id}`}
                  fetchToken={getCourseLiveKitToken}
                  label="Join Class"
                  size="lg"
                />
              </div>
            </div>
          )}

        {/* Hero */}
        <div className="bg-surface border border-border rounded-xl overflow-hidden mb-6">
          {course.image && (
            <img
              src={course.image}
              alt={course.title}
              className="w-full h-56 object-cover"
            />
          )}
          <div className="p-6 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {course.category && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-maroon bg-maroon/5 px-2.5 py-1 rounded-full">
                  <BookOpen size={12} />
                  {course.category}
                </span>
              )}
              {course.status && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-700 bg-green-50 px-2.5 py-1 rounded-full border border-green-200">
                  <CheckCircle2 size={12} />
                  {course.status === "active" ? "Active" : course.status}
                </span>
              )}
            </div>

            <h1 className="font-display text-2xl font-semibold">
              {course.title}
            </h1>

            <p className="text-sm text-inkSoft leading-relaxed">
              {course.description}
            </p>

            <div className="pt-3 border-t border-border flex items-center justify-between flex-wrap gap-3">
              <div>
                <p className="text-xs text-inkSoft">One-time price</p>
                <p className="font-display text-xl font-semibold text-maroon">
                  {formatPrice(course.price)}
                </p>
              </div>

              {isEnrolled ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-green-700 bg-green-50 px-4 py-2 rounded-lg border border-green-200">
                  <CheckCircle2 size={16} />
                  You&apos;re enrolled
                </span>
              ) : (
                <span className="text-xs text-inkSoft max-w-[220px] text-right">
                  Full access to every scheduled live session.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Info grid */}
        <div className="bg-surface border border-border rounded-xl p-6 mb-6">
          <h2 className="font-display text-lg font-semibold mb-4">
            Course details
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            <InfoBlock
              icon={<CalendarDays size={18} className="text-maroon mt-0.5" />}
              label="Schedule"
              value={
                course.schedule?.days?.length
                  ? `${course.schedule.days.join(", ")}${
                      course.schedule.time ? ` · ${course.schedule.time}` : ""
                    }`
                  : "TBD"
              }
              sub={course.schedule?.timezone}
            />
            <InfoBlock
              icon={<Clock3 size={18} className="text-maroon mt-0.5" />}
              label="Session length"
              value={
                course.durationMinutes
                  ? `${course.durationMinutes} min`
                  : "—"
              }
            />
            <InfoBlock
              icon={<Users size={18} className="text-maroon mt-0.5" />}
              label="Total sessions"
              value={
                course.totalSessions ? String(course.totalSessions) : "—"
              }
            />
            <InfoBlock
              icon={<CalendarDays size={18} className="text-maroon mt-0.5" />}
              label="Starts"
              value={formatDate(course.startDate)}
            />
            <InfoBlock
              icon={<CalendarDays size={18} className="text-maroon mt-0.5" />}
              label="Ends"
              value={formatDate(course.endDate)}
            />
            <InfoBlock
              icon={<GraduationCap size={18} className="text-maroon mt-0.5" />}
              label="Teacher"
              value={course.teacher?.name || "—"}
              sub={course.teacher?.email}
            />
          </div>
        </div>

        {/* Syllabus */}
        {Array.isArray(course.syllabus) && course.syllabus.length > 0 && (
          <div className="bg-surface border border-border rounded-xl p-6 mb-6">
            <h2 className="font-display text-lg font-semibold mb-4 flex items-center gap-2">
              <Sparkles size={16} className="text-goldDeep" />
              Syllabus
            </h2>
            <ol className="space-y-3">
              {course.syllabus.map((item, i) => (
                <li
                  key={i}
                  className="flex items-start gap-3 text-sm text-inkSoft"
                >
                  <span className="shrink-0 w-6 h-6 rounded-full bg-maroon/10 text-maroon text-xs font-semibold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <span>
                    {typeof item === "string"
                      ? item
                      : item.title || JSON.stringify(item)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Enroll block (only if not enrolled) */}
        {!isEnrolled && (
          <div className="bg-surface border border-border rounded-xl p-6">
            <h2 className="font-display text-lg font-semibold mb-1">
              Enroll in this course
            </h2>
            <p className="text-sm text-inkSoft mb-5">
              One-time payment — gain lifetime access to all live sessions and
              course materials.
            </p>

            {!isFamPayPending ? (
              <form onSubmit={handleEnroll} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-ink mb-1.5">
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
                  className="w-full sm:w-auto bg-maroon text-ivory px-6 py-3 rounded-lg text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" /> Processing…
                    </>
                  ) : (
                    `Enroll — Pay ${formatPrice(course.price)}`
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
                  <img
                    src={fampayOrder.qr_url}
                    alt="FamPay QR Code"
                    className="w-48 h-48 object-contain"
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
          </div>
        )}
      </main>
    </>
  );
}

function InfoBlock({ icon, label, value, sub }) {
  return (
    <div className="flex items-start gap-3">
      {icon}
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{label}</p>
        <p className="text-sm text-inkSoft mt-1">{value}</p>
        {sub && <p className="text-xs text-inkSoft mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}