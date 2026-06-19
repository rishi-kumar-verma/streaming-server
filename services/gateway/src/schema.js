/**
 * GraphQL schema for the streaming platform. Per-field `complexity`
 * extensions are read by `graphql-query-complexity` to compute a cost
 * estimate at validation time. Fields that can return many rows have a
 * higher base cost and a multiplier on `limit`.
 */
const typeDefs = /* GraphQL */ `
  scalar DateTime

  enum Role {
    user
    creator
    admin
  }

  enum VideoStatus {
    uploaded
    processing
    ready
    failed
  }

  enum Visibility {
    public
    unlisted
    private
  }

  type User {
    id: ID!
    email: String
    username: String!
    role: Role!
    avatarUrl: String
    bio: String
    subscriptions: [ID!]!
    createdAt: DateTime!

    # ---------- Channel ----------
    # Populated once the user calls createChannel. While these are
    # empty strings / null the user is still in consumer-only mode and
    # the upload routes will refuse their requests.
    channelName: String
    channelBanner: String
    channelCreatedAt: DateTime
    hasChannel: Boolean!

    # ---------- Monetisation ----------
    # When true, ads are served on this creator's videos. Creators
    # opt-in from their profile settings.
    adsEnabled: Boolean!
  }

  type Video {
    id: ID!
    title: String!
    description: String!
    creatorId: ID!
    creatorUsername: String!
    tags: [String!]!
    category: String!
    visibility: Visibility!
    status: VideoStatus!
    hlsManifest: String
    thumbnailUrl: String
    hlsKey: String
    thumbnailKey: String
    durationSeconds: Int!
    views: Int!
    likes: Int!
    dislikes: Int!
    # True when the video is part of the vertical Shorts feed.
    # Auto-set when durationSeconds ≤ 60 or the creator opts in at
    # upload time.
    isShort: Boolean!
    # Admin curation
    featured: Boolean!
    moderation: ModerationInfo!
    createdAt: DateTime!

    # Resolved across services
    comments(limit: Int = 20): [Comment!]!

    # The viewer's current reaction on this video, if any.
    # Resolved per-request from the engagement service; requires auth.
    myReaction: Reaction
  }

  type VideoFeed {
    items: [Video!]!
    nextCursor: String
  }

  type Comment {
    id: ID!
    videoId: ID!
    userId: ID!
    username: String!
    content: String!
    parentId: ID
    likes: Int!
    createdAt: DateTime!
  }

  type Notification {
    id: ID!
    userId: ID!
    type: String!
    title: String
    body: String
    link: String
    read: Boolean!
    createdAt: DateTime!
  }

  type AuthPayload {
    token: String!
    user: User!
  }

  type SubscribeResult {
    subscribed: Boolean!
    subscriptions: [ID!]!
  }

  enum Reaction {
    like
    dislike
  }

  type LikePayload {
    liked: Boolean!
    count: Int!
  }

  type ReactionPayload {
    # The viewer's reaction after the operation (null = cleared).
    active: Reaction
    likeCount: Int!
    dislikeCount: Int!
  }

  # ---------- Admin moderation ----------
  enum ModerationState {
    ok
    flagged
    removed
  }

  type ModerationInfo {
    state: ModerationState!
    reason: String!
    reportCount: Int!
    by: ID
    at: DateTime
  }

  type AdminStats {
    # Map of status (uploaded/processing/ready/failed) → count
    status: AdminStatusCounts!
    # Map of visibility (public/unlisted/private) → count
    visibility: AdminVisibilityCounts!
    # Map of moderation state (ok/flagged/removed) → count
    moderation: AdminModerationCounts!
    totals: AdminTotals!
  }

  type AdminStatusCounts {
    uploaded: Int!
    processing: Int!
    ready: Int!
    failed: Int!
  }

  type AdminVisibilityCounts {
    public: Int!
    unlisted: Int!
    private: Int!
  }

  type AdminModerationCounts {
    ok: Int!
    flagged: Int!
    removed: Int!
  }

  type AdminTotals {
    videos: Int!
    views: Int!
    likes: Int!
    shorts: Int!
    featured: Int!
  }

  input AdminVideoFilter {
    state: ModerationState
    status: VideoStatus
    visibility: Visibility
    q: String
    limit: Int
    cursor: String
  }

  # =========================================================
  # Playlists
  # =========================================================
  enum PlaylistKind {
    user
    watch_later
  }

  enum CollaboratorRole {
    editor
    contributor
  }

  type PlaylistCollaborator {
    userId: ID!
    username: String!
    role: CollaboratorRole!
    addedAt: DateTime!
  }

  type Playlist {
    id: ID!
    title: String!
    description: String!
    ownerId: ID!
    ownerUsername: String!
    videoIds: [ID!]!
    videoCount: Int!
    visibility: Visibility!
    thumbnailUrl: String
    createdAt: DateTime!
    updatedAt: DateTime!

    # System vs user-created. Watch Later is the only system playlist
    # today; it gets special UI treatment (pinned, can't be deleted).
    kind: PlaylistKind!

    # Empty for solo playlists, populated for collaborative ones.
    collaborators: [PlaylistCollaborator!]!

    # Hydrated videos in playlist order. Only populated by the single-
    # playlist query (playlist(id:)) — the index queries return an
    # empty array to keep the payload small.
    videos: [Video!]!
  }

  input CreatePlaylistInput {
    title: String!
    description: String
    visibility: Visibility
    videoIds: [ID!]
  }

  input UpdatePlaylistInput {
    title: String
    description: String
    visibility: Visibility
    # Full reorder — set must match existing membership.
    videoIds: [ID!]
  }

  input AddCollaboratorInput {
    userId: ID!
    role: CollaboratorRole
  }

  # =========================================================
  # Queries
  # =========================================================
  type Query {
    me: User
    user(id: ID!): User

    video(id: ID!): Video
    videos(limit: Int = 20, cursor: String): VideoFeed!
      @complexity(value: 5, multipliers: ["limit"])

    # Vertical Shorts feed — paginated newest-first. Disjoint from
    # the regular videos feed; a Video appears in exactly one of the
    # two surfaces depending on its isShort flag.
    shorts(limit: Int = 10, cursor: String): VideoFeed!
      @complexity(value: 5, multipliers: ["limit"])

    # Full-catalog search across title / description / tags / creator.
    # Returns a normal VideoFeed so the client can reuse the same grid
    # / card components. Empty q returns an empty page (we never want
    # search to accidentally render the entire catalog).
    searchVideos(q: String!, limit: Int = 20, cursor: String): VideoFeed!
      @complexity(value: 8, multipliers: ["limit"])

    # All videos uploaded by a given creator (any status).
    videosByCreator(creatorId: ID!, limit: Int = 50): [Video!]!
      @complexity(value: 5, multipliers: ["limit"])

    # Convenience: same as videosByCreator(creatorId: <my id>) — but
    # also includes private + processing videos that public callers
    # wouldn't see. Requires auth.
    myVideos(limit: Int = 50): [Video!]!
      @complexity(value: 5, multipliers: ["limit"])

    trending(limit: Int = 20): [Video!]!
      @complexity(value: 5, multipliers: ["limit"])
    personalized(limit: Int = 20): [Video!]!
      @complexity(value: 5, multipliers: ["limit"])

    # Videos from creators the caller has subscribed to, newest first.
    # Requires auth — returns empty feed for unauthenticated callers.
    subscriptionFeed(limit: Int = 20, cursor: String): VideoFeed!
      @complexity(value: 5, multipliers: ["limit"])

    comments(videoId: ID!, limit: Int = 50): [Comment!]!
      @complexity(value: 2, multipliers: ["limit"])

    notifications: [Notification!]!

    # ---------- Playlists ----------
    # Single playlist (with hydrated videos in order). Returns null
    # if the playlist is private and the caller isn't the owner.
    playlist(id: ID!): Playlist

    # Every playlist the caller owns (any visibility). Requires auth.
    myPlaylists: [Playlist!]!

    # Public + unlisted playlists for a creator (private ones are
    # filtered out at the source).
    playlistsByOwner(ownerId: ID!, limit: Int = 50): [Playlist!]!
      @complexity(value: 4, multipliers: ["limit"])

    # ---------- Admin queries (role=admin) ----------
    adminVideos(filter: AdminVideoFilter): VideoFeed!
      @complexity(value: 10, multipliers: ["filter.limit"])
    adminStats: AdminStats!
  }

  # =========================================================
  # Mutations
  # =========================================================
  input RegisterInput {
    email: String!
    username: String!
    password: String!
    role: Role
  }
  input LoginInput {
    email: String!
    password: String!
  }
  input CreateCommentInput {
    videoId: ID!
    content: String!
    parentId: ID
  }

  input PresignUploadInput {
    filename: String!
    contentType: String!
    sizeBytes: Float
  }

  type PresignedUpload {
    url: String!
    key: String!
    expiresIn: Int!
  }

  input CreateVideoInput {
    s3Key: String!
    title: String!
    description: String
    tags: [String!]
    category: String
    visibility: Visibility
    # Creator opt-in flag. When true the video is filed under the
    # Shorts feed regardless of duration. When false the consumer
    # auto-detects based on durationSeconds.
    isShort: Boolean
  }

  input UpdateVideoInput {
    title: String
    description: String
    tags: [String!]
    category: String
    visibility: Visibility
    isShort: Boolean
  }

  input UpdateProfileInput {
    username: String
    bio: String
    avatarUrl: String
    adsEnabled: Boolean
    currentPassword: String
    password: String
  }

  # Channel creation also promotes the caller's role from "user" →
  # "creator" so they can start uploading immediately. Subsequent
  # calls are treated as a channel-edit (idempotent).
  input CreateChannelInput {
    channelName: String!
    bio: String
    channelBanner: String
    avatarUrl: String
  }

  type Mutation {
    register(input: RegisterInput!): AuthPayload!
    login(input: LoginInput!): AuthPayload!

    updateProfile(input: UpdateProfileInput!): AuthPayload!

    # Create-or-update the caller's channel. First call promotes the
    # user to "creator" so the new JWT in the response lets them hit
    # the upload endpoints immediately.
    createChannel(input: CreateChannelInput!): AuthPayload!

    subscribe(creatorId: ID!): SubscribeResult!

    presignUpload(input: PresignUploadInput!): PresignedUpload!
    createVideo(input: CreateVideoInput!): Video!
    updateVideo(id: ID!, input: UpdateVideoInput!): Video!
    deleteVideo(id: ID!): Boolean!

    createComment(input: CreateCommentInput!): Comment!
    deleteComment(id: ID!): Boolean!

    # Like / dislike are mutually exclusive per user per video.
    # Posting the same kind twice clears the reaction.
    toggleReaction(videoId: ID!, kind: Reaction!): ReactionPayload!

    # Legacy: equivalent to toggleReaction(kind: like). Kept for
    # back-compat with older clients.
    toggleLike(videoId: ID!): LikePayload!

    recordView(videoId: ID!): Int!
    markNotificationRead(id: ID!): Notification!
    markAllNotificationsRead: Int!

    # ---------- Playlists ----------
    createPlaylist(input: CreatePlaylistInput!): Playlist!
    updatePlaylist(id: ID!, input: UpdatePlaylistInput!): Playlist!
    deletePlaylist(id: ID!): Boolean!
    addToPlaylist(playlistId: ID!, videoId: ID!): Playlist!
    removeFromPlaylist(playlistId: ID!, videoId: ID!): Playlist!

    # Collaborators — only the owner can add or remove others.
    # A collaborator can also call removeCollaborator with their own
    # userId to leave the playlist.
    addCollaborator(playlistId: ID!, input: AddCollaboratorInput!): Playlist!
    removeCollaborator(playlistId: ID!, userId: ID!): Playlist!

    # ---------- Admin mutations (role=admin) ----------
    adminTakedownVideo(id: ID!, reason: String!): Video!
    adminRestoreVideo(id: ID!, republish: Boolean): Video!
    adminFeatureVideo(id: ID!, featured: Boolean!): Video!
    adminFlagVideo(id: ID!, reason: String!): Video!
  }

  # =========================================================
  # Premium / Subscription System
  # =========================================================

  # =========================================================
  # Admin User Management
  # =========================================================
  type AdminUser {
    id: ID!
    email: String!
    username: String!
    role: String!
    avatarUrl: String
    bio: String
    blocked: Boolean!
    blockedAt: DateTime
    blockedReason: String
    hasChannel: Boolean!
    channelName: String
    subscriptions: [ID!]!
    createdAt: DateTime!
  }

  type AdminUserList {
    items: [AdminUser!]!
    total: Int!
    page: Int!
    totalPages: Int!
  }

  type AdminUserStats {
    total: Int!
    users: Int!
    creators: Int!
    admins: Int!
    blocked: Int!
  }

  type PlanFeatures {
    noAds: Boolean!
    exclusiveContent: Boolean!
    earlyAccess: Boolean!
    offlineDownload: Boolean!
    higherQuality: Boolean!
    familySharing: Boolean!
    maxFamilyMembers: Int!
    prioritySupport: Boolean!
  }

  type Plan {
    id: ID!
    name: String!
    slug: String!
    description: String!
    badge: String!
    priceInCents: Int!
    currency: String!
    interval: String!
    intervalCount: Int!
    trialDays: Int!
    features: PlanFeatures!
    active: Boolean!
    sortOrder: Int!
    highlighted: Boolean!
    stripeProductId: String
    stripePriceId: String
    razorpayPlanId: String
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  enum SubscriptionStatus {
    trial
    active
    past_due
    cancelled
    expired
    paused
  }

  type PremiumSubscription {
    id: ID!
    userId: ID!
    planId: ID!
    status: SubscriptionStatus!
    startDate: DateTime!
    endDate: DateTime!
    trialEnd: DateTime
    cancelledAt: DateTime
    autoRenew: Boolean!
    gracePeriodEnd: DateTime
    renewalAttempts: Int!
    paymentProvider: String!
    cancelReason: String
    isActive: Boolean!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type MySubscriptionResult {
    subscription: PremiumSubscription
    isPremium: Boolean!
    features: PlanFeatures
    plan: Plan
  }

  # =========================================================
  # Payments
  # =========================================================
  type PaymentMethod {
    type: String
    last4: String
    brand: String
    wallet: String
  }

  type Transaction {
    id: ID!
    userId: ID!
    subscriptionId: String
    planId: String
    amount: Int!
    currency: String!
    provider: String!
    status: String!
    type: String!
    externalId: String
    receiptUrl: String
    paymentMethod: PaymentMethod
    refundAmount: Int
    refundReason: String
    refundedAt: DateTime
    description: String
    failureReason: String
    createdAt: DateTime!
  }

  type TransactionList {
    items: [Transaction!]!
    total: Int!
    page: Int!
  }

  type PaymentInvoice {
    id: ID!
    invoiceNumber: String!
    status: String!
    total: Int!
    currency: String!
    paidAt: DateTime
    pdfUrl: String
    createdAt: DateTime!
  }

  type CheckoutResult {
    sessionId: String
    url: String
    transactionId: String
    status: String
    mode: String
  }

  type RevenueStats {
    revenue: RevenueTotals!
    refunds: RevenueTotals!
    recentTransactions: [Transaction!]!
  }

  type RevenueTotals {
    total: Int!
    count: Int!
  }

  # =========================================================
  # Ads
  # =========================================================
  type AdTargeting {
    geos: [String!]!
    devices: [String!]!
    categories: [String!]!
    excludePremium: Boolean!
  }

  type AdMetrics {
    impressions: Int!
    clicks: Int!
    completions: Int!
    skips: Int!
    revenue: Int!
  }

  type Ad {
    id: ID!
    title: String!
    advertiser: String!
    type: String!
    mediaUrl: String!
    thumbnailUrl: String
    clickUrl: String
    ctaText: String!
    skippable: Boolean!
    skipAfterSeconds: Int!
    durationSeconds: Int!
    position: String!
    maxImpressions: Int!
    maxImpressionsPerUser: Int!
    startDate: DateTime
    endDate: DateTime
    priority: Int!
    weight: Int!
    targeting: AdTargeting!
    abTestGroup: String
    active: Boolean!
    metrics: AdMetrics!
    ctr: Float
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type ServedAd {
    id: ID!
    type: String!
    mediaUrl: String!
    thumbnailUrl: String
    clickUrl: String
    ctaText: String!
    skippable: Boolean!
    skipAfterSeconds: Int!
    durationSeconds: Int!
    position: String!
    advertiser: String!
    title: String!
  }

  type AdAnalytics {
    totals: AdAnalyticsTotals!
    daily: [AdDailyMetric!]!
    topAds: [Ad!]!
  }

  type AdAnalyticsTotals {
    totalImpressions: Int!
    totalClicks: Int!
    totalCompletions: Int!
    totalSkips: Int!
    totalRevenue: Int!
  }

  type AdDailyMetric {
    date: String!
    impressions: Int!
    clicks: Int!
    completions: Int!
  }

  # =========================================================
  # Feature Flags
  # =========================================================
  type FeatureFlag {
    id: ID!
    key: String!
    name: String!
    description: String!
    enabled: Boolean!
    rules: [FeatureFlagRule!]!
    category: String!
    createdAt: DateTime!
  }

  type FeatureFlagRule {
    target: String!
    percentage: Int!
    userIds: [String!]!
    value: Boolean
  }

  # =========================================================
  # Extended Queries & Mutations
  # =========================================================
  extend type Query {
    # Premium / Subscriptions
    plans: [Plan!]!
    plan(idOrSlug: String!): Plan
    myPremiumSubscription: MySubscriptionResult!
    isPremium: Boolean!

    # Payments
    myTransactions(page: Int, limit: Int): TransactionList!
    myInvoices: [PaymentInvoice!]!

    # Ads (for the player)
    serveAds(position: String, videoCategory: String, geo: String, device: String): [ServedAd!]!

    # Feature flags
    featureFlags: [FeatureFlag!]!

    # Admin — Premium
    adminPlans: [Plan!]!
    adminSubscriptions(status: String, page: Int, limit: Int): [PremiumSubscription!]!

    # Admin — Payments
    adminTransactions(status: String, provider: String, page: Int, limit: Int): TransactionList!
    adminRevenueStats: RevenueStats!

    # Admin — Ads
    adminAds(active: Boolean, type: String, page: Int, limit: Int): [Ad!]!
    adminAdAnalytics(days: Int): AdAnalytics!

    # Admin — Feature Flags
    adminFeatureFlags: [FeatureFlag!]!

    # Admin — Users
    adminUsers(q: String, role: String, blocked: Boolean, page: Int, limit: Int): AdminUserList!
    adminUser(id: ID!): AdminUser
    adminUserStats: AdminUserStats!
  }

  extend type Mutation {
    # Premium
    subscribeToPlan(planId: ID!, paymentProvider: String): MySubscriptionResult!
    cancelSubscription(reason: String): PremiumSubscription!
    reactivateSubscription: PremiumSubscription!

    # Payments
    createCheckout(planId: ID!, planName: String, amount: Int!, currency: String): CheckoutResult!
    refundTransaction(transactionId: ID!, reason: String, amount: Int): Transaction!

    # Ads
    trackAdEvent(adId: ID!, type: String!, videoId: String, device: String, geo: String): Boolean!

    # Admin — Plans
    adminCreatePlan(input: CreatePlanInput!): Plan!
    adminUpdatePlan(id: ID!, input: UpdatePlanInput!): Plan!
    adminDeletePlan(id: ID!): Boolean!

    # Admin — Ads
    adminCreateAd(input: CreateAdInput!): Ad!
    adminUpdateAd(id: ID!, input: UpdateAdInput!): Ad!
    adminDeleteAd(id: ID!): Boolean!

    # Admin — Feature Flags
    adminCreateFeatureFlag(input: CreateFeatureFlagInput!): FeatureFlag!
    adminUpdateFeatureFlag(id: ID!, input: UpdateFeatureFlagInput!): FeatureFlag!
    adminDeleteFeatureFlag(id: ID!): Boolean!

    # Admin — Users
    adminUpdateUserRole(id: ID!, role: String!): AdminUser!
    adminBlockUser(id: ID!, reason: String): AdminUser!
    adminUnblockUser(id: ID!): AdminUser!
  }

  input CreatePlanInput {
    name: String!
    slug: String!
    description: String
    badge: String
    priceInCents: Int!
    currency: String
    interval: String!
    intervalCount: Int
    trialDays: Int
    features: PlanFeaturesInput
    active: Boolean
    sortOrder: Int
    highlighted: Boolean
  }

  input UpdatePlanInput {
    name: String
    description: String
    badge: String
    priceInCents: Int
    currency: String
    interval: String
    trialDays: Int
    features: PlanFeaturesInput
    active: Boolean
    sortOrder: Int
    highlighted: Boolean
  }

  input PlanFeaturesInput {
    noAds: Boolean
    exclusiveContent: Boolean
    earlyAccess: Boolean
    offlineDownload: Boolean
    higherQuality: Boolean
    familySharing: Boolean
    maxFamilyMembers: Int
    prioritySupport: Boolean
  }

  input CreateAdInput {
    title: String!
    advertiser: String!
    type: String!
    mediaUrl: String!
    thumbnailUrl: String
    clickUrl: String
    ctaText: String
    skippable: Boolean
    skipAfterSeconds: Int
    durationSeconds: Int
    position: String
    maxImpressions: Int
    maxImpressionsPerUser: Int
    startDate: DateTime
    endDate: DateTime
    priority: Int
    weight: Int
    targeting: AdTargetingInput
    active: Boolean
  }

  input UpdateAdInput {
    title: String
    advertiser: String
    type: String
    mediaUrl: String
    clickUrl: String
    ctaText: String
    skippable: Boolean
    skipAfterSeconds: Int
    durationSeconds: Int
    position: String
    active: Boolean
    targeting: AdTargetingInput
  }

  input AdTargetingInput {
    geos: [String!]
    devices: [String!]
    categories: [String!]
    excludePremium: Boolean
  }

  input CreateFeatureFlagInput {
    key: String!
    name: String!
    description: String
    enabled: Boolean
    category: String
  }

  input UpdateFeatureFlagInput {
    name: String
    description: String
    enabled: Boolean
    category: String
  }

  # Custom directive used by graphql-query-complexity. It is registered as
  # a no-op via the field extensions API in resolvers.js.
  directive @complexity(
    value: Int!
    multipliers: [String!]
  ) on FIELD_DEFINITION
`;

module.exports = { typeDefs };
