import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { FileArchive, Plus, Trash2, UploadCloud } from "lucide-react";
import Button from "../components/common/Button";
import ConfirmDialog from "../components/common/ConfirmDialog";
import DeploymentRow from "../components/common/DeploymentRow";
import EmptyState from "../components/common/EmptyState";
import Loader from "../components/common/Loader";
import TextField from "../components/common/TextField";
import { createDeployment, deleteDeployment, getDeployment, listDeployments } from "../services/deploymentService";
import type { DeploymentEnvEntry } from "../services/deploymentService";
import { getErrorMessage } from "../services/api";
import { deploymentId } from "../services/deploymentUtils";
import type { Deployment } from "../types";

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const SITE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isActive = (deployment: Deployment) => deployment.status === "queued" || deployment.status === "building";

interface EnvRow {
  id: string;
  key: string;
  value: string;
  build: boolean;
}

function newEnvRow(): EnvRow {
  return { id: `env-${Date.now()}-${Math.random().toString(36).slice(2)}`, key: "", value: "", build: false };
}

export default function Home() {
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [siteName, setSiteName] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [rootDir, setRootDir] = useState("");
  const [port, setPort] = useState("");
  const [healthPath, setHealthPath] = useState("");
  const [installCommand, setInstallCommand] = useState("");
  const [buildCommand, setBuildCommand] = useState("");
  const [startCommand, setStartCommand] = useState("");
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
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

  const handleFileSelected = (file?: File) => {
    setUploadError("");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setSelectedFile(null);
      setUploadError("Choose a .zip archive to deploy.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setSelectedFile(null);
      setUploadError("This archive is larger than 50 MB. Choose a smaller file.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setSelectedFile(file);
  };

  const validateOptions = () => {
    const trimmedPort = port.trim();
    if (trimmedPort && (!/^\d+$/.test(trimmedPort) || Number(trimmedPort) < 1024 || Number(trimmedPort) > 65535)) {
      throw new Error("Port must be a whole number between 1024 and 65535.");
    }
    const trimmedHealth = healthPath.trim();
    if (trimmedHealth && (!trimmedHealth.startsWith("/") || /\s/.test(trimmedHealth))) {
      throw new Error("Health check path must start with / and contain no spaces.");
    }
    const seen = new Set<string>();
    const env: DeploymentEnvEntry[] = [];
    for (const row of envRows) {
      const key = row.key.trim();
      if (!key && !row.value) continue;
      if (!ENV_KEY_PATTERN.test(key)) throw new Error(`Invalid environment variable name: ${key || "(empty)"}`);
      if (key === "PORT") throw new Error("PORT is managed by DevDock and cannot be set as an environment variable.");
      if (seen.has(key)) throw new Error(`Duplicate environment variable: ${key}`);
      seen.add(key);
      env.push({ key, value: row.value, build: row.build });
    }
    return {
      rootDir: rootDir.trim(),
      port: trimmedPort,
      healthPath: trimmedHealth,
      installCommand: installCommand.trim(),
      buildCommand: buildCommand.trim(),
      startCommand: startCommand.trim(),
      env,
    };
  };

  const handleUpload = async () => {
    setUploadError("");
    if (!SITE_NAME_PATTERN.test(siteName)) {
      setUploadError("Enter a site name of 3–40 lowercase letters, numbers, or hyphens.");
      return;
    }
    if (!selectedFile) {
      setUploadError("Choose a .zip archive to deploy.");
      return;
    }
    let options: ReturnType<typeof validateOptions>;
    try {
      options = validateOptions();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Invalid deployment options.");
      return;
    }

    setUploadProgress(0);
    try {
      const id = await createDeployment(selectedFile, siteName, options, setUploadProgress);
      navigate(`/deployments/${id}`);
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      setUploadError(status === 429
        ? "You’ve reached the limit of 3 active deployments. Wait for one to finish before uploading again."
        : status === 413
          ? "This archive is larger than 50 MB. Choose a smaller file."
          : getErrorMessage(error, "We couldn’t upload that archive. Please try again."));
      setUploadProgress(null);
    }
  };

  const updateEnvRow = (id: string, patch: Partial<EnvRow>) => {
    setEnvRows((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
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

  const uploading = uploadProgress !== null;

  return (
    <section className="page deployments-page">
      <header className="page-heading">
        <div><p className="eyebrow">Workspace</p><h1>Deployments</h1><p className="page-description">Upload a ZIP archive to build and deploy your project.</p></div>
        <Button onClick={() => fileInput.current?.click()} disabled={uploading}>
          <UploadCloud size={16} /> New deployment
        </Button>
      </header>

      <input ref={fileInput} className="visually-hidden" type="file" accept=".zip,application/zip" onChange={(event) => handleFileSelected(event.target.files?.[0])} />
      {uploadProgress !== null && <div className="upload-progress" role="status"><span>Uploading archive</span><strong>{uploadProgress}%</strong><progress value={uploadProgress} max="100" /></div>}
      {uploadError && <p className="notice notice-error" role="alert">{uploadError}</p>}

      <section className="panel upload-panel upload-form" aria-label="Upload deployment archive">
        <div className="upload-form-head">
          <div className="upload-icon"><FileArchive size={20} /></div>
          <div className="upload-copy">
            <h2>Deploy from a ZIP</h2>
            <p>Choose a project archive up to 50 MB. Nixpacks detects most languages; Node, Python, Go and static projects have native generators as fallback.</p>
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
        </div>

        <div className="upload-actions">
          <Button variant="secondary" type="button" onClick={() => fileInput.current?.click()} disabled={uploading}>Choose file</Button>
          <span className="upload-file-name">{selectedFile ? `${selectedFile.name} · ${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB` : "No archive selected"}</span>
          <Button type="button" onClick={() => void handleUpload()} disabled={uploading || !selectedFile}>Upload &amp; deploy</Button>
        </div>

        <details className="advanced-settings">
          <summary>Advanced settings <span>optional</span></summary>
          <p className="field-hint">Leave blank to use automatic detection. Port must be 1024–65535; commands are shell commands run during build/start.</p>
          <div className="advanced-grid">
            <TextField label="Root directory" name="rootDir" value={rootDir} onChange={(event) => setRootDir(event.target.value)} placeholder="apps/web" autoComplete="off" />
            <TextField label="Port" name="port" type="number" min={1024} max={65535} value={port} onChange={(event) => setPort(event.target.value)} placeholder="auto" autoComplete="off" />
            <TextField label="Health check path" name="healthPath" value={healthPath} onChange={(event) => setHealthPath(event.target.value)} placeholder="/" autoComplete="off" />
            <TextField label="Install command" name="installCommand" value={installCommand} onChange={(event) => setInstallCommand(event.target.value)} placeholder="auto" autoComplete="off" />
            <TextField label="Build command" name="buildCommand" value={buildCommand} onChange={(event) => setBuildCommand(event.target.value)} placeholder="auto" autoComplete="off" />
            <TextField label="Start command" name="startCommand" value={startCommand} onChange={(event) => setStartCommand(event.target.value)} placeholder="auto" autoComplete="off" />
          </div>

          <div className="env-editor">
            <div className="env-head">
              <strong>Environment variables</strong>
              <Button variant="secondary" type="button" onClick={() => setEnvRows((rows) => [...rows, newEnvRow()])} disabled={envRows.length >= 50}>
                <Plus size={14} /> Add variable
              </Button>
            </div>
            {envRows.length === 0 && <p className="field-hint">No environment variables added. PORT is managed automatically.</p>}
            {envRows.map((row) => (
              <div className="env-row" key={row.id}>
                <input aria-label="Variable name" placeholder="KEY" value={row.key} onChange={(event) => updateEnvRow(row.id, { key: event.target.value })} autoComplete="off" spellCheck={false} />
                <input aria-label="Variable value" placeholder="value" type="password" value={row.value} onChange={(event) => updateEnvRow(row.id, { value: event.target.value })} autoComplete="new-password" />
                <label className="env-check"><input type="checkbox" checked={row.build} onChange={(event) => updateEnvRow(row.id, { build: event.target.checked })} /> Build</label>
                <button className="icon-button env-remove" type="button" aria-label="Remove environment variable" onClick={() => setEnvRows((rows) => rows.filter((item) => item.id !== row.id))}><Trash2 size={15} /></button>
              </div>
            ))}
            <p className="field-hint">Values are encrypted at rest and never returned by the API. Check “Build” to make a variable available during the image build (for example a public VITE_* URL).</p>
          </div>
        </details>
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
