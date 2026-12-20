import { useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import AuthLayout from "../layouts/AuthLayout";
import Button from "../components/common/Button";
import TextField from "../components/common/TextField";
import { register } from "../services/authService";
import { getErrorMessage } from "../services/api";

export default function Register() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!username.trim() || !email.trim() || !password) { setError("Complete all fields to create your account."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError("Enter a valid email address."); return; }
    if (password.length < 12) { setError("Use 12 or more characters for your password."); return; }
    setPending(true);
    try { await register(username.trim(), password, email.trim()); navigate("/login", { replace: true, state: { registered: true } }); }
    catch (requestError) { setError(getErrorMessage(requestError, "We couldn’t create your account. Try again.")); }
    finally { setPending(false); }
  }

  return <AuthLayout><section className="auth-card"><h1>Create account</h1><p className="auth-intro">Upload a zip and get a live address in minutes.</p>
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    <form onSubmit={submit} noValidate>
      <TextField label="Username" name="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required />
      <TextField label="Email" name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
      <TextField label="Password" name="password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} hint="Use 12 or more characters." required />
      <Button type="submit" disabled={pending}>{pending ? "Creating account…" : "Create account"}</Button>
    </form>
    <p className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></p>
  </section></AuthLayout>;
}