import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { AdminMe, PublicSettings } from "../../shared/types";
import { apiFetch } from "../lib/api";

const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  site_title: "CYBER.DOCS // IT学習アーカイブ",
  site_subtitle: "PDFスライドとページ別Markdown解説で学ぶ技術ナレッジベース",
  author_name: "Admin Engineer",
  author_bio: "",
  github_url: "",
  x_url: "",
  default_layout: "split",
};

interface AppContextValue {
  settings: PublicSettings;
  auth: AdminMe;
  authLoading: boolean;
  refreshAuth: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [auth, setAuth] = useState<AdminMe>({ authenticated: false });
  const [authLoading, setAuthLoading] = useState(true);

  const refreshSettings = useCallback(async () => {
    try {
      const data = await apiFetch<PublicSettings>("/api/settings/public");
      setSettings(data);
    } catch {
      // Keep defaults
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiFetch<AdminMe>("/api/admin/auth/me");
      setAuth(data);
    } catch {
      setAuth({ authenticated: false });
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch("/api/admin/auth/logout", { method: "POST" });
    } finally {
      setAuth({ authenticated: false });
    }
  }, []);

  useEffect(() => {
    void refreshSettings();
    void refreshAuth();
  }, [refreshSettings, refreshAuth]);

  return (
    <AppContext.Provider value={{ settings, auth, authLoading, refreshAuth, refreshSettings, logout }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
