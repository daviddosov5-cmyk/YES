import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const publishableKey = (
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
)?.trim();

let client: SupabaseClient | null | undefined;

export function hasSupabaseConfig() {
  return Boolean(projectUrl && publishableKey);
}

export function getSupabaseClient() {
  if (!projectUrl || !publishableKey) return null;
  if (client === undefined) {
    client = createClient(projectUrl, publishableKey, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: false,
        persistSession: true,
      },
    });
  }
  return client;
}
