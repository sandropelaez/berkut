// Google Identity Services (GIS): Google's own sign-in button, shown on
// berkutai.com. Google gives the page an ID token, and Supabase turns it into
// a session (signInWithIdToken). Because the sign-in starts on our own origin,
// Google's screen names Berkut instead of the Supabase project address that
// the old redirect flow (signInWithOAuth) showed.

const GIS_SRC = "https://accounts.google.com/gsi/client";

export const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || undefined;

// The small part of the GIS API that Berkut uses.
export interface GoogleCredentialResponse {
  credential: string;
}
interface GoogleIdApi {
  initialize(config: {
    client_id: string;
    callback: (res: GoogleCredentialResponse) => void;
    nonce?: string;
    ux_mode?: "popup" | "redirect";
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    itp_support?: boolean;
    use_fedcm_for_button?: boolean;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type?: "standard" | "icon";
      theme?: "outline" | "filled_blue" | "filled_black";
      size?: "large" | "medium" | "small";
      text?: "signin_with" | "signup_with" | "continue_with" | "signin";
      shape?: "rectangular" | "pill" | "circle" | "square";
      logo_alignment?: "left" | "center";
      width?: number;
      locale?: string;
    },
  ): void;
}
declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdApi } };
  }
}

let loading: Promise<GoogleIdApi> | null = null;

/** Loads Google's script once. Rejects if it can't load (offline, blocked). */
export function loadGoogleIdentity(timeoutMs = 10_000): Promise<GoogleIdApi> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  if (loading) return loading;
  loading = new Promise<GoogleIdApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    const timer = window.setTimeout(() => fail(new Error("Google sign-in timed out")), timeoutMs);
    function fail(err: Error) {
      window.clearTimeout(timer);
      loading = null;
      script.remove();
      reject(err);
    }
    script.onload = () => {
      window.clearTimeout(timer);
      const api = window.google?.accounts?.id;
      if (api) resolve(api);
      else fail(new Error("Google sign-in did not start"));
    };
    script.onerror = () => fail(new Error("Google sign-in could not load"));
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * A fresh nonce pair: Google gets the SHA-256 hash (it puts it in the ID
 * token), Supabase gets the raw value and checks that it hashes to the same.
 * This stops a captured ID token from being replayed.
 */
export async function createNonce(): Promise<{ raw: string; hashed: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = toBase64Url(bytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return { raw, hashed: toHex(new Uint8Array(digest)) };
}

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
