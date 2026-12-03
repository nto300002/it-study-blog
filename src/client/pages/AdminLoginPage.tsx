import React, { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ShieldCheck, Lock, Terminal, KeyRound, ArrowLeft } from "lucide-react";
import { apiFetch } from "../lib/api";
import { useApp } from "../context/AppContext";

interface LoginResponse {
  authenticated: boolean;
  mfa_required?: boolean;
  mfa_token?: string;
}

export function AdminLoginPage() {
  const { auth, authLoading, refreshAuth } = useApp();
  const navigate = useNavigate();

  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!authLoading && auth.authenticated) {
    return <Navigate to="/admin/posts" replace />;
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<LoginResponse>("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      if (res.mfa_required && res.mfa_token) {
        setMfaToken(res.mfa_token);
        setMfaCode("");
        return;
      }

      await refreshAuth();
      navigate("/admin/posts", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "ログインに失敗しました");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaToken) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/admin/auth/mfa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mfa_token: mfaToken, code: mfaCode }),
      });
      await refreshAuth();
      navigate("/admin/posts", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "認証コードの検証に失敗しました");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto mt-12">
      <div className="border border-[#30363D] rounded-md bg-[#161B22] overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-[#30363D] bg-[#0D1117] flex items-center justify-between">
          <div className="flex items-center gap-2 font-mono text-xs text-[#39D353]">
            <Terminal className="w-4 h-4" />
            <span>{mfaToken ? "AUTH // MFA_VERIFICATION" : "AUTH // WHITELIST_CONSOLE"}</span>
          </div>
          <ShieldCheck className="w-4 h-4 text-[#39D353]" />
        </div>

        {!mfaToken ? (
          <form onSubmit={handlePasswordSubmit} className="p-6 space-y-4">
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-[#F0F6FC]">管理者ログイン</h1>
              <p className="text-xs text-[#8B949E]">
                ホワイトリストに登録された管理者アカウントのみログインできます。
              </p>
            </div>

            {error && (
              <div className="p-3 rounded border border-[#F85149]/50 bg-[#F85149]/10 text-xs font-mono text-[#F85149]">
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-mono text-[#8B949E]">USERNAME</label>
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3] focus:outline-none focus:border-[#39D353]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-mono text-[#8B949E]">PASSWORD</label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3] focus:outline-none focus:border-[#39D353]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded bg-[#238636] hover:bg-[#2EA043] disabled:opacity-50 text-sm font-mono font-semibold text-white transition-colors cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              {submitting ? "AUTHENTICATING..." : "SIGN_IN"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleMfaSubmit} className="p-6 space-y-4">
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-[#F0F6FC]">2段階認証（MFA）</h1>
              <p className="text-xs text-[#8B949E]">
                認証アプリ（Google Authenticator / 1Password 等）に表示される6桁のコード、またはリカバリーコードを入力してください。
              </p>
            </div>

            {error && (
              <div className="p-3 rounded border border-[#F85149]/50 bg-[#F85149]/10 text-xs font-mono text-[#F85149]">
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-mono text-[#8B949E]">TOTP / RECOVERY CODE</label>
              <input
                type="text"
                required
                autoFocus
                autoComplete="one-time-code"
                placeholder="123456"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                className="w-full px-3 py-2.5 rounded bg-[#0D1117] border border-[#30363D] text-center text-lg tracking-[0.25em] font-mono text-[#39D353] focus:outline-none focus:border-[#39D353]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded bg-[#238636] hover:bg-[#2EA043] disabled:opacity-50 text-sm font-mono font-semibold text-white transition-colors cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {submitting ? "VERIFYING..." : "VERIFY_CODE"}
            </button>

            <button
              type="button"
              onClick={() => {
                setMfaToken(null);
                setMfaCode("");
                setError(null);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-mono text-[#8B949E] hover:text-[#E6EDF3] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              ログイン入力に戻る
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
