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
} from "lucide-react";
import Topbar from "@/components/admin/Topbar";
import JoinPujaButton from "@/components/JoinPujaButton";
import {
  getCoursePreview,
  enrollInCourse,
  getCourseLiveKitToken,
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

  const [method, setMethod] = useState("phonepe");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const res = await getCoursePreview(id);
      setData(res.data);
    } catch (err) {
      setError(
        err?.response?.data?.message || "Could not load this course."
      );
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
      const { data: res } = await enrollInCourse(id, { method });
      if (!res.enrollment) {
        setFormError(res.message || "Enrollment failed.");
        return;
      }
      // Reload so the page flips into the enrolled view
      await load();
    } catch (err) {
      setFormError(
        err?.response?.data?.message || "Enrollment failed. Please try again."
      );
    } finally {
      setSubmitting(false);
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
                className="w-full sm:w-auto bg-maroon text-ivory px-6 py-3 rounded-lg text-sm font-semibold disabled:opacity-60"
              >
                {submitting
                  ? "Processing…"
                  : `Enroll — Pay ${formatPrice(course.price)}`}
              </button>
            </form>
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