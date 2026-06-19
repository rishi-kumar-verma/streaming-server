import React, { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { gql, useMutation } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * Edit-profile form. Calls the gateway's `updateProfile` mutation,
 * which returns a fresh AuthPayload (the JWT embeds the username
 * claim, so it has to be re-issued whenever username changes). We
 * pump the new token + user back into AuthContext via updateUser().
 *
 * Password change is optional; when the user types into the New
 * Password field we require Current Password too. The backend enforces
 * the same rule via zod.
 */
const UPDATE_PROFILE = gql`
  mutation UpdateProfile($input: UpdateProfileInput!) {
    updateProfile(input: $input) {
      token
      user {
        id email username role avatarUrl bio subscriptions adsEnabled createdAt
      }
    }
  }
`;

export default function EditProfilePage() {
  const { user, updateUser } = useAuth();
  const nav = useNavigate();

  if (!user) return <Navigate to="/auth" replace />;

  const [form, setForm] = useState({
    username: user.username || "",
    bio: user.bio || "",
    avatarUrl: user.avatarUrl || "",
    adsEnabled: !!user.adsEnabled,
    currentPassword: "",
    password: "",
    confirmPassword: "",
  });
  const [clientError, setClientError] = useState(null);
  const [okMsg, setOkMsg] = useState(null);

  const [run, { loading, error }] = useMutation(UPDATE_PROFILE, {
    onCompleted: (data) => {
      const { token, user: nextUser } = data.updateProfile;
      updateUser(token, nextUser);
      setOkMsg("Profile updated ✓");
      setForm((f) => ({ ...f, currentPassword: "", password: "", confirmPassword: "" }));
      // Stay on the page so the success state is visible. Bounce to
      // /me after a short beat so the user lands somewhere useful.
      setTimeout(() => nav("/me"), 900);
    },
    onError: () => {
      // Apollo surfaces the error via the `error` hook return; we just
      // scroll the form into view so the message is obvious.
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
  });

  function set(name) {
    return (e) => setForm((f) => ({ ...f, [name]: e.target.value }));
  }

  async function onSubmit(e) {
    e.preventDefault();
    setClientError(null);
    setOkMsg(null);

    // Build a minimal patch — only include keys the user actually
    // changed so we don't accidentally clear the bio when they only
    // wanted to edit the avatar.
    const input = {};
    if (form.username !== user.username) input.username = form.username.trim();
    if (form.bio !== (user.bio || "")) input.bio = form.bio;
    if (form.avatarUrl !== (user.avatarUrl || "")) input.avatarUrl = form.avatarUrl.trim();
    if (form.adsEnabled !== !!user.adsEnabled) input.adsEnabled = form.adsEnabled;

    const wantsPasswordChange = !!form.password || !!form.confirmPassword;
    if (wantsPasswordChange) {
      if (!form.currentPassword) {
        setClientError("Enter your current password to set a new one.");
        return;
      }
      if (form.password !== form.confirmPassword) {
        setClientError("New password and confirmation don't match.");
        return;
      }
      if (form.password.length < 8) {
        setClientError("New password must be at least 8 characters.");
        return;
      }
      input.currentPassword = form.currentPassword;
      input.password = form.password;
    }

    if (Object.keys(input).length === 0) {
      setClientError("Nothing to update.");
      return;
    }

    run({ variables: { input } });
  }

  return (
    <form className="form-card form-card-wide" onSubmit={onSubmit}>
      <div className="form-header">
        <h2 style={{ margin: 0 }}>Edit profile</h2>
        <Link to="/me" className="btn">Cancel</Link>
      </div>

      <div className="form-row">
        <label>Username</label>
        <input
          value={form.username}
          onChange={set("username")}
          minLength={3}
          maxLength={32}
          pattern="[a-zA-Z0-9_]+"
          required
        />
        <small style={{ color: "var(--text-mute)", fontSize: 12 }}>
          Letters, numbers and underscore. Changing this will sign you a new token.
        </small>
      </div>

      <div className="form-row">
        <label>Bio</label>
        <textarea
          value={form.bio}
          onChange={set("bio")}
          rows={4}
          maxLength={500}
          placeholder="Tell viewers what your channel is about…"
        />
        <small style={{ color: "var(--text-mute)", fontSize: 12 }}>
          {form.bio.length}/500
        </small>
      </div>

      <div className="form-row">
        <label>Avatar URL</label>
        <input
          type="url"
          value={form.avatarUrl}
          onChange={set("avatarUrl")}
          placeholder="https://…"
        />
      </div>

      {/* Monetisation: ads toggle — only for creators */}
      {(user.role === "creator" || user.role === "admin") && (
        <label className={`shorts-toggle ${form.adsEnabled ? "is-on" : ""}`}>
          <input
            type="checkbox"
            checked={form.adsEnabled}
            onChange={(e) => setForm((f) => ({ ...f, adsEnabled: e.target.checked }))}
          />
          <div className="shorts-toggle-body">
            <span style={{ fontWeight: 600 }}>Enable ads on my videos</span>
            <span className="hint">
              When enabled, free-tier viewers will see pre-roll and mid-roll ads on your videos.
              You'll earn a share of ad revenue.
            </span>
          </div>
        </label>
      )}

      <fieldset className="form-fieldset">
        <legend>Change password (optional)</legend>

        <div className="form-row">
          <label>Current password</label>
          <input
            type="password"
            value={form.currentPassword}
            onChange={set("currentPassword")}
            autoComplete="current-password"
          />
        </div>

        <div className="form-row">
          <label>New password</label>
          <input
            type="password"
            value={form.password}
            onChange={set("password")}
            autoComplete="new-password"
            minLength={8}
          />
        </div>

        <div className="form-row">
          <label>Confirm new password</label>
          <input
            type="password"
            value={form.confirmPassword}
            onChange={set("confirmPassword")}
            autoComplete="new-password"
            minLength={8}
          />
        </div>
      </fieldset>

      {clientError && <div className="form-error">{clientError}</div>}
      {error && <div className="form-error">{error.message}</div>}
      {okMsg && <div className="form-ok">{okMsg}</div>}

      <button className="btn btn-primary" type="submit" disabled={loading} style={{ width: "100%", marginTop: 8 }}>
        {loading ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}
