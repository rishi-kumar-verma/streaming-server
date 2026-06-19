import React, { useState } from "react";
import { gql, useMutation } from "@apollo/client";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../auth";

/**
 * Dedicated sign-in for admins.
 *
 * Functionally this just calls the same `login` mutation that the
 * regular auth microfrontend uses, but it:
 *   - rejects the response if `user.role !== "admin"` (so a
 *     non-admin can't accidentally land in the admin panel just
 *     because they reused the URL),
 *   - styles itself distinctly (red banner, admin lock icon) so
 *     it's obvious which surface you're on,
 *   - redirects to /admin on success (or to the `?next=` target if
 *     supplied by the route guard).
 *
 * Self-signup is intentionally not offered here. Admin accounts can
 * only be created via the seed script:
 *   node services/auth-service/scripts/create-admin.js
 */
const LOGIN = gql`
  mutation AdminLogin($input: LoginInput!) {
    login(input: $input) {
      token
      user {
        id
        email
        username
        role
        avatarUrl
        bio
        subscriptions
        createdAt
      }
    }
  }
`;

export default function AdminLoginPage() {
  const { user, login: persist } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [doLogin, { loading }] = useMutation(LOGIN);
  const [form, setForm] = useState({ email: "", password: "" });
  const [err, setErr] = useState(null);

  // Honour ?next=/admin/videos etc., default to /admin.
  const nextTarget = new URLSearchParams(loc.search).get("next") || "/admin";

  // Already an admin → straight to the panel.
  if (user?.role === "admin") {
    return <Navigate to={nextTarget} replace />;
  }

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    try {
      const { data } = await doLogin({ variables: { input: form } });
      const payload = data?.login;
      if (!payload) throw new Error("Invalid credentials");

      if (payload.user.role !== "admin") {
        // The auth service let them in, but they're not an admin.
        // Refuse to persist a session here — we don't want to log
        // them in as a regular user via the admin entry point.
        throw new Error(
          `This account (${payload.user.username}) is not an admin. ` +
            "Use the regular sign-in to access your account."
        );
      }

      persist(payload.token, payload.user);
      nav(nextTarget, { replace: true });
    } catch (e) {
      setErr(e.message || "Sign-in failed");
    }
  }

  return (
    <div className="admin-login-wrap">
      <form className="admin-login-card" onSubmit={submit}>
        <div className="admin-login-badge" aria-hidden>
          🛡️
        </div>
        <h1>Admin sign-in</h1>
        <p className="admin-login-sub">
          Restricted area. Only accounts with the <code>admin</code> role
          can access the moderation panel.
        </p>

        <div className="form-row">
          <label>Email</label>
          <input
            type="email"
            required
            autoComplete="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </div>
        <div className="form-row">
          <label>Password</label>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </div>

        {err && <div className="form-error">{err}</div>}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={loading}
          style={{ width: "100%" }}
        >
          {loading ? "Signing in…" : "Sign in as admin"}
        </button>

        <div className="admin-login-foot">
          Don't have an admin account? Run:
          <pre>node services/auth-service/scripts/create-admin.js</pre>
          on the server to bootstrap one.
        </div>
      </form>
    </div>
  );
}
