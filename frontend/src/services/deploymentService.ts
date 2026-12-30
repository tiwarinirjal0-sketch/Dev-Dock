import api from "./api";
import type { ApiEnvelope, Deployment } from "../types";

export interface DeploymentEnvEntry {
  key: string;
  value: string;
  build: boolean;
}

export interface DeploymentOptions {
  rootDir?: string;
  port?: string | number;
  healthPath?: string;
  installCommand?: string;
  buildCommand?: string;
  startCommand?: string;
  env?: DeploymentEnvEntry[];
}

export async function listDeployments(signal?: AbortSignal) {
  const response = await api.get<ApiEnvelope<Deployment[]>>("/api/deployments", { signal });
  return response.data.data;
}

export async function getDeployment(id: string, signal?: AbortSignal) {
  const response = await api.get<ApiEnvelope<Deployment>>(`/api/deployments/${id}`, { signal });
  return response.data.data;
}

export async function createDeployment(
  file: File,
  siteName: string,
  options: DeploymentOptions,
  onUploadProgress: (progress: number) => void,
) {
  const body = new FormData();
  body.append("siteName", siteName);
  body.append("file", file);

  const fields: Array<[string, string | number | undefined]> = [
    ["rootDir", options.rootDir?.trim()],
    ["port", options.port === undefined || options.port === "" ? undefined : String(options.port).trim()],
    ["healthPath", options.healthPath?.trim()],
    ["installCommand", options.installCommand?.trim()],
    ["buildCommand", options.buildCommand?.trim()],
    ["startCommand", options.startCommand?.trim()],
  ];
  for (const [name, value] of fields) {
    if (value !== undefined && value !== "") body.append(name, String(value));
  }
  const env = (options.env ?? []).filter((entry) => entry.key.trim() || entry.value);
  if (env.length) body.append("env", JSON.stringify(env));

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
