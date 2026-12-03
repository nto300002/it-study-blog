import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppProvider, useApp } from "./context/AppContext";
import { Layout } from "./components/Layout";
import { HomePage } from "./pages/HomePage";
import { PostViewPage } from "./pages/PostViewPage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { AdminPostsPage } from "./pages/AdminPostsPage";
import { AdminPostEditPage } from "./pages/AdminPostEditPage";
import { AdminSettingsPage } from "./pages/AdminSettingsPage";

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { auth, authLoading } = useApp();
  if (authLoading) {
    return <div className="p-8 text-center font-mono text-xs text-[#8B949E]">VERIFYING_SESSION...</div>;
  }
  if (!auth.authenticated) {
    return <Navigate to="/admin/login" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/posts/:slug" element={<PostViewPage />} />
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route
              path="/admin/posts"
              element={
                <RequireAdmin>
                  <AdminPostsPage />
                </RequireAdmin>
              }
            />
            <Route
              path="/admin/posts/:id/edit"
              element={
                <RequireAdmin>
                  <AdminPostEditPage />
                </RequireAdmin>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <RequireAdmin>
                  <AdminSettingsPage />
                </RequireAdmin>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </AppProvider>
  );
}
