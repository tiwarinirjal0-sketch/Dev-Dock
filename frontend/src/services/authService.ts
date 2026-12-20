import api from "./api";
import type { ApiEnvelope, User } from "../types";

interface LoginResponse {
  token: string;
}

export async function register(username: string, password: string, email: string) {
  await api.post("/api/auth/register", { username, password, email });
}

export async function login(username: string, password: string) {
  const response = await api.post<LoginResponse>("/api/auth/login", { username, password });
  return response.data.token;
}

export async function getUser(username: string, signal?: AbortSignal) {
  const response = await api.get<ApiEnvelope<User>>(
    `/api/auth/user/${encodeURIComponent(username)}`,
    { signal },
  );
  return response.data.data;
}

export async function updateUser(profile: string, email: string) {
  const response = await api.put<ApiEnvelope<User>>("/api/auth/update", { profile, email });
  return response.data.data;
}