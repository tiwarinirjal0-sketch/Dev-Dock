import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Trash2 } from "lucide-react";
import type { Deployment } from "../../types";
import { deploymentId } from "../../services/deploymentUtils";
import StatusBadge from "./StatusBadge";

function formatDate(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

interface Props {
  deployment: Deployment;
  onDelete: (deployment: Deployment) => void;
}

function DeploymentRow({ deployment, onDelete }: Props) {
  const id = deploymentId(deployment);
  return (
    <article className="deployment-row">
      <div className="deployment-main">
        <div className="deployment-title-line">
          <Link className="deployment-id" to={`/deployments/${id}`}>{deployment.siteName || id}</Link>
          <StatusBadge status={deployment.status} />
        </div>
        {deployment.status === "running" && deployment.url && (
          <a className="deployment-url" href={deployment.url} target="_blank" rel="noreferrer">
            {deployment.url}<ArrowUpRight size={14} aria-hidden="true" />
          </a>
        )}
        {deployment.status === "failed" && deployment.error && <p className="deployment-error">{deployment.error}</p>}
      </div>
      <div className="deployment-dates">
        <span>Created {formatDate(deployment.createdAt) ?? "—"}</span>
        {deployment.updatedAt && <span>Updated {formatDate(deployment.updatedAt) ?? "—"}</span>}
      </div>
      <button className="icon-button delete-button" type="button" aria-label="Delete deployment" onClick={() => onDelete(deployment)}>
        <Trash2 size={17} />
      </button>
    </article>
  );
}

export default memo(DeploymentRow);