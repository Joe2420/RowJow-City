import { useState, type FormEvent } from "react";
import { ApiError } from "../api";
import { useTown } from "../store";

export function Login() {
  const login = useTown((s) => s.login);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? "Wrong username or password." : err instanceof ApiError && err.status === 429 ? "Too many attempts. Wait 15 minutes." : "Could not reach the Town API. Is it running?");
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <form onSubmit={submit} aria-label="Owner login">
        <h1>Rowjow City</h1>
        <p>Owner login</p>
        <label>Username<input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error ? <p role="alert" className="error">{error}</p> : null}
        <button type="submit" disabled={busy}>{busy ? "Checking…" : "Enter the town"}</button>
      </form>
    </main>
  );
}
