import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

/**
 * Tiny auth store shared across microfrontends. Microfrontends import
 * `useAuth` via the shell — module federation deduplicates React so
 * the context resolves correctly across remotes.
 */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem("streamly.token"));
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem("streamly.user");
    return raw ? JSON.parse(raw) : null;
  });

  const login = useCallback((nextToken, nextUser) => {
    localStorage.setItem("streamly.token", nextToken);
    localStorage.setItem("streamly.user", JSON.stringify(nextUser));
    setToken(nextToken);
    setUser(nextUser);
  }, []);

  // After mutations like updateProfile the gateway returns a fresh
  // AuthPayload (token + user). We persist both so the JWT reflects
  // the new username (it's encoded in the `username` claim) and the UI
  // re-renders with the new bio / avatar / handle without a logout.
  const updateUser = useCallback((nextToken, nextUser) => {
    if (nextToken) {
      localStorage.setItem("streamly.token", nextToken);
      setToken(nextToken);
    }
    if (nextUser) {
      localStorage.setItem("streamly.user", JSON.stringify(nextUser));
      setUser(nextUser);
    }
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("streamly.token");
    localStorage.removeItem("streamly.user");
    setToken(null);
    setUser(null);
  }, []);

  // Allow other tabs to react to login/logout.
  useEffect(() => {
    function onStorage(e) {
      if (e.key === "streamly.token") setToken(e.newValue);
      if (e.key === "streamly.user") setUser(e.newValue ? JSON.parse(e.newValue) : null);
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return (
    <AuthContext.Provider value={{ token, user, login, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
