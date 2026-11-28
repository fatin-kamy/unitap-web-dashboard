import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

if (!supabaseUrl || !supabaseKey) {
  throw new Error("Missing Supabase URL or publishable key in .env.local");
}

export const supabase = createClient(
  supabaseUrl.replace(/\/+$/, ""),
  supabaseKey
);