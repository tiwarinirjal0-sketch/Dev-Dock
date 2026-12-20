import axios from "axios";

const api = axios.create({
  // Production frontend and API share an origin through the frontend Nginx proxy.
  baseURL: import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:5000" : ""),
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("devdock_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const requestUrl = error.config?.url ?? "";
      const isAuthSubmission = /\/api\/auth\/(login|register)$/.test(requestUrl);
      if (!isAuthSubmission) {
        localStorage.removeItem("devdock_token");
        localStorage.removeItem("devdock_username");
        window.dispatchEvent(new Event("devdock:unauthorized"));
        if (!window.location.pathname.startsWith("/login")) {
          window.location.assign("/login");
        }
      }
    }
    return Promise.reject(error);
  },
);

export function getErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError<{ message?: string; msg?: string; error?: { message?: string } }>(error)) {
    return error.response?.data?.error?.message ?? error.response?.data?.message ?? error.response?.data?.msg ?? fallback;
  }
  return fallback;
}

export default api;
