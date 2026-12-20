import api from "./api";
import type { ApiEnvelope, Deployment } from "../types";

export async function listDeployments(signal?: AbortSignal) {
  const response = await api.get<ApiEnvelope<Deployment[]>>("/api/deployments", { signal });
  return response.data.data;
}

export async function getDeployment(id: string, signal?: AbortSignal) {
  const response = await api.get<ApiEnvelope<Deployment>>(`/api/deployments/${id}`, { signal });
  return response.data.data;
}

export async function createDeployment(file: File, siteName: string, onUploadProgress: (progress: number) => void) {
  const body = new FormData();
  body.append("siteName", siteName);
  body.append("file", file);
  const response = await api.post<{ id: string }>("/api/deployments", body, {
    onUploadProgress: (event) => {
      if (event.total) onUploadProgress(Math.round((event.loaded * 100) / event.total));
    },
  });
  return response.data.id;
}

export async function deleteDeployment(id: string) {
  await api.delete(`/api/deployments/${id}`);
}