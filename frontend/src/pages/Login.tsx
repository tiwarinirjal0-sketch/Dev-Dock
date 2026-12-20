import { useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "../layouts/AuthLayout";
import Button from "../components/common/Button";
import TextField from "../components/common/TextField";
import { useAuth } from "../useAuth";
import { getErrorMessage } from "../services/api";

export default function Login() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const registered = Boolean((location.state as { registered?: boolean } | null)?.registered);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!username.trim() || !password) { setError("Enter your username and password."); return; }
    setPending(true);
    try { await signIn(username.trim(), password); navigate("/", { replace: true }); }
    catch (requestError) { setError(getErrorMessage(requestError, "That username and password do not match. Try again.")); }
    finally { setPending(false); }
  }

  return <AuthLayout><section className="auth-card"><h1>Sign in</h1><p className="auth-intro">Pick up where your last deploy left off.</p>
    {registered && <p className="notice notice-success">Account created. Sign in to continue.</p>}
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    <form onSubmit={submit} noValidate>
      <TextField label="Username" name="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required />
      <TextField label="Password" name="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
      <Button type="submit" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
    </form>
    <p className="auth-switch">New here? <Link to="/register">Create an account</Link></p>
  </section></AuthLayout>;
}