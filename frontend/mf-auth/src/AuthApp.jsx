import React, { useState } from "react";
import { gql, useMutation } from "@apollo/client";
import { useNavigate } from "react-router-dom";

/**
 * AuthApp — exposed by the auth microfrontend.
 *
 * Renders sign-in / sign-up forms and writes the JWT into localStorage.
 * The shell's `AuthProvider` listens for storage events so it picks up
 * the new session without a page reload.
 */
const REGISTER = gql`
  mutation Register($input: RegisterInput!) {
    register(input: $input) { token user { id email username role avatarUrl subscriptions createdAt } }
  }
`;
const LOGIN = gql`
  mutation Login($input: LoginInput!) {
    login(input: $input) { token user { id email username role avatarUrl subscriptions createdAt } }
  }
`;

export default function AuthApp() {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ email: "", username: "", password: "", role: "user" });
  const [err, setErr] = useState(null);
  const nav = useNavigate();

  const [register, regState] = useMutation(REGISTER);
  const [login, loginState] = useMutation(LOGIN);

  function persist({ token, user }) {
    localStorage.setItem("streamly.token", token);
    localStorage.setItem("streamly.user", JSON.stringify(user));
    // Trigger storage event for same-tab listeners (auth provider).
    window.dispatchEvent(new StorageEvent("storage", { key: "streamly.token", newValue: token }));
    window.dispatchEvent(new StorageEvent("storage", { key: "streamly.user", newValue: JSON.stringify(user) }));
    nav("/");
  }

  async function onSubmit(e) {
    e.preventDefault();
    setErr(null);
    try {
      if (mode === "login") {
        const { data } = await login({
          variables: { input: { email: form.email, password: form.password } },
        });
        persist(data.login);
      } else {
        const { data } = await register({ variables: { input: form } });
        persist(data.register);
      }
    } catch (e) {
      setErr(e.message);
    }
  }

  const busy = regState.loading || loginState.loading;

  return (
    <form className="form-card" onSubmit={onSubmit}>
      <h2>{mode === "login" ? "Welcome back" : "Create account"}</h2>

      <div className="form-row">
        <label>Email</label>
        <input
          type="email"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
      </div>

      {mode === "register" && (
        <div className="form-row">
          <label>Username</label>
          <input
            required
            minLength={3}
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />
        </div>
      )}

      <div className="form-row">
        <label>Password</label>
        <input
          type="password"
          required
          minLength={8}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
      </div>

      {mode === "register" && (
        <div className="form-row">
          <label>I want to…</label>
          <select
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          >
            <option value="user">Watch videos</option>
            <option value="creator">Upload videos (creator)</option>
          </select>
        </div>
      )}

      {err && <div className="form-error">{err}</div>}

      <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: "100%" }}>
        {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Sign up"}
      </button>

      <p style={{ marginTop: 16, color: "var(--text-mute)", fontSize: 13 }}>
        {mode === "login" ? "New here?" : "Already have an account?"}{" "}
        <a href="#" onClick={(e) => { e.preventDefault(); setMode(mode === "login" ? "register" : "login"); }}>
          {mode === "login" ? "Create an account" : "Sign in"}
        </a>
      </p>
    </form>
  );
}
