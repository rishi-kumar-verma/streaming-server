const fetch = require("node-fetch");

/**
 * Tiny thin clients for each downstream service. All HTTP calls forward
 * the user's bearer token so authn/authz happens at the source service.
 */
function createDataSources({ token }) {
  const auth = token ? { Authorization: `Bearer ${token}` } : {};

  function url(envVar, fallbackPort) {
    const port = process.env[envVar] || fallbackPort;
    return `http://localhost:${port}`;
  }

  async function call(method, base, path, body) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", ...auth },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const err = new Error(data?.error?.formErrors?.[0] || data?.error || res.statusText);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const AUTH = url("AUTH_PORT", 4001);
  const VIDEO = url("VIDEO_PORT", 4002);
  const COMMENT = url("COMMENT_PORT", 4003);
  const RECO = url("RECO_PORT", 4004);
  const NOTIF = url("NOTIF_PORT", 4005);
  const SUB = url("SUB_PORT", 4006);
  const PAY = url("PAY_PORT", 4007);
  const ADS = url("ADS_PORT", 4008);

  return {
    auth: {
      register: (input) => call("POST", AUTH, "/register", input),
      login: (input) => call("POST", AUTH, "/login", input),
      me: () => call("GET", AUTH, "/me"),
      updateProfile: (input) => call("PATCH", AUTH, "/me", input),
      createChannel: (input) => call("POST", AUTH, "/channel", input),
      getUser: (id) => call("GET", AUTH, `/users/${id}`),
      subscribe: (creatorId) => call("POST", AUTH, `/subscribe/${creatorId}`),
      // Admin
      adminUsers: (args) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(args || {})) {
          if (v !== undefined && v !== null && v !== "") qs.set(k, v);
        }
        return call("GET", AUTH, `/admin/users?${qs}`);
      },
      adminUser: (id) => call("GET", AUTH, `/admin/users/${id}`),
      adminUpdateRole: (id, role) => call("PATCH", AUTH, `/admin/users/${id}/role`, { role }),
      adminBlockUser: (id, reason) => call("POST", AUTH, `/admin/users/${id}/block`, { reason }),
      adminUnblockUser: (id) => call("POST", AUTH, `/admin/users/${id}/unblock`),
      adminUserStats: () => call("GET", AUTH, `/admin/stats/users`),
    },
    video: {
      list: ({ limit, cursor }) => {
        const qs = new URLSearchParams();
        if (limit) qs.set("limit", limit);
        if (cursor) qs.set("cursor", cursor);
        return call("GET", VIDEO, `/videos?${qs}`);
      },
      shorts: ({ limit, cursor }) => {
        const qs = new URLSearchParams();
        if (limit) qs.set("limit", limit);
        if (cursor) qs.set("cursor", cursor);
        return call("GET", VIDEO, `/shorts?${qs}`);
      },
      search: ({ q, limit, cursor }) => {
        const qs = new URLSearchParams();
        qs.set("q", q || "");
        if (limit) qs.set("limit", limit);
        if (cursor) qs.set("cursor", cursor);
        return call("GET", VIDEO, `/videos/search?${qs}`);
      },
      subscriptionFeed: ({ creatorIds, limit, cursor }) => {
        const qs = new URLSearchParams();
        qs.set("creatorIds", (creatorIds || []).join(","));
        if (limit) qs.set("limit", limit);
        if (cursor) qs.set("cursor", cursor);
        return call("GET", VIDEO, `/videos/subscription-feed?${qs}`);
      },
      get: (id) => call("GET", VIDEO, `/videos/${id}`),
      view: (id) => call("POST", VIDEO, `/videos/${id}/view`),
      presignUpload: (input) => call("POST", VIDEO, "/uploads/presign", input),
      create: (input) => call("POST", VIDEO, "/videos", input),
      update: (id, input) => call("PATCH", VIDEO, `/videos/${id}`, input),
      delete: (id) => call("DELETE", VIDEO, `/videos/${id}`),
      byCreator: (creatorId, limit) => {
        const qs = new URLSearchParams();
        if (limit) qs.set("limit", limit);
        return call("GET", VIDEO, `/videos/by-creator/${creatorId}?${qs}`);
      },
      mine: (limit) => {
        const qs = new URLSearchParams();
        if (limit) qs.set("limit", limit);
        return call("GET", VIDEO, `/videos/mine?${qs}`);
      },
      // ---------- Admin ----------
      adminList: (filter = {}) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(filter)) {
          if (v !== undefined && v !== null && v !== "") qs.set(k, v);
        }
        return call("GET", VIDEO, `/admin/videos?${qs}`);
      },
      adminStats: () => call("GET", VIDEO, "/admin/stats"),
      adminTakedown: (id, reason) =>
        call("POST", VIDEO, `/admin/videos/${id}/takedown`, { reason }),
      adminRestore: (id, republish) =>
        call("POST", VIDEO, `/admin/videos/${id}/restore`, { republish }),
      adminFeature: (id, featured) =>
        call("POST", VIDEO, `/admin/videos/${id}/feature`, { featured }),
      adminFlag: (id, reason) =>
        call("POST", VIDEO, `/admin/videos/${id}/flag`, { reason }),
    },
    comment: {
      list: (videoId, limit) =>
        call("GET", COMMENT, `/comments/${videoId}?limit=${limit || 50}`),
      create: (input) => call("POST", COMMENT, "/comments", input),
      delete: (id) => call("DELETE", COMMENT, `/comments/${id}`),
      toggleLike: (videoId) => call("POST", COMMENT, `/likes/${videoId}`),
      react: (videoId, kind) =>
        call("POST", COMMENT, `/reactions/${videoId}`, { kind }),
      myReaction: (videoId) => call("GET", COMMENT, `/reactions/${videoId}/mine`),
    },
    playlist: {
      // The playlist endpoints live on the video service so they share
      // a Mongo connection with the catalog. Keeping them on a separate
      // logical namespace here makes the resolver code self-documenting.
      get: (id) => call("GET", VIDEO, `/playlists/${encodeURIComponent(id)}`),
      mine: () => call("GET", VIDEO, `/playlists/mine`),
      byOwner: (ownerId, limit) => {
        const qs = new URLSearchParams();
        if (limit) qs.set("limit", limit);
        return call("GET", VIDEO, `/playlists/by-owner/${ownerId}?${qs}`);
      },
      create: (input) => call("POST", VIDEO, `/playlists`, input),
      update: (id, input) =>
        call("PATCH", VIDEO, `/playlists/${encodeURIComponent(id)}`, input),
      delete: (id) => call("DELETE", VIDEO, `/playlists/${encodeURIComponent(id)}`),
      addVideo: (id, videoId) =>
        call("POST", VIDEO, `/playlists/${encodeURIComponent(id)}/videos`, { videoId }),
      removeVideo: (id, videoId) =>
        call("DELETE", VIDEO, `/playlists/${encodeURIComponent(id)}/videos/${videoId}`),
      addCollaborator: (id, input) =>
        call("POST", VIDEO, `/playlists/${encodeURIComponent(id)}/collaborators`, input),
      removeCollaborator: (id, userId) =>
        call("DELETE", VIDEO, `/playlists/${encodeURIComponent(id)}/collaborators/${userId}`),
    },
    reco: {
      trending: (limit) => call("GET", RECO, `/trending?limit=${limit || 20}`),
      personalized: (limit) => call("GET", RECO, `/personalized?limit=${limit || 20}`),
    },
    notif: {
      list: () => call("GET", NOTIF, "/notifications"),
      markRead: (id) => call("POST", NOTIF, `/notifications/${id}/read`),
      markAllRead: () => call("POST", NOTIF, "/notifications/read-all"),
    },
    // ===== Subscription Service =====
    subscription: {
      plans: () => call("GET", SUB, "/plans"),
      plan: (id) => call("GET", SUB, `/plans/${id}`),
      mySubscription: () => call("GET", SUB, "/my-subscription"),
      subscribe: (input) => call("POST", SUB, "/subscribe", input),
      cancel: (reason) => call("POST", SUB, "/cancel", { reason }),
      reactivate: () => call("POST", SUB, "/reactivate"),
      checkPremium: (userId) => call("GET", SUB, `/check/${userId}`),
      // Admin
      adminPlans: () => call("GET", SUB, "/admin/plans"),
      adminCreatePlan: (input) => call("POST", SUB, "/admin/plans", input),
      adminUpdatePlan: (id, input) => call("PATCH", SUB, `/admin/plans/${id}`, input),
      adminDeletePlan: (id) => call("DELETE", SUB, `/admin/plans/${id}`),
      adminSubscriptions: (args) => {
        const qs = new URLSearchParams(args);
        return call("GET", SUB, `/admin/subscriptions?${qs}`);
      },
      featureFlags: () => call("GET", SUB, "/feature-flags"),
      adminFeatureFlags: () => call("GET", SUB, "/admin/feature-flags"),
      adminCreateFlag: (input) => call("POST", SUB, "/admin/feature-flags", input),
      adminUpdateFlag: (id, input) => call("PATCH", SUB, `/admin/feature-flags/${id}`, input),
      adminDeleteFlag: (id) => call("DELETE", SUB, `/admin/feature-flags/${id}`),
    },
    // ===== Payment Service =====
    payment: {
      createCheckout: (input) => call("POST", PAY, "/create-checkout", input),
      transactions: (args) => {
        const qs = new URLSearchParams(args || {});
        return call("GET", PAY, `/transactions?${qs}`);
      },
      invoices: () => call("GET", PAY, "/invoices"),
      refund: (input) => call("POST", PAY, "/refund", input),
      adminTransactions: (args) => {
        const qs = new URLSearchParams(args || {});
        return call("GET", PAY, `/admin/transactions?${qs}`);
      },
      adminStats: () => call("GET", PAY, "/admin/stats"),
    },
    // ===== Ads Service =====
    ads: {
      serve: (params) => {
        const qs = new URLSearchParams(params || {});
        return call("GET", ADS, `/serve?${qs}`);
      },
      trackEvent: (input) => call("POST", ADS, "/event", input),
      adminAds: (args) => {
        const qs = new URLSearchParams(args || {});
        return call("GET", ADS, `/admin/ads?${qs}`);
      },
      adminCreateAd: (input) => call("POST", ADS, "/admin/ads", input),
      adminUpdateAd: (id, input) => call("PATCH", ADS, `/admin/ads/${id}`, input),
      adminDeleteAd: (id) => call("DELETE", ADS, `/admin/ads/${id}`),
      adminAnalytics: (days) => call("GET", ADS, `/admin/analytics?days=${days || 7}`),
    },
  };
}

module.exports = { createDataSources };
