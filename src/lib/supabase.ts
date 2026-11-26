import { createClient } from '@supabase/supabase-js'

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? ''
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? ''

/**
 * The anon key is public by design: every table is protected by Row Level
 * Security. The service_role key must never be shipped to the browser.
 */
export const supabaseConfigured = Boolean(url && anonKey)

export const supabase = createClient(url || 'http://127.0.0.1:54321', anonKey || 'public-anon-key', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  },
  realtime: {
    params: { eventsPerSecond: 20 }
  }
})
