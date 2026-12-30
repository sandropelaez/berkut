import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getSupabase, isSupabaseConfigured } from "@/core/supabase";
import { createNonce, googleClientId, loadGoogleIdentity } from "@/core/googleIdentity";

/**
 * Google sign-in. Shows Google's own button (Google Identity Services) so the
 * Google screen names Berkut, then hands the ID token to Supabase. If there is
 * no client ID or Google's script can't load, says so and leaves email sign-in.
 * (The old redirect through Supabase's address was removed so the Google
 * client only needs berkutai.com as an authorised domain.)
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
  const [unavailable, setUnavailable] = useState(!googleClientId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (unavailable || !googleClientId || !isSupabaseConfigured()) return;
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
        if (!cancelled) setUnavailable(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [unavailable, mode, navigate, redirectTo]);

  if (!isSupabaseConfigured()) return null;

  if (unavailable)
    return (
      <p className="text-small text-center text-berkut-ink-muted">
        Google sign-in isn't available right now. Please use your email and password.
      </p>
    );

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
