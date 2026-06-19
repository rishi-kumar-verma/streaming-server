import React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../auth";

/**
 * YouTube-style left navigation.
 *
 * Two visual modes driven by the `collapsed` prop:
 *
 *   expanded  — full 240px column with icon + label rows, grouped
 *               into "primary" + "you" sections.
 *   collapsed — 72px rail of icon-stacks with a tiny caption under
 *               each icon. Used when the user clicks the hamburger
 *               in the Topbar, mirroring youtube.com behaviour.
 *
 * The collapsed state is owned by the parent (App) and persisted in
 * localStorage so it survives page reloads.
 */
const PRIMARY = [
  { to: "/", label: "Home", icon: "🏠", end: true },
  { to: "/shorts", label: "Shorts", icon: "🎬" },
  { to: "/subscriptions", label: "Subscriptions", icon: "📺" },
  { to: "/trending", label: "Trending", icon: "🔥" },
  { to: "/premium", label: "Premium", icon: "⭐" },
];

// "You" section — only meaningful when signed in.
const ME = [
  { to: "/me", label: "Your channel", icon: "👤" },
  { to: "/me/videos", label: "Your videos", icon: "📂", creatorOnly: true },
  { to: "/me/playlists", label: "Your playlists", icon: "🎞️" },
  { to: "/me/edit", label: "Settings", icon: "⚙️" },
];

export default function Sidebar({ collapsed, mobileOpen, onMobileClose }) {
  const { user } = useAuth();
  const isCreator = user?.role === "creator" || user?.role === "admin";
  const isAdmin = user?.role === "admin";
  const needsChannel = !!user && !isCreator;
  const location = useLocation();

  // For the rail variant we still want to highlight the active route
  // — the underlying NavLink handles that with `aria-current`, but we
  // explicitly tag it for screen readers too.
  void location;

  return (
    <>
      {/* Mobile overlay backdrop */}
      {mobileOpen && (
        <div className="sidebar-backdrop" onClick={onMobileClose} />
      )}
      <aside className={`sidebar ${collapsed ? "is-rail" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}>
      <nav className="sidebar-section">
        {PRIMARY.map((item) => (
          <SidebarLink key={item.to} {...item} collapsed={collapsed} />
        ))}
      </nav>

      {!collapsed && <div className="sidebar-divider" />}

      {/* "You" group — auth-only links */}
      {user && (
        <nav className="sidebar-section">
          {!collapsed && <h4 className="sidebar-heading">You ›</h4>}
          {ME.filter((m) => !m.creatorOnly || isCreator).map((item) => (
            <SidebarLink key={item.to} {...item} collapsed={collapsed} />
          ))}
          {isCreator && (
            <SidebarLink to="/upload" label="Upload" icon="⬆️" collapsed={collapsed} />
          )}
          {needsChannel && (
            <SidebarLink
              to="/me/create-channel"
              label="Create channel"
              icon="✨"
              collapsed={collapsed}
            />
          )}
        </nav>
      )}

      {!user && (
        <nav className="sidebar-section">
          <SidebarLink to="/auth" label="Sign in" icon="🔑" collapsed={collapsed} />
        </nav>
      )}

      {isAdmin && (
        <>
          {!collapsed && <div className="sidebar-divider" />}
          <nav className="sidebar-section">
            <SidebarLink to="/admin" label="Admin" icon="🛡️" collapsed={collapsed} />
          </nav>
        </>
      )}

      {!collapsed && (
        <footer className="sidebar-footer">
          <div>Streamly © 2026</div>
          <div>Built with Module Federation</div>
          <div style={{ marginTop: 10 }}>
            <NavLink
              to="/admin/login"
              className="sidebar-footer-link"
              title="Admin sign-in"
            >
              🛡️ Admin
            </NavLink>
          </div>
        </footer>
      )}
    </aside>
    </>
  );
}

function SidebarLink({ to, label, icon, end, collapsed }) {
  return (
    <NavLink
      to={to}
      end={end}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        `sidebar-link ${collapsed ? "is-rail" : ""} ${isActive ? "is-active" : ""}`
      }
    >
      <span className="sidebar-link-icon" aria-hidden="true">{icon}</span>
      <span className="sidebar-link-label">{label}</span>
    </NavLink>
  );
}
