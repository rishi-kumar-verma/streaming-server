import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { gql, useApolloClient, useMutation, useQuery } from "@apollo/client";

import { useAuth } from "../auth";

/**
 * Admin moderation panel.
 *
 *   /admin                    → Overview (stats cards)
 *   /admin?tab=videos         → Paginated video review queue with filters
 *   /admin?tab=comments       → Flagged-comments queue
 *   /admin?tab=subscriptions  → Plans + Feature Flags CRUD
 *   /admin?tab=ads            → Ads CRUD + Analytics
 *   /admin?tab=users          → User management + roles + block/unblock
 */

// =====================================================================
// GraphQL — Video / Overview
// =====================================================================
const ADMIN_STATS = gql`
  query AdminStats {
    adminStats {
      status { uploaded processing ready failed }
      visibility { public unlisted private }
      moderation { ok flagged removed }
      totals { videos views likes shorts featured }
    }
  }
`;
const ADMIN_VIDEOS = gql`
  query AdminVideos($filter: AdminVideoFilter) {
    adminVideos(filter: $filter) {
      items {
        id title creatorId creatorUsername status visibility thumbnailUrl
        durationSeconds views likes dislikes isShort featured
        moderation { state reason reportCount by at }
        createdAt
      }
      nextCursor
    }
  }
`;
const TAKEDOWN = gql`mutation Takedown($id: ID!, $reason: String!) { adminTakedownVideo(id: $id, reason: $reason) { id moderation { state reason } visibility } }`;
const RESTORE = gql`mutation Restore($id: ID!, $republish: Boolean) { adminRestoreVideo(id: $id, republish: $republish) { id moderation { state reason } visibility } }`;
const FEATURE = gql`mutation Feature($id: ID!, $featured: Boolean!) { adminFeatureVideo(id: $id, featured: $featured) { id featured } }`;
const FLAG = gql`mutation Flag($id: ID!, $reason: String!) { adminFlagVideo(id: $id, reason: $reason) { id moderation { state reason reportCount } } }`;

// =====================================================================
// GraphQL — Subscription / Plans / Flags
// =====================================================================
const ADMIN_PLANS = gql`
  query AdminPlans { adminPlans { id name slug description badge priceInCents currency interval trialDays active sortOrder highlighted features { noAds exclusiveContent earlyAccess offlineDownload higherQuality familySharing maxFamilyMembers prioritySupport } } }
`;
const ADMIN_CREATE_PLAN = gql`mutation CreatePlan($input: CreatePlanInput!) { adminCreatePlan(input: $input) { id name slug } }`;
const ADMIN_UPDATE_PLAN = gql`mutation UpdatePlan($id: ID!, $input: UpdatePlanInput!) { adminUpdatePlan(id: $id, input: $input) { id name active } }`;
const ADMIN_DELETE_PLAN = gql`mutation DeletePlan($id: ID!) { adminDeletePlan(id: $id) }`;

const ADMIN_FLAGS = gql`query AdminFlags { adminFeatureFlags { id key name description enabled category createdAt } }`;
const ADMIN_CREATE_FLAG = gql`mutation CreateFlag($input: CreateFeatureFlagInput!) { adminCreateFeatureFlag(input: $input) { id key } }`;
const ADMIN_UPDATE_FLAG = gql`mutation UpdateFlag($id: ID!, $input: UpdateFeatureFlagInput!) { adminUpdateFeatureFlag(id: $id, input: $input) { id enabled } }`;
const ADMIN_DELETE_FLAG = gql`mutation DeleteFlag($id: ID!) { adminDeleteFeatureFlag(id: $id) }`;

const ADMIN_REVENUE = gql`query Revenue { adminRevenueStats { revenue { total count } refunds { total count } recentTransactions { id userId amount currency status type createdAt } } }`;

// =====================================================================
// GraphQL — Ads
// =====================================================================
const ADMIN_ADS = gql`
  query AdminAds { adminAds { id title advertiser type mediaUrl clickUrl ctaText skippable skipAfterSeconds durationSeconds position active priority weight targeting { geos devices categories excludePremium } metrics { impressions clicks completions skips revenue } createdAt } }
`;
const ADMIN_AD_ANALYTICS = gql`
  query AdAnalytics($days: Int) { adminAdAnalytics(days: $days) { totals { totalImpressions totalClicks totalCompletions totalSkips totalRevenue } daily { date impressions clicks completions } topAds { id title metrics { impressions clicks completions } } } }
`;
const ADMIN_CREATE_AD = gql`mutation CreateAd($input: CreateAdInput!) { adminCreateAd(input: $input) { id title } }`;
const ADMIN_UPDATE_AD = gql`mutation UpdateAd($id: ID!, $input: UpdateAdInput!) { adminUpdateAd(id: $id, input: $input) { id active } }`;
const ADMIN_DELETE_AD = gql`mutation DeleteAd($id: ID!) { adminDeleteAd(id: $id) }`;

// =====================================================================
// GraphQL — Users
// =====================================================================
const ADMIN_USERS = gql`
  query AdminUsers($q: String, $role: String, $blocked: Boolean, $page: Int, $limit: Int) {
    adminUsers(q: $q, role: $role, blocked: $blocked, page: $page, limit: $limit) {
      items { id email username role avatarUrl blocked blockedAt blockedReason hasChannel channelName subscriptions createdAt }
      total page totalPages
    }
  }
`;
const ADMIN_USER_STATS = gql`query UserStats { adminUserStats { total users creators admins blocked } }`;
const ADMIN_UPDATE_ROLE = gql`mutation UpdateRole($id: ID!, $role: String!) { adminUpdateUserRole(id: $id, role: $role) { id role } }`;
const ADMIN_BLOCK = gql`mutation Block($id: ID!, $reason: String) { adminBlockUser(id: $id, reason: $reason) { id blocked blockedAt blockedReason } }`;
const ADMIN_UNBLOCK = gql`mutation Unblock($id: ID!) { adminUnblockUser(id: $id) { id blocked } }`;

