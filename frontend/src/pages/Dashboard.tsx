import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Link, useParams } from "react-router-dom";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import Loader from "../components/common/Loader";
import StatusBadge from "../components/common/StatusBadge";
import { getDeployment } from "../services/deploymentService";
import { getErrorMessage } from "../services/api";
import type { Deployment } from "../types";

const steps = ["Queued", "Extract", "Build image", "Start container", "Health check", "Live"];

function formatDate(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function ConfigRow({ label, value }: { label: string; value?: string | number | null }) {
  if (value === undefined || value === null || value === "") return null;
  return <div><dt>{label}</dt><dd>{String(value)}</dd></div>;
}

export default function Dashboard() {
  const { id = "" } = useParams();
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void getDeployment(id, controller.signal).then(setDeployment).catch((requestError: unknown) => {
      if (!axios.isCancel(requestError)) setError(getErrorMessage(requestError, "We couldn’t load this deployment."));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    const updateVisibility = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const status = deployment?.status;
  useEffect(() => {
    if (!status || !["queued", "building"].includes(status) || !visible) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (inFlight.current || document.visibilityState !== "visible") return;
      inFlight.current = true;
      void getDeployment(id, controller.signal).then(setDeployment).catch((requestError: unknown) => {
        if (!axios.isCancel(requestError)) setError(getErrorMessage(requestError, "Status refresh failed."));
      }).finally(() => { inFlight.current = false; });
    }, 3000);
    return () => { window.clearInterval(timer); controller.abort(); inFlight.current = false; };
  }, [status, id, visible]);

  if (loading) return <section className="page"><Loader label="Loading deployment" /></section>;
  if (error || !deployment) return <section className="page"><div className="panel error-state"><p role="alert">{error || "Deployment not found."}</p><Link className="text-link" to="/">Back to deployments</Link></div></section>;

  const activeStage = deployment.status === "queued" ? 0 : deployment.status === "building" ? 2 : deployment.status === "running" ? steps.length : 2;
  const envKeys = deployment.envKeys ?? [];

  return (
    <section className="page detail-page">
      <div className="breadcrumb"><Link to="/">Deployments</Link><ChevronRight size={14} /><span>{id}</span></div>
      <header className="detail-heading">
        <div><p className="eyebrow">Deployment</p><h1>{id}</h1><p className="detail-meta">Created {formatDate(deployment.createdAt)}</p></div>
        <StatusBadge status={deployment.status} />
      </header>

      {deployment.status === "running" && deployment.url && <a className="live-url" href={deployment.url} target="_blank" rel="noreferrer">{deployment.url}<ArrowUpRight size={16} /></a>}
      {deployment.status === "failed" && <div className="notice notice-error" role="alert">{deployment.error || "The deployment failed."}</div>}

      <div className="stage-track" aria-label="Deployment status: ${deployment.status}">
        {steps.map((step, index) => <div className={`stage ${index < activeStage ? "stage-done" : ""} ${index === activeStage && deployment.status === "building" ? "stage-current" : ""}`} key={step}>
          <span className="stage-bar" /><strong>{step}</strong><small>{index < activeStage ? "complete" : index === activeStage && deployment.status === "building" ? "in progress" : "waiting"}</small>
        </div>)}
      </div>

      <div className="detail-grid">
        <section className="panel config-panel" aria-labelledby="deployment-config-heading">
          <header className="config-panel-heading"><h2 id="deployment-config-heading">Deployment configuration</h2><span>{deployment.builder || "auto-detected"}</span></header>
          <dl className="config-list">
            <ConfigRow label="Builder" value={deployment.builder} />
            <ConfigRow label="Port" value={deployment.port} />
            <ConfigRow label="Health check path" value={deployment.healthPath} />
            <ConfigRow label="Root directory" value={deployment.rootDir} />
            <ConfigRow label="Install command" value={deployment.installCommand} />
            <ConfigRow label="Build command" value={deployment.buildCommand} />
            <ConfigRow label="Start command" value={deployment.startCommand} />
            <ConfigRow label="Environment variables" value={envKeys.length ? envKeys.join(", ") : "None"} />
          </dl>
          <p className="config-note">Environment variable values are encrypted and never returned after upload. Build and runtime logs are not streamed yet; failed builds show the sanitized error above.</p>
        </section>
        <aside className="detail-sidebar">
          <section className="panel detail-card"><h2>Details</h2><dl>
            <div><dt>Status</dt><dd>{deployment.status}</dd></div>
            <div><dt>Created</dt><dd>{formatDate(deployment.createdAt)}</dd></div>
            <div><dt>Updated</dt><dd>{formatDate(deployment.updatedAt)}</dd></div>
            {deployment.status === "running" && deployment.url && <div><dt>URL</dt><dd><a href={deployment.url} target="_blank" rel="noreferrer">Open site</a></dd></div>}
          </dl></section>
          <section className="panel detail-card next-card"><h2>Deployment</h2><p>{deployment.status === "running" ? "Your deployment is live." : deployment.status === "failed" ? "Review the error above and try another archive or adjust the advanced settings." : "This page refreshes status while the deployment is active."}</p><Link className="text-link" to="/">All deployments</Link></section>
        </aside>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </section>
  );
}
