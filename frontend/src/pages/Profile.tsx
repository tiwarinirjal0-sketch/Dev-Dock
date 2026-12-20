import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import axios from "axios";
import TextField from "../components/common/TextField";
import Button from "../components/common/Button";
import Loader from "../components/common/Loader";
import { useAuth } from "../useAuth";
import { getErrorMessage } from "../services/api";
import { getUser, updateUser } from "../services/authService";

export default function Profile() {
  const { username } = useAuth();
  const [profile, setProfile] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!username) return;
    const controller = new AbortController();
    void getUser(username, controller.signal).then((user) => {
      setProfile(user.profile ?? "");
      setEmail(user.email ?? "");
    }).catch((requestError: unknown) => {
      if (!axios.isCancel(requestError)) setError(getErrorMessage(requestError, "We couldn’t load your profile."));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [username]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setSaved(false);
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError("Enter a valid email address."); return; }
    setPending(true);
    try { const updated = await updateUser(profile, email.trim()); setProfile(updated.profile ?? ""); setEmail(updated.email); setSaved(true); }
    catch (requestError) { setError(getErrorMessage(requestError, "We couldn’t save your changes.")); }
    finally { setPending(false); }
  }

  return <section className="page settings-page"><header className="page-heading"><div><p className="eyebrow">Account</p><h1>Profile</h1><p className="page-description">Manage your account details.</p></div></header>
    {loading ? <div className="panel"><Loader label="Loading profile" /></div> : error && !email ? <div className="panel error-state"><p role="alert">{error}</p></div> : <section className="panel settings-card"><form onSubmit={submit} noValidate>
      <div className="field"><label htmlFor="profile-username">Username</label><input id="profile-username" value={username ?? ""} readOnly /></div>
      <TextField label="Profile" name="profile" value={profile} onChange={(event) => setProfile(event.target.value)} />
      <TextField label="Email" name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
      {error && <p className="field-error" role="alert">{error}</p>}{saved && <p className="notice notice-success" role="status">Profile saved.</p>}
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save changes"}</Button>
    </form></section>}
  </section>;
}