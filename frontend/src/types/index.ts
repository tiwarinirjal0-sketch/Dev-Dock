export type DeploymentStatus = "queued" | "building" | "running" | "failed";

export interface Deployment {
  _id?: string;
  id?: string;
  siteName?: string;
  status: DeploymentStatus;
  url?: string | null;
  error?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface User {
  username: string;
  email: string;
  profile?: string;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
}
