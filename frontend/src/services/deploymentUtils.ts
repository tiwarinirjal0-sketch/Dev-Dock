import type { Deployment } from "../types";

export function deploymentId(deployment: Deployment) {
  return deployment._id ?? deployment.id ?? "";
}