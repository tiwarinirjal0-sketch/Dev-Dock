import type { DeploymentStatus } from "../../types";

export default function StatusBadge({ status }: { status: DeploymentStatus }) {
  return <span className={`status-badge status-${status}`}><span aria-hidden="true" />{status}</span>;
}