"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ChevronLeft, CalendarDays, Clock3, Loader2, BookOpen, GraduationCap, Users, CheckCircle2, Sparkles, Play, QrCode, ExternalLink, Info } from "lucide-react";
import Topbar from "@/components/admin/Topbar";
import JoinPujaButton from "@/components/JoinPujaButton";
import { getCoursePreview, enrollInCourse, getCourseLiveKitToken, createFamPayOrder, verifyFamPayPayment } from "@/action/student";

function formatDateTime(v) { return v ? new Date(v).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—"; }
function formatDate(v) { return v ? new Date(v).toLocaleDateString("en-US", { dateStyle: "medium" }) : "—"; }
function formatPrice(p) { return p == null ? "—" : `₹${Number(p).toLocaleString("en-IN")}`; }

export default function StudentCourseDetailPage() {
  const { id } = useParams();
  const router = useRouter();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [method, setMethod] = useState("fampay");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  
  const [fampayOrder, setFampayOrder] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);

  const load = async () => {
    try {
      setLoading(true); setError("");
      const res = await getCoursePreview(id);
      setData(res.data);
    } catch (err) { setError(err?.response?.data?.message || "Could not load this course."); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (id) load(); }, [id]);

  // SMART POLLING
  useEffect(() => {
    if (!fampayOrder?.order_id) return;
    const pollTimer = setInterval(async () => {
      try {
        const res = await fetch(`https://famgateway.in/api/checkout-status.php?order_id=${fampayOrder.order_id}`);
        const resData = await res.json();
        if (resData.status === "success") {
          clearInterval(pollTimer);
          await handleVerifyFamPay(true);
        } else if (resData.status === "expired") {
          clearInterval(pollTimer);
          setFormError("This payment link has expired. Please try again.");
          setFampayOrder(null);
        }
      } catch (err) { console.error(err); }
    }, 3000);
    return () => clearInterval(pollTimer);
  }, [fampayOrder]);

  const handleEnroll = async (e) => {
    e.preventDefault(); setFormError(""); setSubmitting(true);
    try {
      if (method === "fampay") {
        const { data: res } = await createFamPayOrder(data.course.price, { courseId: data.course._id });
        if (!res?.order_id) throw new Error("Failed to generate QR.");
        setFampayOrder(res);
        if (res.checkout_url && res.open_in_new_tab) window.open(res.checkout_url, "_blank");
      } else {
        const { data: res } = await enrollInCourse(id, { method });
        if (!res.enrollment) return setFormError(res.message || "Enrollment failed.");
        setShowSuccessModal(true);
        await load();
      }
    } catch (err) { setFormError(err?.response?.data?.message || err.message || "Enrollment failed."); }
    finally { setSubmitting(false); }
  };

  const handleVerifyFamPay = async (isAuto = false) => {
    if (!fampayOrder?.order_id) return;
    if (!isAuto) setFormError("");
    setVerifying(true);
    try {
      const { data: res } = await verifyFamPayPayment(fampayOrder.order_id, id);
      if (!res.success) return setFormError(res.message || "We haven't received your payment yet.");
      setShowSuccessModal(true);
      setFampayOrder(null);
      await load();
    } catch (err) { setFormError(err?.response?.data?.message || "Verification failed."); }
    finally { setVerifying(false); }
  };

  if (loading) return <><Topbar title="Course" /><main className="p-8 flex justify-center"><Loader2 className="animate-spin" /></main></>;
  if (error || !data?.course) return <><Topbar title="Error" /><main className="p-8"><Link href="/student/courses" className="text-maroon">← Back</Link></main></>;

  const { course, enrollment, isEnrolled, joinability } = data;

  return (
    <>
      <Topbar title={course.title} subtitle="Course details" />
      
      {/* SUCCESS MODAL */}
      {showSuccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-surface border border-border rounded-2xl p-8 max-w-sm w-full text-center space-y-4 shadow-xl">
            <CheckCircle2 size={40} className="text-green-600 mx-auto" />
            <h2 className="font-display text-2xl font-semibold text-ink">Enrollment Successful!</h2>
            <p className="text-sm text-inkSoft">You now have full access to all live sessions and course materials.</p>
            <button onClick={() => setShowSuccessModal(false)} className="w-full bg-maroon text-ivory py-3 rounded-lg text-sm font-semibold mt-4">Start Learning</button>
          </div>
        </div>
      )}

      <main className="px-6 lg:px-10 py-8 max-w-4xl">
        <Link href={isEnrolled ? "/student/my-courses" : "/student/courses"} className="inline-flex items-center gap-1 text-sm text-inkSoft mb-6 hover:text-maroon"><ChevronLeft size={16} /> Back</Link>

        {isEnrolled && enrollment?.status === "active" && joinability && (
          <div className="bg-surface border border-border rounded-xl p-6 mb-6 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-maroon/10"><Play size={18} className="text-maroon" /></div>
              <div>
                <p className="text-sm font-medium">Next Live Session</p>
                <p className="text-xs text-inkSoft">{joinability.nextStart ? formatDateTime(joinability.nextStart) : "Schedule pending"}</p>
              </div>
            </div>
            <JoinPujaButton bookingId={course._id} opensAt={joinability.opensAt} closesAt={joinability.closesAt} canJoin={joinability.canJoin} joinPath={`/live/course/student/${course._id}`} fetchToken={getCourseLiveKitToken} label="Join Class" size="lg" />
          </div>
        )}

        <div className="bg-surface border border-border rounded-xl overflow-hidden mb-6">
          {course.image && <img src={course.image} alt={course.title} className="w-full h-56 object-cover" />}
          <div className="p-6 space-y-3">
            <h1 className="font-display text-2xl font-semibold">{course.title}</h1>
            <p className="text-sm text-inkSoft">{course.description}</p>
            <div className="pt-3 border-t border-border flex items-center justify-between">
              <div><p className="text-xs text-inkSoft">One-time price</p><p className="font-display text-xl font-semibold text-maroon">{formatPrice(course.price)}</p></div>
              {isEnrolled ? <span className="text-sm font-semibold text-green-700 bg-green-50 px-4 py-2 rounded-lg flex items-center gap-1"><CheckCircle2 size={16} /> Enrolled</span> : <span className="text-xs text-inkSoft">Full access to every session.</span>}
            </div>
          </div>
        </div>

        {/* Enroll Section */}
        {!isEnrolled && (
          <div className="bg-surface border border-border rounded-xl p-6">
            <h2 className="font-display text-lg font-semibold mb-1">Enroll in this course</h2>
            {!fampayOrder ? (
              <form onSubmit={handleEnroll} className="space-y-4 mt-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Payment method</label>
                  <select value={method} onChange={(e) => setMethod(e.target.value)} className="input">
                    <option value="fampay">UPI (FamPay)</option>
                    <option value="phonepe">PhonePe</option>
                  </select>
                </div>
                {formError && <p className="text-sm text-red-600">{formError}</p>}
                <button type="submit" disabled={submitting} className="w-full bg-maroon text-ivory px-6 py-3 rounded-lg text-sm font-semibold disabled:opacity-60">
                  {submitting ? "Processing..." : `Enroll — Pay ${formatPrice(course.price)}`}
                </button>
              </form>
            ) : (
              <div className="bg-ivory border border-border rounded-lg p-4 text-center space-y-4 max-w-sm mx-auto mt-4">
                <p className="flex items-center justify-center gap-2 font-semibold"><QrCode size={18} /> Scan to Pay {formatPrice(fampayOrder.amount)}</p>
                <div className="bg-white p-2 rounded-xl inline-block border shadow-sm"><img src={fampayOrder.qr_url} alt="QR" className="w-48 h-48 object-contain" /></div>
                <div className="flex items-center justify-center gap-1 text-xs text-inkSoft"><Loader2 size={14} className="animate-spin" /> Waiting for payment...</div>
                {formError && <div className="bg-red-50 text-red-700 p-2 rounded-lg text-xs flex items-start gap-2 text-left"><Info size={16} /><p>{formError}</p></div>}
                <div className="flex flex-col gap-2">
                  {fampayOrder.checkout_url && <a href={fampayOrder.checkout_url} target="_blank" className="w-full flex justify-center items-center gap-1 bg-surface border border-maroon text-maroon py-2 rounded-lg text-xs font-semibold"><ExternalLink size={14} /> Open UPI App</a>}
                  <button onClick={() => handleVerifyFamPay(false)} disabled={verifying} className="w-full bg-maroon text-ivory py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60">{verifying ? "Verifying..." : "I have paid"}</button>
                  <button onClick={() => setFampayOrder(null)} className="text-xs text-inkSoft underline">Cancel Payment</button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </>
  );
}