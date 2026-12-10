"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { 
  bookPujaPackage, 
  enrollInCourse, 
  donateToFreeClass 
} from "@/action/student";

export default function PaymentSuccessPage() {
  const router = useRouter();
  const [status, setStatus] = useState("verifying");
  const [message, setMessage] = useState("Finalizing your order...");

  useEffect(() => {
    const fulfillOrder = async () => {
      try {
        // 1. Check for Puja Booking
        const pendingPuja = localStorage.getItem("pendingPujaBooking");
        if (pendingPuja) {
          const { pkgId, payload } = JSON.parse(pendingPuja);
          await bookPujaPackage(pkgId, { ...payload, method: "paytm" });
          localStorage.removeItem("pendingPujaBooking");
          setStatus("success");
          setMessage("Your Puja has been booked!");
          setTimeout(() => router.push("/student/specific-puja"), 3000);
          return;
        }

        // 2. Check for Course Enrollment
        const pendingCourse = localStorage.getItem("pendingCourseEnrollment");
        if (pendingCourse) {
          await enrollInCourse(pendingCourse, { method: "paytm" });
          localStorage.removeItem("pendingCourseEnrollment");
          setStatus("success");
          setMessage("You are now enrolled in the course!");
          setTimeout(() => router.push("/student/courses"), 3000);
          return;
        }

        // 3. Check for Donation
        const pendingDonation = localStorage.getItem("pendingDonation");
        if (pendingDonation) {
          const { freeClassId, amount } = JSON.parse(pendingDonation);
          await donateToFreeClass(freeClassId, { amount, method: "paytm" });
          localStorage.removeItem("pendingDonation");
          setStatus("success");
          setMessage("Thank you for your donation!");
          setTimeout(() => router.push("/student/free-classes"), 3000);
          return;
        }

        // Fallback if localStorage was cleared
        setStatus("success");
        setMessage("Payment successful!");
        setTimeout(() => router.push("/student/dashboard"), 3000);

      } catch (err) {
        console.error(err);
        setStatus("error");
        setMessage("Payment received, but we couldn't update your account. Please contact support.");
      }
    };

    fulfillOrder();
  }, [router]);

  return (
    <div className="flex h-screen items-center justify-center bg-surface px-4">
      <div className="text-center space-y-4 bg-white p-8 rounded-xl border shadow-sm max-w-md w-full">
        {status === "verifying" && (
          <>
            <Loader2 size={48} className="animate-spin text-maroon mx-auto" />
            <h1 className="text-xl font-semibold text-ink">{message}</h1>
            <p className="text-sm text-inkSoft">Please do not close this window.</p>
          </>
        )}
        {status === "success" && (
          <>
            <CheckCircle2 size={64} className="text-green-600 mx-auto" />
            <h1 className="text-2xl font-display font-semibold text-green-700">Success!</h1>
            <p className="text-sm text-inkSoft">{message}</p>
            <p className="text-xs text-inkSoft mt-4">Redirecting you now...</p>
          </>
        )}
        {status === "error" && (
          <>
            <XCircle size={64} className="text-red-600 mx-auto" />
            <h1 className="text-xl font-display font-semibold text-red-700">Oops!</h1>
            <p className="text-sm text-inkSoft">{message}</p>
            <button onClick={() => router.push("/student/dashboard")} className="mt-4 bg-maroon text-white px-6 py-2 rounded-lg font-medium">
              Go to Dashboard
            </button>
          </>
        )}
      </div>
    </div>
  );
}