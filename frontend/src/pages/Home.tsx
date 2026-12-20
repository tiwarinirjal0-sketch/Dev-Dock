import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { FileArchive, UploadCloud } from "lucide-react";
import Button from "../components/common/Button";
import ConfirmDialog from "../components/common/ConfirmDialog";
import DeploymentRow from "../components/common/DeploymentRow";
import EmptyState from "../components/common/EmptyState";
import Loader from "../components/common/Loader";
import TextField from "../components/common/TextField";
import { createDeployment, deleteDeployment, getDeployment, listDeployments } from "../services/deploymentService";
import { getErrorMessage } from "../services/api";
import { deploymentId } from "../services/deploymentUtils";
import type { Deployment } from "../types";

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const SITE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const isActive = (deployment: Deployment) => deployment.status === "queued" || deployment.status === "building";

export default function Home() {
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [siteName, setSiteName] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Deployment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  const fileInput = useRef<HTMLInputElement>(null);
  const polling = useRef(false);
  const navigate = useNavigate();

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoadError("");
    try {
      setDeployments(await listDeployments(signal));
    } catch (error) {
      if (!axios.isCancel(error)) setLoadError(getErrorMessage(error, "We couldn’t load your deployments. Try again."));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void listDeployments(controller.signal).then(setDeployments).catch((error: unknown) => {
      if (!axios.isCancel(error)) setLoadError(getErrorMessage(error, "We couldn’t load your deployments. Try again."));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const updateVisibility = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const activeKey = deployments.filter(isActive).map(deploymentId).filter(Boolean).join(",");
  useEffect(() => {
    if (!activeKey || !visible) return;
    const controller = new AbortController();
    const ids = activeKey.split(",");
    const timer = window.setInterval(() => {
      if (polling.current || document.visibilityState !== "visible") return;
      polling.current = true;
      void Promise.all(ids.map((id) => getDeployment(id, controller.signal)))
        .then((updates) => {
          setDeployments((current) => current.map((deployment) => {
            const update = updates.find((item) => deploymentId(item) === deploymentId(deployment));
            return update ? { ...deployment, ...update } : deployment;
          }));
        })
        .catch((error: unknown) => { if (!axios.isCancel(error)) return; })
        .finally(() => { polling.current = false; });
    }, 3000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
      polling.current = false;
    };
  }, [activeKey, visible]);

  const handleFile = async (file?: File) => {
    setUploadError("");
    if (!file) return;
    if (!SITE_NAME_PATTERN.test(siteName)) {
      setUploadError("Enter a site name of 3–40 lowercase letters, numbers, or hyphens before choosing the ZIP.");
      return;
    }
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setUploadError("Choose a .zip archive to deploy.");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setUploadError("This archive is larger than 50 MB. Choose a smaller file.");
      return;
    }
    setUploadProgress(0);
    try {
      const id = await createDeployment(file, siteName, setUploadProgress);
      navigate(`/deployments/${id}`);
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      setUploadError(status === 429
        ? "You’ve reached the limit of 3 active deployments. Wait for one to finish before uploading again."
        : status === 413
          ? "This archive is larger than 50 MB. Choose a smaller file."
          : getErrorMessage(error, "We couldn’t upload that archive. Please try again."));
      setUploadProgress(null);
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDeployment(deploymentId(deleteTarget));
      setDeployments((items) => items.filter((item) => deploymentId(item) !== deploymentId(deleteTarget)));
      setDeleteTarget(null);
    } catch (error) {
      setLoadError(getErrorMessage(error, "We couldn’t delete this deployment. Try again."));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget]);

  return (
    <section className="page deployments-page">
      <header className="page-heading">
        <div><p className="eyebrow">Workspace</p><h1>Deployments</h1><p className="page-description">Upload a ZIP archive to build and deploy your project.</p></div>
        <Button onClick={() => fileInput.current?.click()} disabled={uploadProgress !== null}>
          <UploadCloud size={16} /> New deployment
        </Button>
      </header>

      <input ref={fileInput} className="visually-hidden" type="file" accept=".zip,application/zip" onChange={(event) => void handleFile(event.target.files?.[0])} />
      {uploadProgress !== null && <div className="upload-progress" role="status"><span>Uploading archive</span><strong>{uploadProgress}%</strong><progress value={uploadProgress} max="100" /></div>}
      {uploadError && <p className="notice notice-error" role="alert">{uploadError}</p>}

      <section className="panel upload-panel" aria-label="Upload deployment archive">
        <div className="upload-icon"><FileArchive size={20} /></div>
        <div className="upload-copy">
          <h2>Deploy from a ZIP</h2>
          <p>Choose a project archive up to 50 MB.</p>
          <TextField
            label="Site name"
            name="siteName"
            value={siteName}
            onChange={(event) => setSiteName(event.target.value.toLowerCase())}
            placeholder="nirjal"
            autoComplete="off"
            maxLength={40}
            pattern="[a-z0-9][a-z0-9-]{1,38}[a-z0-9]"
            hint={`Your site will use ${siteName || "your-name"}.${import.meta.env.VITE_BASE_DOMAIN || "your-domain.com"} (wildcard DNS required).`}
          />
        </div>
        <Button variant="secondary" onClick={() => fileInput.current?.click()} disabled={uploadProgress !== null}>Choose file</Button>
      </section>

      <section className="deployment-section" aria-labelledby="deployment-list-heading">
        <div className="section-heading"><div><h2 id="deployment-list-heading">Recent deployments</h2><p>Up to 50 recent deployments</p></div><Button variant="text" onClick={() => void refresh()}>Refresh</Button></div>
        {loading ? <div className="panel"><Loader label="Loading deployments" /></div>
          : loadError ? <div className="panel error-state"><p role="alert">{loadError}</p><Button variant="secondary" onClick={() => { setLoading(true); void refresh(); }}>Try again</Button></div>
            : deployments.length === 0 ? <EmptyState title="No deployments yet" description="Your ZIP deployments will appear here." />
              : <div className="deployment-list">{deployments.map((deployment) => <DeploymentRow key={deploymentId(deployment)} deployment={deployment} onDelete={setDeleteTarget} />)}</div>}
      </section>

      <ConfirmDialog open={Boolean(deleteTarget)} title="Delete this deployment?" description="This permanently removes the deployment and its files." busy={deleting} onCancel={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()} />
    </section>
  );
}
