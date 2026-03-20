import { verifyAuth } from '../_shared/auth.ts'
import { corsHeaders, jsonResponse, errorResponse } from '../_shared/cors.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { user, supabase } = await verifyAuth(req)

    // Get the member record
    const { data: member } = await supabase
      .from('members')
      .select('id, household_id')
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .single()

    if (!member) {
      return errorResponse('Member not found', 404)
    }

    // Soft delete: set deleted_at
    await supabase
      .from('members')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', member.id)

    // Cascade: remove push subscriptions
    await supabase
      .from('push_subscriptions')
      .delete()
      .eq('member_id', member.id)

    // Cascade: remove notification preferences
    await supabase
      .from('notification_preferences')
      .delete()
      .eq('member_id', member.id)

    // Delete the auth user (hard delete from auth.users)
    const { error: deleteError } = await supabase.auth.admin.deleteUser(user.id)
    if (deleteError) {
      console.error('Failed to delete auth user:', deleteError)
      // Don't fail the request — soft delete already happened
    }

    return jsonResponse({ success: true, message: 'Account deleted' })
  } catch (error) {
    if (error.message === 'Missing Authorization header' || error.message === 'Invalid token') {
      return errorResponse(error.message, 401)
    }
    return errorResponse(error.message || 'Internal error', 500)
  }
})
