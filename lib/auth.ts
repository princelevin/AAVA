import type { User } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { AAVA_TABLES, AavaAuthenticationError, requireAavaAdmin } from "@/lib/supabase/aava";

export type MerchantProfile = {
  id: string;
  email: string;
  ownerName: string;
  boutiqueName: string;
  storefrontSlug: string;
};

export async function getAuthenticatedUser() {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return user;
}

export async function requireAuthenticatedUser() {
  const user = await getAuthenticatedUser();
  if (!user) throw new AavaAuthenticationError();
  return user;
}

function slugify(value: string, fallback: string) {
  const slug = value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return slug || fallback;
}

export async function merchantProfileForUser(user: User): Promise<MerchantProfile> {
  const fallbackBoutique = String(user.user_metadata?.boutique_name ?? "My Boutique");
  const fallbackOwner = String(user.user_metadata?.owner_name ?? user.email?.split("@")[0] ?? "Merchant");
  const admin = requireAavaAdmin();
  const { data, error } = await admin.from(AAVA_TABLES.profiles)
    .select("id, email, owner_name, boutique_name, storefront_slug")
    .eq("id", user.id)
    .maybeSingle();
  if (!error && data) {
    return { id: data.id, email: data.email, ownerName: data.owner_name, boutiqueName: data.boutique_name, storefrontSlug: data.storefront_slug };
  }
  return {
    id: user.id,
    email: user.email ?? "",
    ownerName: fallbackOwner,
    boutiqueName: fallbackBoutique,
    storefrontSlug: slugify(fallbackBoutique, user.id.slice(0, 8)),
  };
}
