"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Loader2,
  Video,
  Radio,
} from "lucide-react";
import { toast } from "sonner";

import {
  getMyFreeClass,
  startFreeClassSession,
  endFreeClassSession,
  getFreeClassLiveKitToken,
} from "@/action/teacher";
import Badge from "@/components/admin/Badge";
import JoinPujaButton from "@/components/JoinPujaButton";

const statusVariant = {
  scheduled: "warning",
  live: "success",
  completed: "neutral",
  cancelled: "danger",
};

const formatStatus = (s) =>
  s ? s.charAt(0).toUpperCase() + s.slice(1) : "Unknown";

const formatDateTime = (v) => {
  if (!v) return "Not scheduled";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Dhaka",
    dateStyle: "full",
    timeStyle: "short",
  }).format(new Date(v));
};

const formatDuration = (m) => {
  if (!m) return "—";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
};

export default function TeacherFreeClassDetailsPage() {
  const params = useParams();
  const router = useRouter();

  const [freeClass, setFreeClass] = useState(null);
  const [joinability, setJoinability] = useState(null);
  const [loading, setLoading] = useState(true);
  const [completing, setCompleting] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      const { data } = await getMyFreeClass(params.id);
      setFreeClass(data?.freeClass || null);
      setJoinability(data?.joinability || null);
    } catch (err) {
      toast.error(
        err?.response?.data?.message || "Failed to load free class"
      );
      router.push("/teacher/free-classes");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (params?.id) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params?.id]);

  const handleComplete = async () => {
    if (!freeClass || completing) return;
    if (
      !window.confirm(
        "Mark this class as completed? Students will no longer be able to join."
      )
    )
      return;

    try {
      setCompleting(true);
      const { data } = await endFreeClassSession(freeClass._id);
      setFreeClass(data?.freeClass || { ...freeClass, status: "completed" });
      toast.success("Class marked as completed");
    } catch (err) {
      toast.error(
        err?.response?.data?.message || "Could not complete the class"
      );
    } finally {
      setCompleting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 px-6 lg:px-10 py-8">
        <div className="h-4 w-32 animate-pulse rounded bg-gray-200" />
        <div className="h-7 w-64 animate-pulse rounded bg-gray-200" />
        <div className="h-44 animate-pulse rounded-xl border border-gray-200 bg-white" />
      </div>
    );
  }

  if (!freeClass) {
    return (
      <div className="px-6 lg:px-10 py-8">
        <div className="rounded-xl border border-gray-200 bg-white px-5 py-14 text-center">
          <p className="text-sm font-medium text-gray-700">
            Free class not found
          </p>
          <Link
            href="/teacher/free-classes"
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <ArrowLeft size={15} />
            Back to free classes
          </Link>
        </div>
      </div>
    );
  }

  const isCompleted = freeClass.status === "completed";
  const isCancelled = freeClass.status === "cancelled";
  const isLive = freeClass.status === "live";
  const isScheduled = freeClass.status === "scheduled";

  // A session that has finished its window but is still "live"/"scheduled"
  // — this is the case the teacher needs to see the "Complete" button.
  const now = Date.now();
  const endMs = freeClass.dateTime
    ? new Date(freeClass.dateTime).getTime() +
      (freeClass.durationMinutes || 60) * 60_000
    : null;
  const windowEnded = endMs ? now > endMs : false;

  const canMarkComplete = !isCompleted && !isCancelled;

  return (
    <div className="space-y-6 px-6 lg:px-10 py-8">
      {/* Header */}
      <div>
        <Link
          href="/teacher/free-classes"
          className="mb-3 inline-flex items-center gap-2 text-sm text-gray-500 transition hover:text-gray-900"
        >
          <ArrowLeft size={15} />
          Back to Free Classes
        </Link>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">
              {freeClass.title}
            </h1>
            <p className="mt-1 text-sm text-gray-500">
              {freeClass.teacher?.name || "—"}
            </p>
          </div>
          <Badge variant={statusVariant[freeClass.status] || "neutral"}>
            {formatStatus(freeClass.status)}
          </Badge>
        </div>
      </div>

      {/* Finished banner (if window ended but status isn't completed) */}
      {windowEnded && !isCompleted && !isCancelled && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          This class session has ended. Mark it as <b>completed</b> so students
          can no longer join.
        </div>
      )}

      {/* Live session card */}
      {!isCompleted && !isCancelled && (
        <div className="rounded-xl border border-gray-200 bg-white">
          <div className="border-b border-gray-200 px-5 py-4">
            <h2 className="text-base font-semibold text-gray-900">
              Live Session
            </h2>
            <p className="mt-0.5 text-sm text-gray-500">
              {isLive
                ? "The class is currently live."
                : "Joining opens a few minutes before the scheduled time."}
            </p>
          </div>

          <div className="p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-100">
                  {isLive ? (
                    <Radio size={18} className="text-emerald-600" />
                  ) : (
                    <Video size={18} className="text-gray-600" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">
                    {isLive ? "Live now" : "LiveKit Room Ready"}
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-gray-500">
                    {freeClass.liveKitRoomId || "—"}
                  </p>
                  {joinability && !joinability.canJoin && joinability.reason && (
                    <p className="mt-2 text-xs text-gray-500">
                      {joinability.reason}
                    </p>
                  )}
                </div>
              </div>

              {joinability && (
                <JoinPujaButton
                  bookingId={freeClass._id}
                  opensAt={joinability.opensAt}
                  closesAt={joinability.closesAt}
                  canJoin={joinability.canJoin}
                  joinPath={`/live/free-class/teacher/${freeClass._id}`}
                  fetchToken={(id) => startFreeClassSession(id)} // start returns token
                  label={isLive ? "Rejoin Class" : "Start Class"}
                  size="lg"
                  exitPath={`/teacher/free-classes/${freeClass._id}`}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Class info */}
      <div className="rounded-xl border border-gray-200 bg-white">
        <div className="border-b border-gray-200 px-5 py-4">
          <h2 className="text-base font-semibold text-gray-900">
            Class Details
          </h2>
        </div>
        <div className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-100">
              <CalendarDays size={17} className="text-gray-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500">Scheduled for</p>
              <p className="mt-1 text-sm font-medium text-gray-900">
                {formatDateTime(freeClass.dateTime)}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-100">
              <Clock3 size={17} className="text-gray-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500">Duration</p>
              <p className="mt-1 text-sm font-medium text-gray-900">
                {formatDuration(freeClass.durationMinutes)}
              </p>
            </div>
          </div>

          {freeClass.endedAt && (
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-100">
                <CheckCircle2 size={17} className="text-emerald-600" />
              </div>
              <div>
                <p className="text-xs text-gray-500">Completed at</p>
                <p className="mt-1 text-sm font-medium text-gray-900">
                  {formatDateTime(freeClass.endedAt)}
                </p>
              </div>
            </div>
          )}
        </div>

        {freeClass.description && (
          <div className="border-t border-gray-200 px-5 py-4">
            <p className="text-xs text-gray-500 mb-1">Description</p>
            <p className="text-sm leading-6 text-gray-700">
              {freeClass.description}
            </p>
          </div>
        )}
      </div>

      {/* Action bar */}
      {canMarkComplete ? (
        <div className="flex flex-col-reverse gap-3 border-t border-gray-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/teacher/free-classes"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <ArrowLeft size={15} />
            Back to Free Classes
          </Link>

          <button
            type="button"
            onClick={handleComplete}
            disabled={completing}
            className={`inline-flex h-10 items-center justify-center gap-2 rounded-lg px-5 text-sm font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-50 ${
              windowEnded || isLive
                ? "bg-emerald-600 hover:bg-emerald-700"
                : "bg-gray-900 hover:bg-gray-800"
            }`}
          >
            {completing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <CheckCircle2 size={16} />
            )}
            {completing ? "Completing…" : "Mark Class as Completed"}
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between border-t border-gray-200 pt-5">
          <Link
            href="/teacher/free-classes"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <ArrowLeft size={15} />
            Back to Free Classes
          </Link>

          {isCompleted ? (
            <div className="flex items-center gap-2 text-sm font-medium text-gray-600">
              <CheckCircle2 size={17} className="text-emerald-600" />
              Class Completed
            </div>
          ) : isCancelled ? (
            <div className="text-sm font-medium text-red-600">
              Class Cancelled
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}