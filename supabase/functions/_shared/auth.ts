import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

export async function verifyAuth(req: Request) {
  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    throw new Error('Missing Authorization header')
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  const token = authHeader.replace('Bearer ', '')
  const { data: { user }, error } = await supabase.auth.getUser(token)
  if (error || !user) {
    throw new Error('Invalid token')
  }

  const { data: member } = await supabase
    .from('members')
    .select('household_id, role')
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .single()

  if (!member) {
    throw new Error('User not in any household')
  }

  return { user, householdId: member.household_id, role: member.role, supabase }
}
