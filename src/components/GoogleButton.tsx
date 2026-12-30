import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getSupabase, isSupabaseConfigured } from "@/core/supabase";
import { createNonce, googleClientId, loadGoogleIdentity } from "@/core/googleIdentity";

/**
 * Google sign-in. Shows Google's own button (Google Identity Services) so the
 * Google screen names Berkut, then hands the ID token to Supabase. If there is
 * no client ID or Google's script can't load, falls back to the old redirect
 * through Supabase (signInWithOAuth).
 */
export default function GoogleButton({
  mode,
  redirectTo = "/",
}: {
  mode: "signin" | "signup";
  redirectTo?: string;
}) {
  const navigate = useNavigate();
  const slot = useRef<HTMLDivElement>(null);
  const [useFallback, setUseFallback] = useState(!googleClientId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (useFallback || !googleClientId || !isSupabaseConfigured()) return;
    const clientId = googleClientId;
    let cancelled = false;
    (async () => {
      try {
        const [gis, nonce] = await Promise.all([loadGoogleIdentity(), createNonce()]);
        if (cancelled || !slot.current) return;
        gis.initialize({
          client_id: clientId,
          nonce: nonce.hashed,
          ux_mode: "popup",
          itp_support: true,
          use_fedcm_for_button: true,
          callback: async ({ credential }) => {
            const sb = getSupabase();
            if (!sb) return;
            setBusy(true);
            setError(null);
            const { error } = await sb.auth.signInWithIdToken({
              provider: "google",
              token: credential,
              nonce: nonce.raw,
            });
            setBusy(false);
            if (error) {
              setError("Google sign-in could not be completed. Please try again.");
              return;
            }
            navigate(redirectTo, { replace: true });
          },
        });
        const width = Math.min(400, Math.max(200, Math.round(slot.current.clientWidth || 320)));
        gis.renderButton(slot.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: mode === "signup" ? "signup_with" : "continue_with",
          logo_alignment: "center",
          width,
        });
      } catch {
        if (!cancelled) setUseFallback(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [useFallback, mode, navigate, redirectTo]);

  if (!isSupabaseConfigured()) return null;

  if (useFallback) return <RedirectGoogleButton mode={mode} />;

  return (
    <div>
      <div
        ref={slot}
        data-testid="google-signin"
        className="flex justify-center min-h-[44px] w-full"
        aria-busy={busy}
      />
      {busy && <p className="text-small text-center text-berkut-ink-muted mt-2">Signing you in…</p>}
      {error && <p className="text-small text-center font-semibold text-berkut-danger mt-2">{error}</p>}
    </div>
  );
}

/** The old flow: redirect through Supabase's own Google login. */
function RedirectGoogleButton({ mode }: { mode: "signin" | "signup" }) {
  async function handleClick() {
    const sb = getSupabase();
    if (!sb) {
      alert("Cloud accounts not configured.");
      return;
    }
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${location.origin}/auth/callback`,
        queryParams: { access_type: "offline", prompt: "consent" },
      },
    });
    if (error) alert(error.message);
  }

  return (
    <button onClick={handleClick} className="btn-secondary btn-block gap-3">
      <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden>
        <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6 8-11.3 8a12 12 0 1 1 0-24 11.9 11.9 0 0 1 8.5 3.5l5.7-5.7A20 20 0 1 0 24 44c11 0 20-9 20-20 0-1.3-.1-2.6-.4-3.5z" />
        <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8A12 12 0 0 1 24 12a12 12 0 0 1 8.5 3.5l5.7-5.7A20 20 0 0 0 6.3 14.7z" />
        <path fill="#4CAF50" d="M24 44c5.2 0 10-2 13.6-5.3l-6.3-5.3A12 12 0 0 1 12.7 28L6 33.2A20 20 0 0 0 24 44z" />
        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4 5.4l6.3 5.3C42.6 35.4 44 30 44 24c0-1.3-.1-2.6-.4-3.5z" />
      </svg>
      <span>{mode === "signup" ? "Sign up with Google" : "Continue with Google"}</span>
    </button>
  );
}