// =====================================================================
// Tab definitions
// =====================================================================
const TABS = [
  { id: "overview", label: "Overview", icon: "📊" },
  { id: "videos", label: "Videos", icon: "🎬" },
  { id: "comments", label: "Comments", icon: "💬" },
  { id: "subscriptions", label: "Subscriptions", icon: "⭐" },
  { id: "ads", label: "Ads", icon: "📢" },
  { id: "users", label: "Users", icon: "👥" },
];

export default function AdminPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState(() => {
    if (typeof window === "undefined") return "overview";
    return new URLSearchParams(window.location.search).get("tab") || "overview";
  });

  // Keep the URL in sync so admins can deep-link / share a tab.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (tab === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tab);
    window.history.replaceState(null, "", url.toString());
  }, [tab]);

  // Soft guard — App.jsx already routes non-admins to /admin/login, but
  // if the auth context is still hydrating we render a neutral state
  // rather than firing the admin queries (which would 403).
  if (!user) return <div className="empty">Loading session…</div>;
  if (user.role !== "admin") {
    return (
      <div className="empty">
        Admin access required. <Link to="/admin/login">Sign in as admin →</Link>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div>
          <h1 className="admin-title">
            <span className="admin-title-badge">🛡️</span> Admin
          </h1>
          <p className="admin-sub">
            Signed in as <strong>@{user.username}</strong> · platform-wide controls
          </p>
        </div>
        <nav className="admin-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={`admin-tab ${tab === t.id ? "is-active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              <span aria-hidden>{t.icon}</span> {t.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="admin-body">
        {tab === "overview" && <OverviewTab />}
        {tab === "videos" && <VideosTab />}
        {tab === "comments" && <CommentsTab />}
        {tab === "subscriptions" && <SubscriptionsTab />}
        {tab === "ads" && <AdsTab />}
        {tab === "users" && <UsersTab />}
      </div>
    </div>
  );
}

// =====================================================================
// Overview tab
// =====================================================================
function OverviewTab() {
  const { data, loading, error, refetch } = useQuery(ADMIN_STATS, {
    fetchPolicy: "cache-and-network",
  });

  if (loading && !data) return <div className="empty">Loading stats…</div>;
  if (error) return <div className="form-error">Failed to load stats: {error.message}</div>;

  const s = data.adminStats;
  return (
    <div>
      <div className="stat-grid">
        <StatCard label="Total videos" value={s.totals.videos} hint="all-time uploads" />
        <StatCard label="Total views" value={s.totals.views} hint="across all videos" />
        <StatCard label="Total likes" value={s.totals.likes} hint="net positive reactions" />
        <StatCard label="Shorts" value={s.totals.shorts} hint="vertical clips" />
        <StatCard label="Featured" value={s.totals.featured} hint="admin-boosted" />
      </div>

      <div className="stat-grid stat-grid-3">
        <BreakdownCard
          title="Status"
          rows={[
            ["Ready", s.status.ready, "ok"],
            ["Processing", s.status.processing, "warn"],
            ["Uploaded (waiting)", s.status.uploaded, "warn"],
            ["Failed", s.status.failed, "bad"],
          ]}
        />
        <BreakdownCard
          title="Visibility"
          rows={[
            ["Public", s.visibility.public, "ok"],
            ["Unlisted", s.visibility.unlisted, "warn"],
            ["Private", s.visibility.private, "neutral"],
          ]}
        />
        <BreakdownCard
          title="Moderation"
          rows={[
            ["OK", s.moderation.ok, "ok"],
            ["Flagged", s.moderation.flagged, "warn"],
            ["Removed", s.moderation.removed, "bad"],
          ]}
        />
      </div>

      <div style={{ marginTop: 16, display: "flex", gap: 8 }}>
        <button className="btn btn-ghost" onClick={() => refetch()}>↻ Refresh</button>
      </div>
    </div>
  );
}

function StatCard({ label, value, hint }) {
  return (
    <div className="stat-card">
      <div className="stat-card-value">{value.toLocaleString()}</div>
      <div className="stat-card-label">{label}</div>
      {hint && <div className="stat-card-hint">{hint}</div>}
    </div>
  );
}

function BreakdownCard({ title, rows }) {
  const total = rows.reduce((s, r) => s + (r[1] || 0), 0) || 1;
  return (
    <div className="stat-card">
      <div className="stat-card-label" style={{ marginBottom: 12 }}>{title}</div>
      <ul className="stat-breakdown">
        {rows.map(([label, value, tone]) => (
          <li key={label}>
            <div className="stat-breakdown-head">
              <span>{label}</span>
              <strong>{(value || 0).toLocaleString()}</strong>
            </div>
            <div className="stat-bar">
              <div
                className={`stat-bar-fill is-${tone}`}
                style={{ width: `${Math.round(((value || 0) / total) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// =====================================================================
// Videos tab — paginated review queue
// =====================================================================
function VideosTab() {
  const [filter, setFilter] = useState({
    state: "",      // "" | ok | flagged | removed
    status: "",     // "" | uploaded | processing | ready | failed
    visibility: "", // "" | public | unlisted | private
    q: "",
    limit: 20,
  });

  // Translate UI filter into the GraphQL `AdminVideoFilter` shape (drop empty).
  const apiFilter = useMemo(() => {
    const out = { limit: filter.limit };
    for (const k of ["state", "status", "visibility", "q"]) {
      if (filter[k]) out[k] = filter[k];
    }
    return out;
  }, [filter]);

  const { data, loading, error, refetch, fetchMore } = useQuery(ADMIN_VIDEOS, {
    variables: { filter: apiFilter },
    fetchPolicy: "cache-and-network",
    notifyOnNetworkStatusChange: true,
  });

  const items = data?.adminVideos?.items || [];
  const nextCursor = data?.adminVideos?.nextCursor || null;

  // Inline modal for "takedown reason" — keep state at this level so
  // closing the modal returns focus to the row that triggered it.
  const [modal, setModal] = useState(null); // { kind: "takedown"|"flag"|"restore", video }
  const client = useApolloClient();

  function closeModal() { setModal(null); }

  function evictVideoFromCache(id) {
    // After a successful mutation, evict so the list refetches the row.
    client.cache.evict({ id: client.cache.identify({ __typename: "Video", id }) });
    client.cache.gc();
  }

  return (
    <div>
      <div className="admin-filter-bar">
        <input
          type="search"
          placeholder="Search title or @creator"
          value={filter.q}
          onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))}
        />
        <Select
          label="Moderation"
          value={filter.state}
          onChange={(v) => setFilter((f) => ({ ...f, state: v }))}
          options={[
            ["", "Any"],
            ["ok", "OK"],
            ["flagged", "Flagged"],
            ["removed", "Removed"],
          ]}
        />
        <Select
          label="Status"
          value={filter.status}
          onChange={(v) => setFilter((f) => ({ ...f, status: v }))}
          options={[
            ["", "Any"],
            ["uploaded", "Uploaded"],
            ["processing", "Processing"],
            ["ready", "Ready"],
            ["failed", "Failed"],
          ]}
        />
        <Select
          label="Visibility"
          value={filter.visibility}
          onChange={(v) => setFilter((f) => ({ ...f, visibility: v }))}
          options={[
            ["", "Any"],
            ["public", "Public"],
            ["unlisted", "Unlisted"],
            ["private", "Private"],
          ]}
        />
        <button className="btn btn-ghost" onClick={() => refetch()}>↻ Refresh</button>
      </div>

      {error && <div className="form-error">Failed: {error.message}</div>}

      <div className="admin-video-table">
        <div className="admin-video-thead">
          <div>Video</div>
          <div>Creator</div>
          <div>Status</div>
          <div>Engagement</div>
          <div>Moderation</div>
          <div>Actions</div>
        </div>

        {loading && items.length === 0 && (
          <div className="empty" style={{ padding: 32 }}>Loading…</div>
        )}
        {!loading && items.length === 0 && (
          <div className="empty" style={{ padding: 32 }}>
            No videos match those filters.
          </div>
        )}

        {items.map((v) => (
          <VideoRow
            key={v.id}
            v={v}
            onAction={(kind) => setModal({ kind, video: v })}
          />
        ))}
      </div>

      {nextCursor && (
        <div style={{ textAlign: "center", marginTop: 16 }}>
          <button
            className="btn btn-ghost"
            disabled={loading}
            onClick={() =>
              fetchMore({
                variables: { filter: { ...apiFilter, cursor: nextCursor } },
                updateQuery: (prev, { fetchMoreResult }) => {
                  if (!fetchMoreResult) return prev;
                  const seen = new Set(prev.adminVideos.items.map((v) => v.id));
                  return {
                    adminVideos: {
                      __typename: prev.adminVideos.__typename,
                      items: [
                        ...prev.adminVideos.items,
                        ...fetchMoreResult.adminVideos.items.filter(
                          (v) => !seen.has(v.id)
                        ),
                      ],
                      nextCursor: fetchMoreResult.adminVideos.nextCursor,
                    },
                  };
                },
              })
            }
          >
            {loading ? "Loading…" : "Load more"}
          </button>
        </div>
      )}

      {modal && (
        <ModerationModal
          modal={modal}
          onClose={closeModal}
          onDone={(id) => { evictVideoFromCache(id); refetch(); closeModal(); }}
        />
      )}
    </div>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="admin-filter-select">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

function VideoRow({ v, onAction }) {
  const nav = useNavigate();
  const removed = v.moderation.state === "removed";
  const flagged = v.moderation.state === "flagged";

  return (
    <div className={`admin-video-row ${removed ? "is-removed" : flagged ? "is-flagged" : ""}`}>
      <div
        className="admin-video-cell admin-video-clickable"
        onClick={() => nav(`/watch/${v.id}`)}
        title="Open in player"
      >
        <div className="admin-thumb">
          {v.thumbnailUrl ? (
            <img src={v.thumbnailUrl} alt="" loading="lazy" />
          ) : (
            <div className="admin-thumb-fallback">{v.status === "ready" ? "🎞️" : "⏳"}</div>
          )}
          {v.isShort && <span className="admin-badge admin-badge-short">SHORT</span>}
          {v.featured && <span className="admin-badge admin-badge-featured">★ FEATURED</span>}
        </div>
        <div className="admin-video-title">
          <div className="admin-video-name">{v.title}</div>
          <div className="admin-video-id">{v.id}</div>
        </div>
      </div>

      <div className="admin-video-cell">
        <Link to={`/channel/${v.creatorId}`} className="admin-video-creator">
          @{v.creatorUsername}
        </Link>
        <div className="admin-video-when">{timeAgo(v.createdAt)}</div>
      </div>

      <div className="admin-video-cell">
        <span className={`pill pill-${pillForStatus(v.status)}`}>{v.status}</span>
        <span className={`pill pill-${pillForVisibility(v.visibility)}`}>{v.visibility}</span>
      </div>

      <div className="admin-video-cell">
        <div>👁 {v.views.toLocaleString()}</div>
        <div>👍 {v.likes.toLocaleString()} · 👎 {v.dislikes.toLocaleString()}</div>
      </div>

      <div className="admin-video-cell">
        <span className={`pill pill-${pillForModeration(v.moderation.state)}`}>
          {v.moderation.state}
        </span>
        {v.moderation.reportCount > 0 && (
          <div className="admin-video-when">
            {v.moderation.reportCount} report{v.moderation.reportCount === 1 ? "" : "s"}
          </div>
        )}
        {v.moderation.reason && (
          <div className="admin-video-when" title={v.moderation.reason}>
            “{v.moderation.reason.slice(0, 40)}{v.moderation.reason.length > 40 ? "…" : ""}”
          </div>
        )}
      </div>

      <div className="admin-video-cell admin-video-actions">
        {!removed && (
          <button
            className="btn btn-danger"
            onClick={() => onAction("takedown")}
            title="Remove the video from public surfaces"
          >
            Take down
          </button>
        )}
        {removed && (
          <button
            className="btn btn-primary"
            onClick={() => onAction("restore")}
            title="Restore — clears the moderation state"
          >
            Restore
          </button>
        )}
        {!removed && (
          <button
            className="btn btn-ghost"
            onClick={() => onAction("flag")}
            title="Mark as flagged without taking down"
          >
            {flagged ? "Re-flag" : "Flag"}
          </button>
        )}
        <FeatureToggle video={v} />
      </div>
    </div>
  );
}

function FeatureToggle({ video }) {
  const [feature, { loading }] = useMutation(FEATURE);
  return (
    <button
      className={`btn ${video.featured ? "btn-primary" : "btn-ghost"}`}
      disabled={loading}
      onClick={() =>
        feature({
          variables: { id: video.id, featured: !video.featured },
          optimisticResponse: {
            adminFeatureVideo: {
              __typename: "Video",
              id: video.id,
              featured: !video.featured,
            },
          },
        })
      }
      title={video.featured ? "Remove featured boost" : "Feature this video"}
    >
      {video.featured ? "★ Featured" : "☆ Feature"}
    </button>
  );
}

function ModerationModal({ modal, onClose, onDone }) {
  const { kind, video } = modal;
  const [reason, setReason] = useState(video.moderation.reason || "");
  const [republish, setRepublish] = useState(false);
  const [takedown, takedownState] = useMutation(TAKEDOWN);
  const [restore, restoreState] = useMutation(RESTORE);
  const [flag, flagState] = useMutation(FLAG);
  const busy = takedownState.loading || restoreState.loading || flagState.loading;
  const [err, setErr] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    try {
      if (kind === "takedown") {
        if (!reason.trim()) throw new Error("Please provide a reason for the takedown.");
        await takedown({ variables: { id: video.id, reason } });
      } else if (kind === "restore") {
        await restore({ variables: { id: video.id, republish } });
      } else if (kind === "flag") {
        if (!reason.trim()) throw new Error("Please provide a reason for the flag.");
        await flag({ variables: { id: video.id, reason } });
      }
      onDone(video.id);
    } catch (e) {
      setErr(e.message);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <h3 style={{ margin: 0 }}>
          {kind === "takedown" && "Take down video"}
          {kind === "restore" && "Restore video"}
          {kind === "flag" && "Flag video for review"}
        </h3>
        <div className="admin-video-when" style={{ marginTop: 4, marginBottom: 16 }}>
          {video.title} · @{video.creatorUsername}
        </div>

        {kind !== "restore" && (
          <div className="form-row">
            <label>
              Reason{" "}
              {kind === "takedown" && (
                <span style={{ color: "var(--accent)" }}>*</span>
              )}
            </label>
            <textarea
              rows={4}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                kind === "takedown"
                  ? "Why is this being taken down? (Shown in moderation logs.)"
                  : "What's wrong with this video?"
              }
            />
          </div>
        )}

        {kind === "restore" && (
          <>
            <p style={{ color: "var(--text-mute)", fontSize: 14, margin: "0 0 12px" }}>
              Restoring clears the moderation flag. The video stays set to
              <code style={{ margin: "0 4px" }}>private</code> until you republish.
            </p>
            <label style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              <input
                type="checkbox"
                checked={republish}
                onChange={(e) => setRepublish(e.target.checked)}
              />
              Also set visibility back to public
            </label>
          </>
        )}

        {err && <div className="form-error">{err}</div>}

        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className={`btn ${kind === "takedown" ? "btn-danger" : "btn-primary"}`}
            disabled={busy}
          >
            {busy
              ? "Working…"
              : kind === "takedown"
              ? "Take down"
              : kind === "restore"
              ? "Restore"
              : "Flag"}
          </button>
        </div>
      </form>
    </div>
  );
}

// =====================================================================
// Comments tab — preserve the original flagged-comments queue
// =====================================================================
function CommentsTab() {
  const { token } = useAuth();
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (!token) return;
    setBusy(true);
    fetch("http://localhost:4003/admin/flagged", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => setItems(d.items || []))
      .catch((e) => setErr(e.message))
      .finally(() => setBusy(false));
  }, [token]);

  async function unflag(id) {
    await fetch(`http://localhost:4003/admin/unflag/${id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    setItems((prev) => prev.filter((c) => c.id !== id));
  }

  if (busy) return <div className="empty">Loading flagged comments…</div>;
  if (err) return <div className="form-error">Failed: {err}</div>;
  if (items.length === 0) return <div className="empty">Nothing flagged. 🎉</div>;

  return (
    <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
      {items.map((c) => (
        <li
          key={c.id}
          style={{
            background: "var(--bg-elev)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            padding: 16,
            marginBottom: 12,
          }}
        >
          <div style={{ fontSize: 13, color: "var(--text-mute)", marginBottom: 6 }}>
            @{c.username} on video{" "}
            <Link to={`/watch/${c.videoId}`}>{c.videoId}</Link> ·{" "}
            {new Date(c.createdAt).toLocaleString()}
          </div>
          <div style={{ marginBottom: 12 }}>{c.content}</div>
          <button className="btn btn-ghost" onClick={() => unflag(c.id)}>
            Approve (unflag)
          </button>
        </li>
      ))}
    </ul>
  );
}

// =====================================================================
// Subscriptions tab — Plans CRUD + Feature Flags + Revenue
// =====================================================================
function SubscriptionsTab() {
  const [subTab, setSubTab] = useState("plans"); // plans | flags | revenue
  return (
    <div>
      <div className="admin-sub-tabs">
        {[["plans", "📋 Plans"], ["flags", "🏁 Feature Flags"], ["revenue", "💰 Revenue"]].map(([id, label]) => (
          <button key={id} className={`btn ${subTab === id ? "btn-primary" : "btn-ghost"}`} onClick={() => setSubTab(id)}>{label}</button>
        ))}
      </div>
      {subTab === "plans" && <PlansManager />}
      {subTab === "flags" && <FlagsManager />}
      {subTab === "revenue" && <RevenueView />}
    </div>
  );
}

function PlansManager() {
  const { data, loading, refetch } = useQuery(ADMIN_PLANS, { fetchPolicy: "cache-and-network" });
  const [createPlan] = useMutation(ADMIN_CREATE_PLAN);
  const [updatePlan] = useMutation(ADMIN_UPDATE_PLAN);
  const [deletePlan] = useMutation(ADMIN_DELETE_PLAN);
  const [editing, setEditing] = useState(null); // null | "new" | plan object
  const [form, setForm] = useState({});
  const [err, setErr] = useState(null);

  const plans = data?.adminPlans || [];

  function openNew() {
    setEditing("new");
    setForm({ name: "", slug: "", description: "", badge: "⭐", priceInCents: 999, currency: "USD", interval: "monthly", trialDays: 0, active: true, highlighted: false, sortOrder: 0 });
    setErr(null);
  }
  function openEdit(plan) {
    setEditing(plan);
    setForm({ name: plan.name, description: plan.description, badge: plan.badge, priceInCents: plan.priceInCents, interval: plan.interval, trialDays: plan.trialDays, active: plan.active, highlighted: plan.highlighted, sortOrder: plan.sortOrder });
    setErr(null);
  }

  async function save(e) {
    e.preventDefault();
    setErr(null);
    try {
      if (editing === "new") {
        await createPlan({ variables: { input: { ...form, priceInCents: Number(form.priceInCents), trialDays: Number(form.trialDays), sortOrder: Number(form.sortOrder) } } });
      } else {
        await updatePlan({ variables: { id: editing.id, input: { ...form, priceInCents: Number(form.priceInCents), trialDays: Number(form.trialDays), sortOrder: Number(form.sortOrder) } } });
      }
      setEditing(null);
      refetch();
    } catch (e) { setErr(e.message); }
  }

  async function handleDelete(id) {
    if (!confirm("Delete this plan?")) return;
    await deletePlan({ variables: { id } });
    refetch();
  }

  async function toggleActive(plan) {
    await updatePlan({ variables: { id: plan.id, input: { active: !plan.active } } });
    refetch();
  }

  if (loading && !data) return <div className="empty">Loading plans…</div>;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h3 style={{ margin: 0 }}>Subscription Plans ({plans.length})</h3>
        <button className="btn btn-primary" onClick={openNew}>+ New Plan</button>
      </div>

      {editing && (
        <form className="admin-edit-form" onSubmit={save}>
          <h4>{editing === "new" ? "Create Plan" : `Edit: ${editing.name}`}</h4>
          <div className="admin-form-grid">
            {editing === "new" && <FormField label="Slug" value={form.slug} onChange={(v) => setForm((f) => ({ ...f, slug: v }))} placeholder="premium-monthly" />}
            <FormField label="Name" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} />
            <FormField label="Badge" value={form.badge} onChange={(v) => setForm((f) => ({ ...f, badge: v }))} />
            <FormField label="Price (cents)" value={form.priceInCents} onChange={(v) => setForm((f) => ({ ...f, priceInCents: v }))} type="number" />
            <FormField label="Interval" value={form.interval} onChange={(v) => setForm((f) => ({ ...f, interval: v }))} options={["monthly", "quarterly", "yearly", "lifetime"]} />
            <FormField label="Trial Days" value={form.trialDays} onChange={(v) => setForm((f) => ({ ...f, trialDays: v }))} type="number" />
            <FormField label="Sort Order" value={form.sortOrder} onChange={(v) => setForm((f) => ({ ...f, sortOrder: v }))} type="number" />
          </div>
          <FormField label="Description" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} multiline />
          <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
            <label><input type="checkbox" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} /> Active</label>
            <label><input type="checkbox" checked={form.highlighted} onChange={(e) => setForm((f) => ({ ...f, highlighted: e.target.checked }))} /> Highlighted</label>
          </div>
          {err && <div className="form-error">{err}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary">Save</button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="admin-table">
        <div className="admin-table-head">
          <div>Plan</div><div>Price</div><div>Interval</div><div>Trial</div><div>Status</div><div>Actions</div>
        </div>
        {plans.map((p) => (
          <div key={p.id} className={`admin-table-row ${!p.active ? "is-muted" : ""}`}>
            <div><strong>{p.badge} {p.name}</strong>{p.highlighted && <span className="pill pill-ok" style={{ marginLeft: 6 }}>★</span>}<div className="admin-video-when">{p.slug}</div></div>
            <div>${(p.priceInCents / 100).toFixed(2)}</div>
            <div>{p.interval}</div>
            <div>{p.trialDays > 0 ? `${p.trialDays}d` : "—"}</div>
            <div><span className={`pill ${p.active ? "pill-ok" : "pill-bad"}`}>{p.active ? "Active" : "Disabled"}</span></div>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              <button className="btn btn-ghost" onClick={() => openEdit(p)}>Edit</button>
              <button className="btn btn-ghost" onClick={() => toggleActive(p)}>{p.active ? "Disable" : "Enable"}</button>
              <button className="btn btn-danger" onClick={() => handleDelete(p.id)}>Delete</button>
            </div>
          </div>
        ))}
        {plans.length === 0 && <div className="empty" style={{ padding: 24 }}>No plans yet</div>}
      </div>
    </div>
  );
}

function FlagsManager() {
  const { data, loading, refetch } = useQuery(ADMIN_FLAGS, { fetchPolicy: "cache-and-network" });
  const [createFlag] = useMutation(ADMIN_CREATE_FLAG);
  const [updateFlag] = useMutation(ADMIN_UPDATE_FLAG);
  const [deleteFlag] = useMutation(ADMIN_DELETE_FLAG);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});
  const [err, setErr] = useState(null);

  const flags = data?.adminFeatureFlags || [];

  function openNew() {
    setEditing("new");
    setForm({ key: "", name: "", description: "", enabled: false, category: "premium" });
    setErr(null);
  }

  async function save(e) {
    e.preventDefault(); setErr(null);
    try {
      if (editing === "new") {
        await createFlag({ variables: { input: form } });
      } else {
        const { key, ...rest } = form;
        await updateFlag({ variables: { id: editing.id, input: rest } });
      }
      setEditing(null); refetch();
    } catch (e) { setErr(e.message); }
  }

  async function toggle(flag) {
    await updateFlag({ variables: { id: flag.id, input: { enabled: !flag.enabled } } });
    refetch();
  }

  async function handleDelete(id) {
    if (!confirm("Delete this flag?")) return;
    await deleteFlag({ variables: { id } }); refetch();
  }

  if (loading && !data) return <div className="empty">Loading flags…</div>;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h3 style={{ margin: 0 }}>Feature Flags ({flags.length})</h3>
        <button className="btn btn-primary" onClick={openNew}>+ New Flag</button>
      </div>

      {editing && (
        <form className="admin-edit-form" onSubmit={save}>
          <div className="admin-form-grid">
            {editing === "new" && <FormField label="Key" value={form.key} onChange={(v) => setForm((f) => ({ ...f, key: v }))} placeholder="premium.feature_name" />}
            <FormField label="Name" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} />
            <FormField label="Category" value={form.category} onChange={(v) => setForm((f) => ({ ...f, category: v }))} options={["premium", "ads", "experiment", "system"]} />
          </div>
          <FormField label="Description" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} multiline />
          <label style={{ marginTop: 8, display: "flex", gap: 8 }}><input type="checkbox" checked={form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} /> Enabled</label>
          {err && <div className="form-error">{err}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary">Save</button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="admin-table">
        <div className="admin-table-head">
          <div>Key</div><div>Name</div><div>Category</div><div>Status</div><div>Actions</div>
        </div>
        {flags.map((f) => (
          <div key={f.id} className="admin-table-row">
            <div><code>{f.key}</code></div>
            <div>{f.name}<div className="admin-video-when">{f.description}</div></div>
            <div><span className="pill pill-neutral">{f.category}</span></div>
            <div>
              <button className={`btn ${f.enabled ? "btn-primary" : "btn-ghost"}`} onClick={() => toggle(f)} style={{ minWidth: 60, fontSize: 12 }}>
                {f.enabled ? "ON" : "OFF"}
              </button>
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              <button className="btn btn-ghost" onClick={() => { setEditing(f); setForm({ key: f.key, name: f.name, description: f.description, enabled: f.enabled, category: f.category }); setErr(null); }}>Edit</button>
              <button className="btn btn-danger" onClick={() => handleDelete(f.id)}>Delete</button>
            </div>
          </div>
        ))}
        {flags.length === 0 && <div className="empty" style={{ padding: 24 }}>No feature flags</div>}
      </div>
    </div>
  );
}

function RevenueView() {
  const { data, loading } = useQuery(ADMIN_REVENUE, { fetchPolicy: "cache-and-network" });
  if (loading && !data) return <div className="empty">Loading revenue…</div>;
  const stats = data?.adminRevenueStats;
  if (!stats) return <div className="empty">No data</div>;
  return (
    <div>
      <div className="stat-grid">
        <StatCard label="Total Revenue" value={`$${(stats.revenue.total / 100).toFixed(2)}`} hint={`${stats.revenue.count} transactions`} />
        <StatCard label="Total Refunds" value={`$${(stats.refunds.total / 100).toFixed(2)}`} hint={`${stats.refunds.count} refunds`} />
      </div>
      {stats.recentTransactions.length > 0 && (
        <>
          <h4 style={{ marginTop: 24 }}>Recent Transactions</h4>
          <div className="admin-table">
            <div className="admin-table-head">
              <div>ID</div><div>Amount</div><div>Status</div><div>Type</div><div>Date</div>
            </div>
            {stats.recentTransactions.slice(0, 20).map((t) => (
              <div key={t.id} className="admin-table-row">
                <div><code style={{ fontSize: 11 }}>{t.id.slice(-8)}</code></div>
                <div>${(t.amount / 100).toFixed(2)} {t.currency}</div>
                <div><span className={`pill ${t.status === "success" ? "pill-ok" : t.status === "failed" ? "pill-bad" : "pill-warn"}`}>{t.status}</span></div>
                <div>{t.type}</div>
                <div className="admin-video-when">{timeAgo(t.createdAt)}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// =====================================================================
// Ads tab — CRUD + Analytics
// =====================================================================
function AdsTab() {
  const [subTab, setSubTab] = useState("manage"); // manage | analytics
  return (
    <div>
      <div className="admin-sub-tabs">
        {[["manage", "📋 Manage Ads"], ["analytics", "📊 Analytics"]].map(([id, label]) => (
          <button key={id} className={`btn ${subTab === id ? "btn-primary" : "btn-ghost"}`} onClick={() => setSubTab(id)}>{label}</button>
        ))}
      </div>
      {subTab === "manage" && <AdsManager />}
      {subTab === "analytics" && <AdsAnalytics />}
    </div>
  );
}

function AdsManager() {
  const { data, loading, refetch } = useQuery(ADMIN_ADS, { fetchPolicy: "cache-and-network" });
  const [createAd] = useMutation(ADMIN_CREATE_AD);
  const [updateAd] = useMutation(ADMIN_UPDATE_AD);
  const [deleteAd] = useMutation(ADMIN_DELETE_AD);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});
  const [err, setErr] = useState(null);

  const ads = data?.adminAds || [];

  function openNew() {
    setEditing("new");
    setForm({ title: "", advertiser: "", type: "image", mediaUrl: "", clickUrl: "", ctaText: "Learn More", skippable: true, skipAfterSeconds: 5, durationSeconds: 15, position: "pre_roll", active: true, priority: 5, weight: 3 });
    setErr(null);
  }
  function openEdit(ad) {
    setEditing(ad);
    setForm({ title: ad.title, advertiser: ad.advertiser, type: ad.type, mediaUrl: ad.mediaUrl, clickUrl: ad.clickUrl || "", ctaText: ad.ctaText, skippable: ad.skippable, skipAfterSeconds: ad.skipAfterSeconds, durationSeconds: ad.durationSeconds, position: ad.position, active: ad.active });
    setErr(null);
  }

  async function save(e) {
    e.preventDefault(); setErr(null);
    try {
      const input = { ...form, skipAfterSeconds: Number(form.skipAfterSeconds), durationSeconds: Number(form.durationSeconds) };
      if (editing === "new") {
        input.priority = Number(form.priority || 5);
        input.weight = Number(form.weight || 3);
        await createAd({ variables: { input } });
      } else {
        await updateAd({ variables: { id: editing.id, input } });
      }
      setEditing(null); refetch();
    } catch (e) { setErr(e.message); }
  }

  async function toggleActive(ad) {
    await updateAd({ variables: { id: ad.id, input: { active: !ad.active } } });
    refetch();
  }

  async function handleDelete(id) {
    if (!confirm("Delete this ad?")) return;
    await deleteAd({ variables: { id } }); refetch();
  }

  if (loading && !data) return <div className="empty">Loading ads…</div>;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h3 style={{ margin: 0 }}>Advertisements ({ads.length})</h3>
        <button className="btn btn-primary" onClick={openNew}>+ New Ad</button>
      </div>

      {editing && (
        <form className="admin-edit-form" onSubmit={save}>
          <h4>{editing === "new" ? "Create Ad" : `Edit: ${editing.title}`}</h4>
          <div className="admin-form-grid">
            <FormField label="Title" value={form.title} onChange={(v) => setForm((f) => ({ ...f, title: v }))} />
            <FormField label="Advertiser" value={form.advertiser} onChange={(v) => setForm((f) => ({ ...f, advertiser: v }))} />
            <FormField label="Type" value={form.type} onChange={(v) => setForm((f) => ({ ...f, type: v }))} options={["image", "video", "overlay"]} />
            <FormField label="Position" value={form.position} onChange={(v) => setForm((f) => ({ ...f, position: v }))} options={["pre_roll", "mid_roll", "post_roll", "overlay"]} />
            <FormField label="Media URL" value={form.mediaUrl} onChange={(v) => setForm((f) => ({ ...f, mediaUrl: v }))} />
            <FormField label="Click URL" value={form.clickUrl} onChange={(v) => setForm((f) => ({ ...f, clickUrl: v }))} />
            <FormField label="CTA Text" value={form.ctaText} onChange={(v) => setForm((f) => ({ ...f, ctaText: v }))} />
            <FormField label="Duration (sec)" value={form.durationSeconds} onChange={(v) => setForm((f) => ({ ...f, durationSeconds: v }))} type="number" />
            <FormField label="Skip After (sec)" value={form.skipAfterSeconds} onChange={(v) => setForm((f) => ({ ...f, skipAfterSeconds: v }))} type="number" />
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
            <label><input type="checkbox" checked={form.skippable} onChange={(e) => setForm((f) => ({ ...f, skippable: e.target.checked }))} /> Skippable</label>
            <label><input type="checkbox" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} /> Active</label>
          </div>
          {err && <div className="form-error">{err}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary">Save</button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="admin-table">
        <div className="admin-table-head">
          <div>Ad</div><div>Type</div><div>Position</div><div>Duration</div><div>Metrics</div><div>Status</div><div>Actions</div>
        </div>
        {ads.map((ad) => (
          <div key={ad.id} className={`admin-table-row ${!ad.active ? "is-muted" : ""}`}>
            <div>
              <strong>{ad.title}</strong>
              <div className="admin-video-when">{ad.advertiser}</div>
            </div>
            <div><span className="pill pill-neutral">{ad.type}</span></div>
            <div>{ad.position.replace("_", "-")}</div>
            <div>{ad.durationSeconds}s {ad.skippable ? `(skip@${ad.skipAfterSeconds}s)` : "(no skip)"}</div>
            <div>
              <div>👁 {ad.metrics.impressions.toLocaleString()}</div>
              <div>🖱 {ad.metrics.clicks.toLocaleString()} · CTR {ad.metrics.impressions > 0 ? ((ad.metrics.clicks / ad.metrics.impressions) * 100).toFixed(1) : "0"}%</div>
            </div>
            <div><span className={`pill ${ad.active ? "pill-ok" : "pill-bad"}`}>{ad.active ? "Active" : "Off"}</span></div>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              <button className="btn btn-ghost" onClick={() => openEdit(ad)}>Edit</button>
              <button className="btn btn-ghost" onClick={() => toggleActive(ad)}>{ad.active ? "Disable" : "Enable"}</button>
              <button className="btn btn-danger" onClick={() => handleDelete(ad.id)}>Delete</button>
            </div>
          </div>
        ))}
        {ads.length === 0 && <div className="empty" style={{ padding: 24 }}>No ads yet</div>}
      </div>
    </div>
  );
}

function AdsAnalytics() {
  const [days, setDays] = useState(7);
  const { data, loading } = useQuery(ADMIN_AD_ANALYTICS, { variables: { days }, fetchPolicy: "cache-and-network" });
  if (loading && !data) return <div className="empty">Loading analytics…</div>;
  const a = data?.adminAdAnalytics;
  if (!a) return <div className="empty">No analytics data</div>;
  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {[7, 14, 30].map((d) => (
          <button key={d} className={`btn ${days === d ? "btn-primary" : "btn-ghost"}`} onClick={() => setDays(d)}>{d} days</button>
        ))}
      </div>
      <div className="stat-grid">
        <StatCard label="Impressions" value={a.totals.totalImpressions.toLocaleString()} />
        <StatCard label="Clicks" value={a.totals.totalClicks.toLocaleString()} />
        <StatCard label="Completions" value={a.totals.totalCompletions.toLocaleString()} />
        <StatCard label="Skips" value={a.totals.totalSkips.toLocaleString()} />
        <StatCard label="CTR" value={a.totals.totalImpressions > 0 ? `${((a.totals.totalClicks / a.totals.totalImpressions) * 100).toFixed(1)}%` : "0%"} />
      </div>
      {a.topAds.length > 0 && (
        <>
          <h4 style={{ marginTop: 24 }}>Top Performing Ads</h4>
          <div className="admin-table">
            <div className="admin-table-head"><div>Ad</div><div>Impressions</div><div>Clicks</div><div>CTR</div></div>
            {a.topAds.map((ad) => (
              <div key={ad.id} className="admin-table-row">
                <div>{ad.title}</div>
                <div>{ad.metrics.impressions.toLocaleString()}</div>
                <div>{ad.metrics.clicks.toLocaleString()}</div>
                <div>{ad.metrics.impressions > 0 ? ((ad.metrics.clicks / ad.metrics.impressions) * 100).toFixed(1) : "0"}%</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// =====================================================================
// Users tab — list, search, roles, block/unblock
// =====================================================================
function UsersTab() {
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [blocked, setBlocked] = useState("");
  const [page, setPage] = useState(1);
  const vars = useMemo(() => {
    const v = { page, limit: 20 };
    if (q) v.q = q;
    if (role) v.role = role;
    if (blocked === "true") v.blocked = true;
    if (blocked === "false") v.blocked = false;
    return v;
  }, [q, role, blocked, page]);

  const { data, loading, refetch } = useQuery(ADMIN_USERS, { variables: vars, fetchPolicy: "cache-and-network" });
  const { data: statsData } = useQuery(ADMIN_USER_STATS, { fetchPolicy: "cache-and-network" });
  const [updateRole] = useMutation(ADMIN_UPDATE_ROLE);
  const [blockUser] = useMutation(ADMIN_BLOCK);
  const [unblockUser] = useMutation(ADMIN_UNBLOCK);

  const users = data?.adminUsers?.items || [];
  const totalPages = data?.adminUsers?.totalPages || 1;
  const total = data?.adminUsers?.total || 0;
  const uStats = statsData?.adminUserStats;

  async function handleRoleChange(userId, newRole) {
    await updateRole({ variables: { id: userId, role: newRole } });
    refetch();
  }
  async function handleBlock(userId) {
    const reason = prompt("Reason for blocking:");
    if (reason === null) return;
    await blockUser({ variables: { id: userId, reason: reason || "Blocked by admin" } });
    refetch();
  }
  async function handleUnblock(userId) {
    await unblockUser({ variables: { id: userId } });
    refetch();
  }

  return (
    <div>
      {uStats && (
        <div className="stat-grid" style={{ marginBottom: 20 }}>
          <StatCard label="Total Users" value={uStats.total} />
          <StatCard label="Regular Users" value={uStats.users} />
          <StatCard label="Creators" value={uStats.creators} />
          <StatCard label="Admins" value={uStats.admins} />
          <StatCard label="Blocked" value={uStats.blocked} />
        </div>
      )}

      <div className="admin-filter-bar">
        <input type="search" placeholder="Search by name or email…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <Select label="Role" value={role} onChange={(v) => { setRole(v); setPage(1); }} options={[["", "All"], ["user", "User"], ["creator", "Creator"], ["admin", "Admin"]]} />
        <Select label="Status" value={blocked} onChange={(v) => { setBlocked(v); setPage(1); }} options={[["", "All"], ["false", "Active"], ["true", "Blocked"]]} />
        <button className="btn btn-ghost" onClick={() => refetch()}>↻</button>
      </div>

      <div className="admin-video-when" style={{ marginBottom: 8 }}>{total} user{total !== 1 ? "s" : ""} found</div>

      <div className="admin-table">
        <div className="admin-table-head">
          <div>User</div><div>Email</div><div>Role</div><div>Channel</div><div>Status</div><div>Joined</div><div>Actions</div>
        </div>
        {users.map((u) => (
          <div key={u.id} className={`admin-table-row ${u.blocked ? "is-flagged" : ""}`}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {u.avatarUrl ? <img src={u.avatarUrl} alt="" style={{ width: 28, height: 28, borderRadius: "50%" }} /> : <div style={{ width: 28, height: 28, borderRadius: "50%", background: "var(--bg-elev)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12 }}>👤</div>}
              <div>
                <strong>@{u.username}</strong>
                <div className="admin-video-id">{u.id}</div>
              </div>
            </div>
            <div style={{ fontSize: 13 }}>{u.email}</div>
            <div>
              <select value={u.role} onChange={(e) => handleRoleChange(u.id, e.target.value)} className="admin-role-select" disabled={u.role === "admin"}>
                <option value="user">User</option>
                <option value="creator">Creator</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div>{u.hasChannel ? <span className="pill pill-ok">{u.channelName || "Yes"}</span> : <span className="pill pill-neutral">No</span>}</div>
            <div>
              {u.blocked ? (
                <div>
                  <span className="pill pill-bad">Blocked</span>
                  {u.blockedReason && <div className="admin-video-when" title={u.blockedReason}>"{u.blockedReason.slice(0, 30)}"</div>}
                </div>
              ) : (
                <span className="pill pill-ok">Active</span>
              )}
            </div>
            <div className="admin-video-when">{timeAgo(u.createdAt)}</div>
            <div style={{ display: "flex", gap: 4 }}>
              {u.blocked ? (
                <button className="btn btn-primary" onClick={() => handleUnblock(u.id)}>Unblock</button>
              ) : u.role !== "admin" ? (
                <button className="btn btn-danger" onClick={() => handleBlock(u.id)}>Block</button>
              ) : null}
              <Link to={`/channel/${u.id}`} className="btn btn-ghost">View</Link>
            </div>
          </div>
        ))}
        {users.length === 0 && !loading && <div className="empty" style={{ padding: 24 }}>No users match</div>}
        {loading && users.length === 0 && <div className="empty" style={{ padding: 24 }}>Loading…</div>}
      </div>

      {totalPages > 1 && (
        <div style={{ display: "flex", justifyContent: "center", gap: 8, marginTop: 16 }}>
          <button className="btn btn-ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Prev</button>
          <span style={{ alignSelf: "center", color: "var(--text-mute)", fontSize: 13 }}>Page {page} of {totalPages}</span>
          <button className="btn btn-ghost" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next →</button>
        </div>
      )}
    </div>
  );
}

// =====================================================================
// Shared form components
// =====================================================================
function FormField({ label, value, onChange, type = "text", placeholder, multiline, options }) {
  if (options) {
    return (
      <label className="admin-form-field">
        <span>{label}</span>
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </label>
    );
  }
  if (multiline) {
    return (
      <label className="admin-form-field" style={{ gridColumn: "1 / -1" }}>
        <span>{label}</span>
        <textarea rows={3} value={value || ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      </label>
    );
  }
  return (
    <label className="admin-form-field">
      <span>{label}</span>
      <input type={type} value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

// =====================================================================
// Helpers
// =====================================================================
function pillForStatus(s) {
  return { ready: "ok", processing: "warn", uploaded: "warn", failed: "bad" }[s] || "neutral";
}
function pillForVisibility(v) {
  return { public: "ok", unlisted: "warn", private: "neutral" }[v] || "neutral";
}
function pillForModeration(s) {
  return { ok: "ok", flagged: "warn", removed: "bad" }[s] || "neutral";
}
function timeAgo(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
