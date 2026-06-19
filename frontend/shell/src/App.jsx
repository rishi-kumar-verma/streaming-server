import React, { Suspense, lazy, useState, useCallback, useEffect } from "react";
import { Routes, Route, NavLink, Navigate, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "./auth";
import HomePage from "./pages/HomePage";
import WatchPage from "./pages/WatchPage";
import AdminPage from "./pages/AdminPage";
import AdminLoginPage from "./pages/AdminLoginPage";
import MyVideosPage from "./pages/MyVideosPage";
import ProfilePage from "./pages/ProfilePage";
import EditProfilePage from "./pages/EditProfilePage";
import ShortsPage from "./pages/ShortsPage";
import SearchResultsPage from "./pages/SearchResultsPage";
import CreateChannelPage from "./pages/CreateChannelPage";
import PlaylistsPage from "./pages/PlaylistsPage";
import PlaylistPage from "./pages/PlaylistPage";
import SubscriptionsPage from "./pages/SubscriptionsPage";
import PremiumPage from "./pages/PremiumPage";
import NotificationBell from "./components/NotificationBell";
import Sidebar from "./components/Sidebar";
import VoiceSearchOverlay from "./components/VoiceSearchOverlay";

// ---------------------------------------------------------------------
// Microfrontends are loaded lazily via Module Federation. The remote
// entry URL is configured in `vite.config.js`.
// ---------------------------------------------------------------------
const AuthMF = lazy(() => import("mf_auth/AuthApp"));
const UploadMF = lazy(() => import("mf_video_upload/UploadApp"));
const RecommendationsMF = lazy(() => import("mf_recommendations/Recommendations"));

const SIDEBAR_KEY = "streamly.sidebar.collapsed";

/**
 * Route guard that only renders its children when the signed-in user
 * has `role === "admin"`. Otherwise it bounces to /admin/login with a
 * `?next=<original-path>` query param so the login page can return us
 * to where we tried to go.
 */
function RequireAdmin({ children }) {
  const { user } = useAuth();
  const loc = useLocation();
  if (!user || user.role !== "admin") {
    const next = encodeURIComponent(loc.pathname + loc.search);
    return <Navigate to={`/admin/login?next=${next}`} replace />;
  }
  return children;
}

function Topbar({ onToggleSidebar }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [voiceOpen, setVoiceOpen] = useState(false);

  // The mic button is enabled only when the browser actually has a
  // SpeechRecognition implementation. We probe it here (not in a
  // useEffect) so the initial render already reflects support.
  const voiceSupported =
    typeof window !== "undefined" &&
    !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  function goSearch(query) {
    const v = (query || "").trim();
    if (!v) return;
    setQ(v);
    nav(`/search?q=${encodeURIComponent(v)}`);
  }

  function submitSearch(e) {
    e.preventDefault();
    goSearch(q);
  }

  const initial = (user?.username || "?")[0].toUpperCase();

  return (
    <header className="topbar">
      {/* Left cluster: hamburger + brand */}
      <div className="topbar-left">
        <button
          className="icon-btn"
          aria-label="Toggle navigation"
          onClick={onToggleSidebar}
        >
          ☰
        </button>
        <NavLink to="/" className="logo" aria-label="Streamly home">
          <span className="logo-mark" aria-hidden="true">▶</span>
          <span className="logo-text">Stream<span>ly</span></span>
        </NavLink>
      </div>

      {/* Centre cluster: pill search + voice search */}
      <form className="topbar-search" onSubmit={submitSearch} role="search">
        <input
          type="search"
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search videos and creators"
        />
        <button type="submit" className="search-submit" aria-label="Search">
          🔍
        </button>
        <button
          type="button"
          className="icon-btn mic-btn"
          aria-label={
            voiceSupported
              ? "Search with your voice"
              : "Voice search is not supported in this browser"
          }
          title={voiceSupported ? "Voice search" : "Voice search not supported"}
          disabled={!voiceSupported}
          onClick={() => setVoiceOpen(true)}
        >
          🎙️
        </button>
      </form>

      <VoiceSearchOverlay
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        onSubmit={(text) => {
          setVoiceOpen(false);
          goSearch(text);
        }}
      />

      {/* Right cluster: create/upload, bell, account */}
      <div className="topbar-right">
        {/* Mobile-only search icon — visible when the pill search bar is hidden */}
        <button
          className="icon-btn mobile-search-btn"
          aria-label="Search"
          onClick={() => {
            const query = prompt("Search videos…");
            if (query?.trim()) goSearch(query.trim());
          }}
        >
          🔍
        </button>
        {user && (user.role === "creator" || user.role === "admin") ? (
          <button
            className="btn btn-ghost"
            onClick={() => nav("/upload")}
            title="Upload a video"
          >
            <span aria-hidden="true">＋</span> Create
          </button>
        ) : user ? (
          // Consumer — invite them to create a channel so they can upload.
          <button
            className="btn btn-ghost"
            onClick={() => nav("/me/create-channel")}
            title="Create your channel to start uploading"
          >
            <span aria-hidden="true">＋</span> Create channel
          </button>
        ) : null}
        {user ? (
          <>
            <NotificationBell />
            <NavLink
              to="/me"
              className="avatar-link"
              title={`@${user.username} — my profile`}
              aria-label={`Open profile of ${user.username}`}
            >
              <span className="avatar-circle">{initial}</span>
            </NavLink>
            <button className="btn btn-ghost" onClick={logout} title="Sign out">
              Sign out
            </button>
          </>
        ) : (
          <button
            className="btn btn-signin"
            onClick={() => nav("/auth")}
          >
            <span aria-hidden="true">👤</span> Sign in
          </button>
        )}
      </div>
    </header>
  );
}

export default function App() {
  // Sidebar collapse state — persisted across reloads.
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });

  // Mobile drawer state — opens as an overlay on small screens.
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  // Auto-close the mobile drawer on navigation.
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const toggleSidebar = useCallback(() => {
    // On mobile, toggle the overlay drawer instead of the collapse.
    if (window.innerWidth <= 760) {
      setMobileOpen((o) => !o);
    } else {
      setCollapsed((c) => {
        const next = !c;
        try {
          localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0");
        } catch {
          // ignore — private mode etc.
        }
        return next;
      });
    }
  }, []);

  return (
    <div className={`app ${collapsed ? "is-sidebar-collapsed" : ""}`}>
      <Topbar onToggleSidebar={toggleSidebar} />
      <Sidebar collapsed={collapsed} mobileOpen={mobileOpen} onMobileClose={() => setMobileOpen(false)} />

      {/* Mobile bottom nav bar */}
      <MobileBottomNav />

      <main className="main">
        <Suspense fallback={<div className="empty">Loading…</div>}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/watch/:id" element={<WatchPage />} />
            <Route path="/shorts" element={<ShortsPage />} />
            <Route path="/shorts/:id" element={<ShortsPage />} />
            <Route path="/search" element={<SearchResultsPage />} />
            <Route path="/auth" element={<AuthMF />} />
            <Route path="/upload" element={<UploadMF />} />
            <Route
              path="/trending"
              element={<RecommendationsMF mode="trending" />}
            />
            <Route
              path="/subscriptions"
              element={<SubscriptionsPage />}
            />
            <Route path="/me" element={<ProfilePage ownView />} />
            <Route path="/me/edit" element={<EditProfilePage />} />
            <Route path="/me/videos" element={<MyVideosPage />} />
            <Route path="/me/playlists" element={<PlaylistsPage />} />
            <Route path="/me/create-channel" element={<CreateChannelPage />} />
            <Route path="/playlist/:id" element={<PlaylistPage />} />
            <Route path="/channel/:id" element={<ProfilePage />} />
            <Route path="/premium" element={<PremiumPage />} />
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route
              path="/admin"
              element={
                <RequireAdmin>
                  <AdminPage />
                </RequireAdmin>
              }
            />
            <Route path="*" element={<div className="empty">404 — Not found</div>} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

/* ---------------------------------------------------------------
   Mobile bottom navigation bar — visible only on ≤760px.
   Mirrors the YouTube mobile app: 5 tabs at the bottom.
   --------------------------------------------------------------- */
const MOBILE_TABS = [
  { to: "/", label: "Home", icon: "🏠", end: true },
  { to: "/shorts", label: "Shorts", icon: "🎬" },
  { to: "/subscriptions", label: "Subs", icon: "📺" },
  { to: "/trending", label: "Trending", icon: "🔥" },
  { to: "/me", label: "You", icon: "👤" },
];

function MobileBottomNav() {
  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      {MOBILE_TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) =>
            `mobile-nav-item ${isActive ? "is-active" : ""}`
          }
        >
          <span className="mobile-nav-icon">{t.icon}</span>
          <span className="mobile-nav-label">{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
