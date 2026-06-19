import React, { useEffect, useRef, useState } from "react";
import { gql, useQuery, useMutation } from "@apollo/client";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth";

/**
 * Notification bell + dropdown.
 *
 * Lives in the Topbar. Polls the gateway every 15 s so newly-published
 * notifications surface without a page refresh. Apollo's reactive cache
 * means clicking a row instantly recolours all subscribers to this query.
 *
 * Designed to be progressive — if the user is signed out we render
 * nothing; signed-in users always see at least the bell. The dropdown
 * itself is portal-free (just `position: absolute` under the icon),
 * which keeps the markup simple at the cost of needing a click-outside
 * handler.
 */
const NOTIFICATIONS_QUERY = gql`
  query Notifications {
    notifications {
      id
      type
      title
      body
      link
      read
      createdAt
    }
  }
`;

const MARK_READ = gql`
  mutation MarkRead($id: ID!) {
    markNotificationRead(id: $id) { id read }
  }
`;

const MARK_ALL_READ = gql`
  mutation MarkAll { markAllNotificationsRead }
`;

const ICONS = {
  "upload.received": "📥",
  "upload.ready": "✨",
  "upload.failed": "⚠️",
  "video.published": "🎬",
  "subscriber.new": "🔔",
  "comment.reply": "💬",
};

export default function NotificationBell() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  const { data, refetch, client } = useQuery(NOTIFICATIONS_QUERY, {
    skip: !user,
    pollInterval: 15000,
    fetchPolicy: "cache-and-network",
    notifyOnNetworkStatusChange: false,
  });

  const [markRead] = useMutation(MARK_READ, {
    optimisticResponse: ({ id }) => ({
      markNotificationRead: { __typename: "Notification", id, read: true },
    }),
  });

  const [markAll] = useMutation(MARK_ALL_READ, {
    onCompleted: () => {
      // Patch every cached notification to read=true so the unread
      // counter and row colours update in one frame, no refetch.
      const cached = client.readQuery({ query: NOTIFICATIONS_QUERY });
      if (cached?.notifications) {
        client.writeQuery({
          query: NOTIFICATIONS_QUERY,
          data: {
            notifications: cached.notifications.map((n) => ({ ...n, read: true })),
          },
        });
      }
    },
  });

  // Close dropdown on outside click.
  useEffect(() => {
    if (!open) return;
    function onDoc(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  if (!user) return null;

  const items = data?.notifications || [];
  const unread = items.filter((n) => !n.read).length;

  function handleClick(n) {
    if (!n.read) markRead({ variables: { id: n.id } }).catch(() => {});
    setOpen(false);
    if (n.link) nav(n.link);
  }

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        className="notif-bell"
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
        onClick={() => {
          // Force a fresh fetch when opening so the count is accurate.
          if (!open) refetch().catch(() => {});
          setOpen((o) => !o);
        }}
      >
        <span className="notif-icon">🔔</span>
        {unread > 0 && (
          <span className="notif-badge">{unread > 99 ? "99+" : unread}</span>
        )}
      </button>

      {open && (
        <div className="notif-panel" role="menu">
          <header className="notif-header">
            <strong>Notifications</strong>
            {items.some((n) => !n.read) && (
              <button
                className="notif-link-btn"
                onClick={() => markAll().catch(() => {})}
              >
                Mark all read
              </button>
            )}
          </header>

          {items.length === 0 ? (
            <div className="notif-empty">You're all caught up 🎉</div>
          ) : (
            <ul className="notif-list">
              {items.slice(0, 25).map((n) => (
                <li
                  key={n.id}
                  className={`notif-row ${n.read ? "" : "notif-row-unread"}`}
                  onClick={() => handleClick(n)}
                >
                  <span className="notif-emoji">{ICONS[n.type] || "🔔"}</span>
                  <div className="notif-body-col">
                    <div className="notif-title">{n.title}</div>
                    {n.body && <div className="notif-body">{n.body}</div>}
                    <div className="notif-time">{timeAgo(n.createdAt)}</div>
                  </div>
                  {!n.read && <span className="notif-dot" aria-label="unread" />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function timeAgo(iso) {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
