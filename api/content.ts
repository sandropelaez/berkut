import type { ApiRequest, ApiResponse } from "./_lib/http.js";
import { adminClient, getBearer, userClient } from "./_lib/supabase.js";
import type { SupabaseClient } from "@supabase/supabase-js";

// Who may read a lesson: 'open' (paywall off), 'free' (a free unit), 'plan'
// (Berkut Plus), 'staff', or 'locked'. Decided in the database
// (berkut_lesson_access, 018_subscriptions.sql); the token is only checked
// when the lesson isn't open to everyone, so free lessons stay edge-cached.
export async function lessonAccess(
  svc: SupabaseClient,
  lessonId: string,
  token: string | null,
): Promise<string | null> {
  const ask = async (userId: string | null) => {
    const { data, error } = await svc.rpc("berkut_lesson_access", { p_lesson_id: lessonId, p_user_id: userId });
    if (error) throw error;
    return (data as string | null) ?? null;
  };
  const anyone = await ask(null);
  if (anyone !== "locked" || !token) return anyone;
  const { data: auth, error } = await userClient(token).auth.getUser();
  if (error || !auth?.user) return "locked";
  return ask(auth.user.id);
}

// Single endpoint that fans out by ?action. Avoids Vercel catch-all
// routing pitfalls — URLs look like /api/content?action=course&lang=kk.

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const action = (req.query.action as string) ?? "";

  try {
    const svc = adminClient();

    if (action === "languages") {
      const { data, error } = await svc
        .from("languages")
        .select("code, name_en, name_native, flag_emoji, sort_order")
        .eq("status", "active")
        .order("sort_order");
      if (error) {
        console.error("content languages error", error);
        return res.status(500).json({ error: "internal_error" });
      }
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
      return res.status(200).json(data ?? []);
    }

    if (action === "course") {
      const lang = (req.query.lang as string) ?? "";
      if (!lang) return res.status(400).json({ error: "lang_required" });

      const [{ data: language }, { data: units }, { data: paywall }] = await Promise.all([
        svc.from("languages").select("*").eq("code", lang).eq("status", "active").maybeSingle(),
        svc.from("units").select("*").eq("language_code", lang).eq("status", "active").order("order"),
        svc.rpc("berkut_paywall"),
      ]);
      if (!language) return res.status(404).json({ error: "language_not_found" });

      const unitIds = (units ?? []).map((u) => u.id);
      const [{ data: lessons }, { data: vocab }] = await Promise.all([
        unitIds.length
          ? svc.from("lessons").select("*").in("unit_id", unitIds).eq("status", "active").order("order")
          : Promise.resolve({ data: [] as any[] }),
        unitIds.length
          ? svc.from("vocab").select("*").in("unit_id", unitIds)
          : Promise.resolve({ data: [] as any[] }),
      ]);

      res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
      return res.status(200).json({
        language,
        units: units ?? [],
        lessons: lessons ?? [],
        vocab: vocab ?? [],
        // The same for everyone: whether the paywall is on and which units are free.
        paywall: paywall ?? { on: false, sales_open: false, free_units: [] },
      });
    }

    if (action === "lesson") {
      const id = (req.query.id as string) ?? "";
      if (!id) return res.status(400).json({ error: "id_required" });

      const { data: lesson } = await svc.from("lessons").select("*").eq("id", id).maybeSingle();
      if (!lesson) return res.status(404).json({ error: "lesson_not_found" });

      const access = await lessonAccess(svc, id, getBearer(req as any));
      if (access === "locked" || access === null) {
        res.setHeader("Cache-Control", "private, no-store");
        return res.status(402).json({ error: "plan_required" });
      }
      // A lesson opened by someone's plan must never sit in a shared cache.
      const cacheControl =
        access === "open" || access === "free"
          ? "public, s-maxage=60, stale-while-revalidate=300"
          : "private, no-store";

      const [{ data: exercises }, { data: vocab }] = await Promise.all([
        // Listening exercises are retired (browser TTS reads Kazakh too poorly);
        // excluded here too in case an older migration re-activates them.
        svc
          .from("exercises")
          .select("*")
          .eq("lesson_id", id)
          .eq("status", "active")
          .neq("type", "LISTENING")
          .order("order"),
        svc.from("vocab").select("*").eq("unit_id", (lesson as any).unit_id),
      ]);
      res.setHeader("Cache-Control", cacheControl);
      return res.status(200).json({ lesson, exercises: exercises ?? [], vocab: vocab ?? [] });
    }

    return res.status(400).json({ error: "unknown_action", action });
  } catch (e: any) {
    console.error("content handler error", e);
    // Database errors stay in the logs: they can name tables and columns.
    return res.status(500).json({ error: "internal_error" });
  }
}
