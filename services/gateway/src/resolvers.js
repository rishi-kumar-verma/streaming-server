const DataLoader = require("dataloader");
const { signCdnUrl, cdnUrlForKey } = require("@streaming/shared");

/**
 * Build a per-request DataLoader for comments keyed by videoId. This
 * collapses N child queries on a feed page into a single batched call
 * to the comment service.
 */
function buildCommentLoader(dataSources) {
  return new DataLoader(async (videoIds) => {
    const results = await Promise.all(
      videoIds.map((id) => dataSources.comment.list(id, 5).catch(() => ({ items: [] })))
    );
    return results.map((r) => r.items || []);
  });
}

const resolvers = {
  Query: {
    me: (_p, _a, ctx) => (ctx.user ? ctx.dataSources.auth.me() : null),
    user: (_p, { id }, ctx) => ctx.dataSources.auth.getUser(id),

    video: (_p, { id }, ctx) => ctx.dataSources.video.get(id),
    videos: (_p, args, ctx) => ctx.dataSources.video.list(args),
    shorts: (_p, args, ctx) => ctx.dataSources.video.shorts(args),
    searchVideos: (_p, args, ctx) => ctx.dataSources.video.search(args),

    videosByCreator: async (_p, { creatorId, limit }, ctx) => {
      const { items } = await ctx.dataSources.video.byCreator(creatorId, limit);
      return items;
    },
    myVideos: async (_p, { limit }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const { items } = await ctx.dataSources.video.mine(limit);
      return items;
    },

    trending: async (_p, { limit }, ctx) => {
      const { items } = await ctx.dataSources.reco.trending(limit);
      return items.map(toGraphVideo);
    },
    personalized: async (_p, { limit }, ctx) => {
      const { items } = await ctx.dataSources.reco.personalized(limit);
      return items.map(toGraphVideo);
    },

    subscriptionFeed: async (_p, { limit, cursor }, ctx) => {
      if (!ctx.user) return { items: [], nextCursor: null };
      // Fetch user's subscriptions list from auth service
      const me = await ctx.dataSources.auth.me();
      const creatorIds = me.subscriptions || [];
      if (!creatorIds.length) return { items: [], nextCursor: null };
      return ctx.dataSources.video.subscriptionFeed({ creatorIds, limit, cursor });
    },

    comments: async (_p, { videoId, limit }, ctx) => {
      const { items } = await ctx.dataSources.comment.list(videoId, limit);
      return items;
    },

    notifications: async (_p, _a, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const { items } = await ctx.dataSources.notif.list();
      return items;
    },

    // ---------- Playlists ----------
    playlist: async (_p, { id }, ctx) => {
      try {
        return await ctx.dataSources.playlist.get(id);
      } catch (e) {
        // 403 from the source = private playlist the caller can't see.
        // We return null instead of throwing so the client can render
        // an empty-state without an error toast.
        if (e.status === 403 || e.status === 404) return null;
        throw e;
      }
    },
    myPlaylists: async (_p, _a, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const { items } = await ctx.dataSources.playlist.mine();
      return items;
    },
    playlistsByOwner: async (_p, { ownerId, limit }, ctx) => {
      const { items } = await ctx.dataSources.playlist.byOwner(ownerId, limit);
      return items;
    },

    // ---------- Admin ----------
    adminVideos: async (_p, { filter }, ctx) => {
      requireAdmin(ctx);
      const { items, nextCursor } = await ctx.dataSources.video.adminList(filter || {});
      return { items, nextCursor: nextCursor || null };
    },
    adminStats: async (_p, _a, ctx) => {
      requireAdmin(ctx);
      const raw = await ctx.dataSources.video.adminStats();
      return normaliseStats(raw);
    },
  },

  Mutation: {
    register: (_p, { input }, ctx) => ctx.dataSources.auth.register(input),
    login: (_p, { input }, ctx) => ctx.dataSources.auth.login(input),

    updateProfile: (_p, { input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.auth.updateProfile(input);
    },

    createChannel: (_p, { input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      // Source service handles the role promotion + JWT re-sign.
      return ctx.dataSources.auth.createChannel(input);
    },

    subscribe: async (_p, { creatorId }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const res = await ctx.dataSources.auth.subscribe(creatorId);
      return { subscribed: res.subscribed, subscriptions: res.subscriptions };
    },

    presignUpload: (_p, { input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      if (!["creator", "admin"].includes(ctx.user.role)) {
        throw new Error("Only creators can upload");
      }
      return ctx.dataSources.video.presignUpload(input);
    },

    createVideo: (_p, { input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      if (!["creator", "admin"].includes(ctx.user.role)) {
        throw new Error("Only creators can publish videos");
      }
      return ctx.dataSources.video.create(input);
    },

    updateVideo: (_p, { id, input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      if (!["creator", "admin"].includes(ctx.user.role)) {
        throw new Error("Only creators can edit videos");
      }
      return ctx.dataSources.video.update(id, input);
    },

    deleteVideo: async (_p, { id }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      if (!["creator", "admin"].includes(ctx.user.role)) {
        throw new Error("Only creators can delete videos");
      }
      await ctx.dataSources.video.delete(id);
      return true;
    },

    createComment: (_p, { input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.comment.create(input);
    },
    deleteComment: async (_p, { id }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      await ctx.dataSources.comment.delete(id);
      return true;
    },

    toggleLike: (_p, { videoId }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.comment.toggleLike(videoId);
    },

    toggleReaction: async (_p, { videoId, kind }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const r = await ctx.dataSources.comment.react(videoId, kind);
      return {
        active: r.active || null,
        likeCount: r.likeCount || 0,
        dislikeCount: r.dislikeCount || 0,
      };
    },

    recordView: async (_p, { videoId }, ctx) => {
      const { views } = await ctx.dataSources.video.view(videoId);
      return views;
    },

    markNotificationRead: (_p, { id }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.notif.markRead(id);
    },

    markAllNotificationsRead: async (_p, _a, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const { modified } = await ctx.dataSources.notif.markAllRead();
      return modified || 0;
    },

    // ---------- Playlists ----------
    createPlaylist: (_p, { input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.playlist.create(input);
    },
    updatePlaylist: (_p, { id, input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.playlist.update(id, input);
    },
    deletePlaylist: async (_p, { id }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      await ctx.dataSources.playlist.delete(id);
      return true;
    },
    addToPlaylist: (_p, { playlistId, videoId }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.playlist.addVideo(playlistId, videoId);
    },
    removeFromPlaylist: (_p, { playlistId, videoId }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.playlist.removeVideo(playlistId, videoId);
    },
    addCollaborator: (_p, { playlistId, input }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.playlist.addCollaborator(playlistId, input);
    },
    removeCollaborator: (_p, { playlistId, userId }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.playlist.removeCollaborator(playlistId, userId);
    },

    // ---------- Admin ----------
    adminTakedownVideo: async (_p, { id, reason }, ctx) => {
      requireAdmin(ctx);
      return ctx.dataSources.video.adminTakedown(id, reason);
    },
    adminRestoreVideo: async (_p, { id, republish }, ctx) => {
      requireAdmin(ctx);
      return ctx.dataSources.video.adminRestore(id, !!republish);
    },
    adminFeatureVideo: async (_p, { id, featured }, ctx) => {
      requireAdmin(ctx);
      return ctx.dataSources.video.adminFeature(id, featured);
    },
    adminFlagVideo: async (_p, { id, reason }, ctx) => {
      requireAdmin(ctx);
      return ctx.dataSources.video.adminFlag(id, reason);
    },
  },

  Video: {
    comments: async (video, { limit }, ctx) => {
      // Lazy build a per-request loader.
      ctx._commentLoader ||= buildCommentLoader(ctx.dataSources);
      const all = await ctx._commentLoader.load(video.id);
      return limit ? all.slice(0, limit) : all;
    },

    // Per-viewer field — null when unauthenticated, "like", "dislike",
    // or null when authenticated but neutral. We deliberately do NOT
    // batch this through a DataLoader: the engagement endpoint is
    // already a single indexed lookup, and the value is per-user so
    // caching across videos in a feed would leak state.
    myReaction: async (video, _a, ctx) => {
      if (!ctx.user) return null;
      try {
        const { active } = await ctx.dataSources.comment.myReaction(video.id);
        return active || null;
      } catch {
        return null;
      }
    },
  },

  Playlist: {
    // Index endpoints (myPlaylists / playlistsByOwner) don't hydrate
    // videos — only playlist(id:) does. Default to [] so the
    // non-nullable list field never blows up at execution time.
    videos: (pl) => pl.videos || [],
    // The DB stores "watch-later" with a dash but GraphQL enum names
    // can't contain dashes. Translate at the schema boundary.
    kind: (pl) => {
      const k = pl.kind || "user";
      return k === "watch-later" ? "watch_later" : k;
    },
    collaborators: (pl) => pl.collaborators || [],
  },
};

/**
 * Maps a recommendation read-model row into the Video schema. The
 * recommendation service stores a denormalised projection so we surface
 * what we have without an extra hop to the video service.
 */
function toGraphVideo(stat) {
  return {
    id: stat.videoId,
    title: stat.title || "Untitled",
    description: "",
    creatorId: stat.creatorId,
    creatorUsername: stat.creatorUsername || "",
    tags: stat.tags || [],
    category: stat.category || "general",
    visibility: "public",
    status: "ready",
    hlsManifest: stat.hlsKey ? signCdnUrl(stat.hlsKey) : null,
    thumbnailUrl: stat.thumbnailKey ? cdnUrlForKey(stat.thumbnailKey) : stat.thumbnailUrl,
    hlsKey: stat.hlsKey || null,
    thumbnailKey: stat.thumbnailKey || null,
    durationSeconds: stat.durationSeconds || 0,
    views: stat.views || 0,
    likes: stat.likes || 0,
    dislikes: stat.dislikes || 0,
    isShort: !!stat.isShort,
    featured: !!stat.featured,
    moderation: {
      state: "ok",
      reason: "",
      reportCount: 0,
      by: null,
      at: null,
    },
    createdAt: stat.publishedAt || new Date().toISOString(),
  };
}

// ---------- Admin helpers ----------

function requireAdmin(ctx) {
  if (!ctx.user) throw new Error("Unauthenticated");
  if (ctx.user.role !== "admin") throw new Error("Forbidden: admin only");
}

/**
 * The video service returns counts as `{ status: { ready: 12 }, ... }`
 * but with missing keys when the count is 0. The GraphQL schema declares
 * every key as non-null Int, so we zero-fill the missing buckets here.
 */
function normaliseStats(raw) {
  const fillStatus = (m = {}) => ({
    uploaded: m.uploaded || 0,
    processing: m.processing || 0,
    ready: m.ready || 0,
    failed: m.failed || 0,
  });
  const fillVisibility = (m = {}) => ({
    public: m.public || 0,
    unlisted: m.unlisted || 0,
    private: m.private || 0,
  });
  const fillModeration = (m = {}) => ({
    ok: m.ok || 0,
    flagged: m.flagged || 0,
    removed: m.removed || 0,
  });
  return {
    status: fillStatus(raw.status),
    visibility: fillVisibility(raw.visibility),
    moderation: fillModeration(raw.moderation),
    totals: {
      videos: raw.totals?.videos || 0,
      views: raw.totals?.views || 0,
      likes: raw.totals?.likes || 0,
      shorts: raw.totals?.shorts || 0,
      featured: raw.totals?.featured || 0,
    },
  };
}

// =========================================================
// Premium / Subscription / Payment / Ads resolvers
// =========================================================
const premiumResolvers = {
  Query: {
    // Subscription plans
    plans: (_p, _a, ctx) => ctx.dataSources.subscription.plans().then((r) => r.items || []),
    plan: (_p, { idOrSlug }, ctx) => ctx.dataSources.subscription.plan(idOrSlug),
    myPremiumSubscription: async (_p, _a, ctx) => {
      if (!ctx.user) return { subscription: null, isPremium: false, features: null, plan: null };
      return ctx.dataSources.subscription.mySubscription();
    },
    isPremium: async (_p, _a, ctx) => {
      if (!ctx.user) return false;
      const res = await ctx.dataSources.subscription.checkPremium(ctx.user.sub);
      return res.isPremium || false;
    },

    // Payments
    myTransactions: (_p, args, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.payment.transactions(args);
    },
    myInvoices: async (_p, _a, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const res = await ctx.dataSources.payment.invoices();
      return res.items || [];
    },

    // Ads
    serveAds: async (_p, args, ctx) => {
      // Check if user is premium
      let isPremium = false;
      if (ctx.user) {
        try {
          const check = await ctx.dataSources.subscription.checkPremium(ctx.user.sub);
          isPremium = check.isPremium;
        } catch { }
      }
      const res = await ctx.dataSources.ads.serve({ ...args, isPremium: String(isPremium) });
      return res.ads || [];
    },

    // Feature flags
    featureFlags: async (_p, _a, ctx) => {
      const res = await ctx.dataSources.subscription.featureFlags();
      return res.items || [];
    },

    // Admin — Plans
    adminPlans: async (_p, _a, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      const res = await ctx.dataSources.subscription.adminPlans();
      return res.items || [];
    },
    adminSubscriptions: async (_p, args, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      const res = await ctx.dataSources.subscription.adminSubscriptions(args);
      return res.items || [];
    },

    // Admin — Payments
    adminTransactions: async (_p, args, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.payment.adminTransactions(args);
    },
    adminRevenueStats: async (_p, _a, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.payment.adminStats();
    },

    // Admin — Ads
    adminAds: async (_p, args, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      const res = await ctx.dataSources.ads.adminAds(args);
      return res.items || [];
    },
    adminAdAnalytics: async (_p, { days }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      const raw = await ctx.dataSources.ads.adminAnalytics(days);
      return {
        totals: raw.totals || {},
        daily: (raw.daily || []).map((d) => ({ date: d._id, ...d })),
        topAds: raw.topAds || [],
      };
    },

    // Admin — Feature Flags
    adminFeatureFlags: async (_p, _a, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      const res = await ctx.dataSources.subscription.adminFeatureFlags();
      return res.items || [];
    },

    // Admin — Users
    adminUsers: async (_p, args, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.auth.adminUsers(args);
    },
    adminUser: async (_p, { id }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.auth.adminUser(id);
    },
    adminUserStats: async (_p, _a, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.auth.adminUserStats();
    },
  },

  Mutation: {
    // Premium
    subscribeToPlan: async (_p, { planId, paymentProvider }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.subscription.subscribe({ planId, paymentProvider });
    },
    cancelSubscription: async (_p, { reason }, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const res = await ctx.dataSources.subscription.cancel(reason);
      return res.subscription;
    },
    reactivateSubscription: async (_p, _a, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      const res = await ctx.dataSources.subscription.reactivate();
      return res.subscription;
    },

    // Payments
    createCheckout: async (_p, args, ctx) => {
      if (!ctx.user) throw new Error("Unauthenticated");
      return ctx.dataSources.payment.createCheckout(args);
    },
    refundTransaction: async (_p, args, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      const res = await ctx.dataSources.payment.refund(args);
      return res.transaction;
    },

    // Ads
    trackAdEvent: async (_p, args, ctx) => {
      await ctx.dataSources.ads.trackEvent(args);
      return true;
    },

    // Admin — Plans
    adminCreatePlan: async (_p, { input }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.subscription.adminCreatePlan(input);
    },
    adminUpdatePlan: async (_p, { id, input }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.subscription.adminUpdatePlan(id, input);
    },
    adminDeletePlan: async (_p, { id }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      await ctx.dataSources.subscription.adminDeletePlan(id);
      return true;
    },

    // Admin — Ads
    adminCreateAd: async (_p, { input }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.ads.adminCreateAd(input);
    },
    adminUpdateAd: async (_p, { id, input }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.ads.adminUpdateAd(id, input);
    },
    adminDeleteAd: async (_p, { id }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      await ctx.dataSources.ads.adminDeleteAd(id);
      return true;
    },

    // Admin — Feature Flags
    adminCreateFeatureFlag: async (_p, { input }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.subscription.adminCreateFlag(input);
    },
    adminUpdateFeatureFlag: async (_p, { id, input }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.subscription.adminUpdateFlag(id, input);
    },
    adminDeleteFeatureFlag: async (_p, { id }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      await ctx.dataSources.subscription.adminDeleteFlag(id);
      return true;
    },

    // Admin — Users
    adminUpdateUserRole: async (_p, { id, role }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.auth.adminUpdateRole(id, role);
    },
    adminBlockUser: async (_p, { id, reason }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.auth.adminBlockUser(id, reason);
    },
    adminUnblockUser: async (_p, { id }, ctx) => {
      if (!ctx.user || ctx.user.role !== "admin") throw new Error("Admin only");
      return ctx.dataSources.auth.adminUnblockUser(id);
    },
  },
};

// Merge premium resolvers into main resolvers
resolvers.Query = { ...resolvers.Query, ...premiumResolvers.Query };
resolvers.Mutation = { ...resolvers.Mutation, ...premiumResolvers.Mutation };

// Default-fill features on Plan so null / partial sub-documents never
// break the non-nullable PlanFeatures fields in the schema.
const DEFAULT_FEATURES = {
  noAds: false,
  exclusiveContent: false,
  earlyAccess: false,
  offlineDownload: false,
  higherQuality: false,
  familySharing: false,
  maxFamilyMembers: 0,
  prioritySupport: false,
};

resolvers.Plan = {
  features: (plan) => ({ ...DEFAULT_FEATURES, ...(plan.features || {}) }),
};

resolvers.User = {
  adsEnabled: (user) => !!user.adsEnabled,
};

resolvers.PlanFeatures = {
  noAds: (f) => f.noAds ?? false,
  exclusiveContent: (f) => f.exclusiveContent ?? false,
  earlyAccess: (f) => f.earlyAccess ?? false,
  offlineDownload: (f) => f.offlineDownload ?? false,
  higherQuality: (f) => f.higherQuality ?? false,
  familySharing: (f) => f.familySharing ?? false,
  maxFamilyMembers: (f) => f.maxFamilyMembers ?? 0,
  prioritySupport: (f) => f.prioritySupport ?? false,
};

module.exports = { resolvers };
