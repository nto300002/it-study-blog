import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import {
  ArrowLeft,
  Save,
  KeyRound,
  Monitor,
  Trash2,
  HardDrive,
  FileText,
  Layers,
  CheckCircle2,
  ShieldCheck,
  ShieldAlert,
  Copy,
  Fingerprint,
} from "lucide-react";
import { apiFetch, formatBytes } from "../lib/api";
import { useApp } from "../context/AppContext";
import type {
  AdminStats,
  LayoutMode,
  MfaStatus,
  PasskeyItem,
  PublicSettings,
  SessionInfo,
} from "../../shared/types";

export function AdminSettingsPage() {
  const { refreshSettings } = useApp();

  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [mfa, setMfa] = useState<MfaStatus | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // MFA Setup State
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);

  // Passkey Management State
  const [passkeyLabel, setPasskeyLabel] = useState("");
  const [passkeyPassword, setPasskeyPassword] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [deletingPasskeyId, setDeletingPasskeyId] = useState<string | null>(null);
  const [deletePasskeyPassword, setDeletePasskeyPassword] = useState("");

  const webauthnSupported = typeof window !== "undefined" && browserSupportsWebAuthn();

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3500);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [settingsRes, sessionsRes, mfaRes, passkeysRes] = await Promise.all([
        apiFetch<{ settings: PublicSettings; stats: AdminStats }>("/api/admin/settings"),
        apiFetch<{ sessions: SessionInfo[] }>("/api/admin/security/sessions"),
        apiFetch<MfaStatus>("/api/admin/security/mfa"),
        apiFetch<{ passkeys: PasskeyItem[] }>("/api/admin/security/passkeys"),
      ]);
      setSettings(settingsRes.settings);
      setStats(settingsRes.stats);
      setSessions(sessionsRes.sessions);
      setMfa(mfaRes);
      setPasskeys(passkeysRes.passkeys);
    } catch (err) {
      setError(err instanceof Error ? err.message : "設定の読み込みに失敗しました");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setError(null);
    try {
      await apiFetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      await refreshSettings();
      flashNotice("サイト設定を更新しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "設定の更新に失敗しました");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    setError(null);
    try {
      await apiFetch("/api/admin/security/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setCurrentPassword("");
      setNewPassword("");
      await loadAll();
      flashNotice("パスワードを変更し、他の全セッションを失効しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "パスワード変更に失敗しました");
    } finally {
      setSavingPassword(false);
    }
  };

  const handleRevokeSession = async (sessionId?: string) => {
    const url = sessionId
      ? `/api/admin/security/sessions?id=${encodeURIComponent(sessionId)}`
      : "/api/admin/security/sessions";
    try {
      await apiFetch(url, { method: "DELETE" });
      await loadAll();
      flashNotice(sessionId ? "セッションを失効しました" : "他の全セッションを失効しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "セッション操作に失敗しました");
    }
  };

  const handleStartMfaSetup = async () => {
    setMfaBusy(true);
    setError(null);
    setRecoveryCodes(null);
    try {
      const res = await apiFetch<{ secret: string; otpauth_uri: string }>(
        "/api/admin/security/mfa/setup",
        { method: "POST" }
      );
      const qrDataUrl = await QRCode.toDataURL(res.otpauth_uri, {
        width: 220,
        margin: 2,
        color: { dark: "#0D1117", light: "#FFFFFF" },
      });
      setMfaSetup({ secret: res.secret, qrDataUrl });
      setMfaVerifyCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "MFAセットアップの開始に失敗しました");
    } finally {
      setMfaBusy(false);
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; recovery_codes: string[] }>(
        "/api/admin/security/mfa/enable",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: mfaVerifyCode }),
        }
      );
      setMfaSetup(null);
      setMfaVerifyCode("");
      setRecoveryCodes(res.recovery_codes);
      await loadAll();
      flashNotice("MFA（TOTP 2段階認証）を有効化しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "MFAの有効化に失敗しました");
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    setError(null);
    try {
      await apiFetch("/api/admin/security/mfa/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: disablePassword, code: disableCode }),
      });
      setDisablePassword("");
      setDisableCode("");
      setRecoveryCodes(null);
      await loadAll();
      flashNotice("MFA を無効化しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "MFAの無効化に失敗しました");
    } finally {
      setMfaBusy(false);
    }
  };

  const handleRegisterPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasskeyBusy(true);
    setError(null);
    try {
      const { challenge_id, options } = await apiFetch<{
        challenge_id: string;
        options: PublicKeyCredentialCreationOptionsJSON;
      }>("/api/admin/security/passkeys/register/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passkeyPassword }),
      });

      const attestation = await startRegistration({ optionsJSON: options });

      await apiFetch("/api/admin/security/passkeys/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id,
          label: passkeyLabel.trim() || "Passkey Device",
          response: attestation,
        }),
      });

      setPasskeyLabel("");
      setPasskeyPassword("");
      await loadAll();
      flashNotice("パスキーを登録しました");
    } catch (err) {
      if (err instanceof Error && err.name === "NotAllowedError") {
        setError("パスキー登録がキャンセルされました");
      } else {
        setError(err instanceof Error ? err.message : "パスキーの登録に失敗しました");
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleDeletePasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingPasskeyId) return;
    setPasskeyBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/security/passkeys/${encodeURIComponent(deletingPasskeyId)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: deletePasskeyPassword }),
      });
      setDeletingPasskeyId(null);
      setDeletePasskeyPassword("");
      await loadAll();
      flashNotice("パスキーを削除しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "パスキーの削除に失敗しました");
    } finally {
      setPasskeyBusy(false);
    }
  };

  if (loading || !settings) {
    return <div className="p-8 text-center font-mono text-xs text-[#8B949E]">LOADING_SETTINGS...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to="/admin/posts"
            className="inline-flex items-center gap-1 text-xs font-mono text-[#8B949E] hover:text-[#58A6FF]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            BACK_TO_DASHBOARD
          </Link>
          <h1 className="text-2xl font-bold text-[#F0F6FC] mt-1">管理者設定</h1>
        </div>

        {notice && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#39D353]/50 bg-[#39D353]/10 text-xs font-mono text-[#39D353]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {notice}
          </span>
        )}
      </div>

      {error && (
        <div className="p-3 rounded border border-[#F85149]/50 bg-[#F85149]/10 text-xs font-mono text-[#F85149]">
          {error}
        </div>
      )}

      {/* System Status Cards */}
      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="border border-[#30363D] rounded-md bg-[#161B22] p-4">
            <div className="flex items-center justify-between text-xs font-mono text-[#8B949E]">
              <span>PUBLISHED</span>
              <FileText className="w-4 h-4 text-[#39D353]" />
            </div>
            <div className="text-2xl font-mono font-bold text-[#F0F6FC] mt-2">
              {stats.published_posts}
            </div>
          </div>
          <div className="border border-[#30363D] rounded-md bg-[#161B22] p-4">
            <div className="flex items-center justify-between text-xs font-mono text-[#8B949E]">
              <span>DRAFTS</span>
              <FileText className="w-4 h-4 text-[#D29922]" />
            </div>
            <div className="text-2xl font-mono font-bold text-[#F0F6FC] mt-2">
              {stats.draft_posts}
            </div>
          </div>
          <div className="border border-[#30363D] rounded-md bg-[#161B22] p-4">
            <div className="flex items-center justify-between text-xs font-mono text-[#8B949E]">
              <span>MD_PAGES</span>
              <Layers className="w-4 h-4 text-[#58A6FF]" />
            </div>
            <div className="text-2xl font-mono font-bold text-[#F0F6FC] mt-2">
              {stats.total_pages_documented}
            </div>
          </div>
          <div className="border border-[#30363D] rounded-md bg-[#161B22] p-4">
            <div className="flex items-center justify-between text-xs font-mono text-[#8B949E]">
              <span>R2_ESTIMATE</span>
              <HardDrive className="w-4 h-4 text-[#00E5FF]" />
            </div>
            <div className="text-2xl font-mono font-bold text-[#F0F6FC] mt-2">
              {formatBytes(stats.total_storage_bytes)}
            </div>
          </div>
        </div>
      )}

      {/* Whitelist & MFA (TOTP) Card */}
      {mfa && (
        <div className="border border-[#30363D] rounded-md bg-[#161B22] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono text-[#39D353]">
              <ShieldCheck className="w-4 h-4" />
              <span>ACCESS_CONTROL // WHITELIST & MFA (TOTP)</span>
            </div>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                mfa.enabled
                  ? "border-[#39D353]/50 bg-[#39D353]/15 text-[#39D353]"
                  : "border-[#D29922]/50 bg-[#D29922]/15 text-[#D29922]"
              }`}
            >
              {mfa.enabled ? "MFA: ENABLED" : "MFA: NOT_CONFIGURED"}
            </span>
          </div>

          <div className="p-3 rounded bg-[#0D1117] border border-[#30363D] flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[#8B949E]">ALLOWED_WHITELIST:</span>
              {mfa.whitelist.map((u) => (
                <span
                  key={u}
                  className="px-2 py-0.5 rounded bg-[#39D353]/10 border border-[#39D353]/40 text-[#39D353]"
                >
                  {u}
                </span>
              ))}
            </div>
            <span className="text-[11px] text-[#8B949E]">wrangler.jsonc (ADMIN_WHITELIST) で制御</span>
          </div>

          {/* One-time Recovery Codes Display */}
          {recoveryCodes && (
            <div className="p-4 rounded border border-[#D29922]/60 bg-[#D29922]/10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-mono font-semibold text-[#D29922]">
                  <ShieldAlert className="w-4 h-4" />
                  <span>リカバリーコード（この画面でのみ表示されます・安全な場所に保管してください）</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(recoveryCodes.join("\n"));
                    flashNotice("リカバリーコードをコピーしました");
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D29922] text-[11px] font-mono text-[#D29922] hover:bg-[#D29922]/20 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  COPY_ALL
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                {recoveryCodes.map((code) => (
                  <div
                    key={code}
                    className="px-2.5 py-1.5 rounded bg-[#0D1117] border border-[#30363D] text-center text-[#F0F6FC]"
                  >
                    {code}
                  </div>
                ))}
              </div>
            </div>
          )}

          {!mfa.enabled ? (
            !mfaSetup ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-[#8B949E]">
                  Google Authenticator / 1Password / Authy などの TOTP アプリで2段階認証を有効にすると、パスワード漏洩時も不正ログインを防止できます。
                </p>
                <button
                  type="button"
                  disabled={mfaBusy}
                  onClick={handleStartMfaSetup}
                  className="shrink-0 px-4 py-2 rounded bg-[#238636] hover:bg-[#2EA043] text-xs font-mono font-semibold text-white cursor-pointer"
                >
                  {mfaBusy ? "GENERATING..." : "SETUP_TOTP_MFA"}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center p-4 rounded bg-[#0D1117] border border-[#30363D]">
                <div className="md:col-span-4 flex flex-col items-center gap-2">
                  <img
                    src={mfaSetup.qrDataUrl}
                    alt="MFA QR Code"
                    className="w-48 h-48 rounded border border-[#30363D] bg-white p-1"
                  />
                  <span className="text-[10px] font-mono text-[#8B949E]">ブラウザ内オフライン生成</span>
                </div>
                <form onSubmit={handleEnableMfa} className="md:col-span-8 space-y-3">
                  <div className="space-y-1">
                    <div className="text-xs font-mono text-[#F0F6FC]">
                      1. 認証アプリで左の QR コードを読み取ってください
                    </div>
                    <div className="text-[11px] font-mono text-[#8B949E] break-all">
                      手動入力キー: <code className="text-[#39D353]">{mfaSetup.secret}</code>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-mono text-[#F0F6FC]">
                      2. アプリに表示された 6 桁のコードを入力して有効化
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        required
                        placeholder="123456"
                        value={mfaVerifyCode}
                        onChange={(e) => setMfaVerifyCode(e.target.value)}
                        className="w-40 px-3 py-2 rounded bg-[#161B22] border border-[#30363D] text-sm font-mono tracking-widest text-[#39D353]"
                      />
                      <button
                        type="submit"
                        disabled={mfaBusy}
                        className="px-4 py-2 rounded bg-[#238636] hover:bg-[#2EA043] text-xs font-mono font-semibold text-white cursor-pointer"
                      >
                        {mfaBusy ? "VERIFYING..." : "ENABLE_MFA"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMfaSetup(null)}
                        className="px-3 py-2 rounded border border-[#30363D] text-xs font-mono text-[#8B949E] hover:text-[#E6EDF3] cursor-pointer"
                      >
                        CANCEL
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )
          ) : (
            <form onSubmit={handleDisableMfa} className="p-4 rounded bg-[#0D1117] border border-[#30363D] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-[#39D353]">TOTP 2段階認証は有効です</span>
                <span className="text-[#8B949E]">残りリカバリーコード: {mfa.recovery_codes_remaining} 本</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="password"
                  required
                  placeholder="現在のパスワード"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  className="px-3 py-1.5 rounded bg-[#161B22] border border-[#30363D] text-xs font-mono text-[#E6EDF3]"
                />
                <input
                  type="text"
                  required
                  placeholder="6桁コード / リカバリーコード"
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  className="px-3 py-1.5 rounded bg-[#161B22] border border-[#30363D] text-xs font-mono text-[#E6EDF3]"
                />
                <button
                  type="submit"
                  disabled={mfaBusy}
                  className="px-3 py-1.5 rounded border border-[#F85149]/60 bg-[#F85149]/10 hover:bg-[#F85149]/20 text-xs font-mono text-[#F85149] cursor-pointer"
                >
                  {mfaBusy ? "PROCESSING..." : "DISABLE_MFA"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Passkeys (Touch ID / Face ID) Card */}
      <div className="border border-[#30363D] rounded-md bg-[#161B22] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono text-[#39D353]">
            <Fingerprint className="w-4 h-4" />
            <span>PASSKEYS // TOUCH ID & FACE ID ({passkeys.length})</span>
          </div>
          <span className="text-[11px] font-mono text-[#8B949E]">
            登録・削除時は現在パスワードの再確認が必要です
          </span>
        </div>

        {passkeys.length > 0 && (
          <div className="space-y-2">
            {passkeys.map((pk) => (
              <div
                key={pk.id}
                className="p-3 rounded bg-[#0D1117] border border-[#30363D] space-y-2 text-xs font-mono"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[#F0F6FC] font-semibold">{pk.label}</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#58A6FF]/15 border border-[#58A6FF]/40 text-[10px] text-[#58A6FF]">
                        {pk.backed_up ? "SYNCED" : pk.device_type.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#8B949E] mt-0.5">
                      CREATED: {pk.created_at} / LAST_USED: {pk.last_used_at || "NEVER"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDeletingPasskeyId(deletingPasskeyId === pk.id ? null : pk.id);
                      setDeletePasskeyPassword("");
                    }}
                    className="p-1.5 rounded border border-[#30363D] text-[#8B949E] hover:text-[#F85149] hover:border-[#F85149] cursor-pointer"
                    title="パスキーを削除"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {deletingPasskeyId === pk.id && (
                  <form onSubmit={handleDeletePasskey} className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#21262D]">
                    <input
                      type="password"
                      required
                      placeholder="削除確認：現在のパスワード"
                      value={deletePasskeyPassword}
                      onChange={(e) => setDeletePasskeyPassword(e.target.value)}
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded bg-[#161B22] border border-[#30363D] text-xs font-mono text-[#E6EDF3]"
                    />
                    <button
                      type="submit"
                      disabled={passkeyBusy}
                      className="px-3 py-1.5 rounded border border-[#F85149]/60 bg-[#F85149]/15 text-xs font-mono text-[#F85149] cursor-pointer"
                    >
                      CONFIRM_DELETE
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        )}

        {webauthnSupported ? (
          <form
            onSubmit={handleRegisterPasskey}
            className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded bg-[#0D1117] border border-[#30363D]"
          >
            <input
              type="text"
              placeholder="端末名（例: MacBook Touch ID）"
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              className="px-3 py-2 rounded bg-[#161B22] border border-[#30363D] text-xs font-mono text-[#E6EDF3]"
            />
            <input
              type="password"
              required
              placeholder="現在のパスワード（本人確認）"
              value={passkeyPassword}
              onChange={(e) => setPasskeyPassword(e.target.value)}
              className="px-3 py-2 rounded bg-[#161B22] border border-[#30363D] text-xs font-mono text-[#E6EDF3]"
            />
            <button
              type="submit"
              disabled={passkeyBusy}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#238636] hover:bg-[#2EA043] disabled:opacity-50 text-xs font-mono font-semibold text-white cursor-pointer"
            >
              <Fingerprint className="w-4 h-4" />
              {passkeyBusy ? "REGISTERING..." : "ADD_PASSKEY"}
            </button>
          </form>
        ) : (
          <p className="text-xs font-mono text-[#8B949E]">
            このブラウザ環境は WebAuthn（パスキー）に対応していません。
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Site Basic Settings */}
        <form
          onSubmit={handleSaveSettings}
          className="border border-[#30363D] rounded-md bg-[#161B22] p-5 space-y-4"
        >
          <div className="text-xs font-mono text-[#00E5FF]">SITE_CONFIGURATION</div>

          <div className="space-y-1">
            <label className="block text-xs font-mono text-[#8B949E]">SITE_TITLE</label>
            <input
              type="text"
              value={settings.site_title}
              onChange={(e) => setSettings({ ...settings, site_title: e.target.value })}
              className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm text-[#E6EDF3]"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-mono text-[#8B949E]">SITE_SUBTITLE</label>
            <input
              type="text"
              value={settings.site_subtitle}
              onChange={(e) => setSettings({ ...settings, site_subtitle: e.target.value })}
              className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm text-[#E6EDF3]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-mono text-[#8B949E]">AUTHOR_NAME</label>
              <input
                type="text"
                value={settings.author_name}
                onChange={(e) => setSettings({ ...settings, author_name: e.target.value })}
                className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm text-[#E6EDF3]"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-mono text-[#8B949E]">DEFAULT_LAYOUT</label>
              <select
                value={settings.default_layout}
                onChange={(e) =>
                  setSettings({ ...settings, default_layout: e.target.value as LayoutMode })
                }
                className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3]"
              >
                <option value="split">SPLIT (左右2ペイン)</option>
                <option value="stacked">STACKED (上下配置)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-mono text-[#8B949E]">GITHUB_URL</label>
              <input
                type="url"
                value={settings.github_url}
                onChange={(e) => setSettings({ ...settings, github_url: e.target.value })}
                placeholder="https://github.com/..."
                className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3]"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-mono text-[#8B949E]">X_URL</label>
              <input
                type="url"
                value={settings.x_url}
                onChange={(e) => setSettings({ ...settings, x_url: e.target.value })}
                placeholder="https://x.com/..."
                className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-2 px-4 py-2 rounded bg-[#238636] hover:bg-[#2EA043] text-xs font-mono font-semibold text-white cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {savingSettings ? "SAVING..." : "SAVE_SETTINGS"}
          </button>
        </form>

        {/* Security: Password + Active Sessions */}
        <div className="space-y-5">
          <form
            onSubmit={handleChangePassword}
            className="border border-[#30363D] rounded-md bg-[#161B22] p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-mono text-[#00E5FF]">
              <KeyRound className="w-4 h-4" />
              <span>SECURITY // PASSWORD_UPDATE</span>
            </div>
            <p className="text-xs text-[#8B949E]">
              パスワードを変更すると、現在以外のアクティブセッションはすべて自動失効されます。
            </p>
            <input
              type="password"
              required
              placeholder="現在のパスワード"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3]"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="新しいパスワード（8文字以上）"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3]"
            />
            <button
              type="submit"
              disabled={savingPassword}
              className="inline-flex items-center gap-2 px-4 py-2 rounded border border-[#58A6FF] bg-[#58A6FF]/15 hover:bg-[#58A6FF]/25 text-xs font-mono font-semibold text-[#58A6FF] cursor-pointer"
            >
              {savingPassword ? "UPDATING..." : "UPDATE_PASSWORD"}
            </button>
          </form>

          <div className="border border-[#30363D] rounded-md bg-[#161B22] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-mono text-[#00E5FF]">
                <Monitor className="w-4 h-4" />
                <span>ACTIVE_SESSIONS ({sessions.length})</span>
              </div>
              {sessions.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleRevokeSession()}
                  className="text-[11px] font-mono text-[#F85149] hover:underline cursor-pointer"
                >
                  REVOKE_OTHERS
                </button>
              )}
            </div>

            <div className="space-y-2">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="p-2.5 rounded bg-[#0D1117] border border-[#30363D] flex items-center justify-between gap-2 text-xs font-mono"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[#E6EDF3] max-w-xs">{s.user_agent}</span>
                      {s.is_current && (
                        <span className="px-1.5 py-0.5 rounded bg-[#39D353]/15 border border-[#39D353]/40 text-[10px] text-[#39D353]">
                          CURRENT
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#8B949E] mt-0.5">
                      CREATED: {s.created_at} / EXP: {s.expires_at}
                    </div>
                  </div>
                  {!s.is_current && (
                    <button
                      type="button"
                      onClick={() => handleRevokeSession(s.id)}
                      className="p-1.5 rounded border border-[#30363D] text-[#8B949E] hover:text-[#F85149] hover:border-[#F85149] cursor-pointer"
                      title="セッション失効"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
