import API from "@/config/axios";

export const getMyCourses = () => API.get("/teacher/courses");
export const getCourseLiveKitToken = (id) =>
  API.get(`/teacher/courses/${id}/livekit-token`);
export const getCourseEnrollments = (id) =>
  API.get(`/teacher/courses/${id}/enrollments`);
export const markAttendance = (id, data) =>
  API.post(`/teacher/courses/${id}/attendance`, data);
export const getAttendance = (id, params) =>
  API.get(`/teacher/courses/${id}/attendance`, { params });

export const getMyFreeClasses = () => API.get("/teacher/free-classes");

export const getUpcomingSchedule = () => {
  return API.get("/teacher/schedule/upcoming");
};

export const completePujaBooking = (bookingId) => {
  return API.patch(`/teacher/specific-puja/bookings/${bookingId}/complete`);
};

export const startFreeClassSession = (freeClassId) =>
  API.post(`/teacher/free-classes/${freeClassId}/start`);

export const getMyFreeClass = (id) => API.get(`/teacher/free-classes/${id}`);

export const endFreeClassSession = (freeClassId) =>
  API.post(`/teacher/free-classes/${freeClassId}/end`);

export const getPujaBookingLiveKitToken = (bookingId) =>
  API.get(`/teacher/specific-puja/bookings/${bookingId}/livekit-token`);

export const startPujaBooking = (bookingId) =>
  API.post(`/teacher/specific-puja/bookings/${bookingId}/start`);

export const getMyPujaPackages = (params = {}) =>
  API.get("/teacher/specific-puja/packages", { params });

export const getMyPujaBookings = (params = {}) =>
  API.get("/teacher/specific-puja/bookings", { params });

export const getMyPujaBooking = (id) =>
  API.get(`/teacher/specific-puja/bookings/${id}`);

// ── Specific puja — actions ───────────────────────────
export const confirmPujaBooking = (id, data = {}) =>
  API.patch(`/teacher/specific-puja/bookings/${id}/confirm`, data);

export const reschedulePujaBooking = (id, data) =>
  API.patch(`/teacher/specific-puja/bookings/${id}/reschedule`, data);

export const cancelPujaBooking = (id, data = {}) =>
  API.patch(`/teacher/specific-puja/bookings/${id}/cancel`, data);
