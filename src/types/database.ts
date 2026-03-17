export type MemberRole = 'admin' | 'member' | 'child'

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export interface Database {
  public: {
    Tables: {
      households: {
        Row: {
          id: string
          name: string
          timezone: string
          location_zip: string | null
          location_name: string | null
          sleep_start: string | null
          sleep_end: string | null
          parental_lock_pin_hash: string | null
          settings: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          timezone?: string
          location_zip?: string | null
          location_name?: string | null
          sleep_start?: string | null
          sleep_end?: string | null
          parental_lock_pin_hash?: string | null
          settings?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          timezone?: string
          location_zip?: string | null
          location_name?: string | null
          sleep_start?: string | null
          sleep_end?: string | null
          parental_lock_pin_hash?: string | null
          settings?: Json
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      members: {
        Row: {
          id: string
          household_id: string
          user_id: string | null
          name: string
          email: string | null
          role: MemberRole
          color: string
          avatar_url: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          user_id?: string | null
          name: string
          email?: string | null
          role?: MemberRole
          color: string
          avatar_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          user_id?: string | null
          name?: string
          email?: string | null
          role?: MemberRole
          color?: string
          avatar_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      events: {
        Row: {
          id: string
          household_id: string
          member_id: string | null
          title: string
          description: string | null
          start_time: string
          end_time: string | null
          all_day: boolean
          location: string | null
          color_override: string | null
          recurrence_rule: string | null
          recurrence_parent_id: string | null
          reminder_minutes: number | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          member_id?: string | null
          title: string
          description?: string | null
          start_time: string
          end_time?: string | null
          all_day?: boolean
          location?: string | null
          color_override?: string | null
          recurrence_rule?: string | null
          recurrence_parent_id?: string | null
          reminder_minutes?: number | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          member_id?: string | null
          title?: string
          description?: string | null
          start_time?: string
          end_time?: string | null
          all_day?: boolean
          location?: string | null
          color_override?: string | null
          recurrence_rule?: string | null
          recurrence_parent_id?: string | null
          reminder_minutes?: number | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'events_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'members'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'events_household_id_fkey'
            columns: ['household_id']
            isOneToOne: false
            referencedRelation: 'households'
            referencedColumns: ['id']
          }
        ]
      }
      tasks: {
        Row: {
          id: string
          household_id: string
          assigned_member_id: string | null
          title: string
          description: string | null
          category: string | null
          recurrence: string | null
          star_value: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          assigned_member_id?: string | null
          title: string
          description?: string | null
          category?: string | null
          recurrence?: string | null
          star_value?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          assigned_member_id?: string | null
          title?: string
          description?: string | null
          category?: string | null
          recurrence?: string | null
          star_value?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      task_completions: {
        Row: {
          id: string
          task_id: string
          member_id: string
          completed_at: string
          stars_earned: number
        }
        Insert: {
          id?: string
          task_id: string
          member_id: string
          completed_at?: string
          stars_earned?: number
        }
        Update: {
          id?: string
          task_id?: string
          member_id?: string
          completed_at?: string
          stars_earned?: number
        }
        Relationships: []
      }
      lists: {
        Row: {
          id: string
          household_id: string
          name: string
          is_default: boolean
          sort_order: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          name: string
          is_default?: boolean
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          name?: string
          is_default?: boolean
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      list_items: {
        Row: {
          id: string
          list_id: string
          text: string
          checked: boolean
          sort_order: number
          created_at: string
        }
        Insert: {
          id?: string
          list_id: string
          text: string
          checked?: boolean
          sort_order?: number
          created_at?: string
        }
        Update: {
          id?: string
          list_id?: string
          text?: string
          checked?: boolean
          sort_order?: number
          created_at?: string
        }
        Relationships: []
      }
      household_invites: {
        Row: {
          id: string
          household_id: string
          email: string
          token: string
          role: MemberRole
          expires_at: string
          accepted_at: string | null
          created_by: string
          created_at: string
        }
        Insert: {
          id?: string
          household_id: string
          email: string
          token: string
          role?: MemberRole
          expires_at: string
          accepted_at?: string | null
          created_by: string
          created_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          email?: string
          token?: string
          role?: MemberRole
          expires_at?: string
          accepted_at?: string | null
          created_by?: string
          created_at?: string
        }
        Relationships: []
      }
      rewards: {
        Row: {
          id: string
          household_id: string
          title: string
          description: string | null
          star_cost: number
          image_url: string | null
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          title: string
          description?: string | null
          star_cost?: number
          image_url?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          title?: string
          description?: string | null
          star_cost?: number
          image_url?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      reward_redemptions: {
        Row: {
          id: string
          reward_id: string
          member_id: string
          stars_spent: number
          status: string
          approved_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          reward_id: string
          member_id: string
          stars_spent: number
          status?: string
          approved_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          reward_id?: string
          member_id?: string
          stars_spent?: number
          status?: string
          approved_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      recipes: {
        Row: {
          id: string
          household_id: string
          title: string
          description: string | null
          ingredients: Json
          instructions: Json
          image_url: string | null
          source: string
          tags: string[]
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          title: string
          description?: string | null
          ingredients?: Json
          instructions?: Json
          image_url?: string | null
          source?: string
          tags?: string[]
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          title?: string
          description?: string | null
          ingredients?: Json
          instructions?: Json
          image_url?: string | null
          source?: string
          tags?: string[]
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      meals: {
        Row: {
          id: string
          household_id: string
          date: string
          meal_type: string
          title: string
          recipe_id: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          date: string
          meal_type: string
          title: string
          recipe_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          date?: string
          meal_type?: string
          title?: string
          recipe_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      device_links: {
        Row: {
          id: string
          household_id: string
          device_name: string
          device_type: string | null
          pairing_code: string | null
          pairing_code_expires_at: string | null
          linked_at: string | null
          last_seen_at: string | null
          device_token: string | null
          is_active: boolean
          settings: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          household_id: string
          device_name?: string
          device_type?: string | null
          pairing_code?: string | null
          pairing_code_expires_at?: string | null
          linked_at?: string | null
          last_seen_at?: string | null
          device_token?: string | null
          is_active?: boolean
          settings?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          device_name?: string
          device_type?: string | null
          pairing_code?: string | null
          pairing_code_expires_at?: string | null
          linked_at?: string | null
          last_seen_at?: string | null
          device_token?: string | null
          is_active?: boolean
          settings?: Json
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      albums: {
        Row: {
          id: string
          household_id: string
          title: string
          is_screensaver: boolean
          created_at: string
        }
        Insert: {
          id?: string
          household_id: string
          title: string
          is_screensaver?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          title?: string
          is_screensaver?: boolean
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'albums_household_id_fkey'
            columns: ['household_id']
            isOneToOne: false
            referencedRelation: 'households'
            referencedColumns: ['id']
          }
        ]
      }
      media: {
        Row: {
          id: string
          household_id: string
          type: string
          storage_path: string
          thumbnail_path: string | null
          duration_seconds: number | null
          file_size_bytes: number
          album_id: string | null
          uploaded_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          household_id: string
          type: string
          storage_path: string
          thumbnail_path?: string | null
          duration_seconds?: number | null
          file_size_bytes: number
          album_id?: string | null
          uploaded_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          household_id?: string
          type?: string
          storage_path?: string
          thumbnail_path?: string | null
          duration_seconds?: number | null
          file_size_bytes?: number
          album_id?: string | null
          uploaded_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'media_household_id_fkey'
            columns: ['household_id']
            isOneToOne: false
            referencedRelation: 'households'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_album_id_fkey'
            columns: ['album_id']
            isOneToOne: false
            referencedRelation: 'albums'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_uploaded_by_fkey'
            columns: ['uploaded_by']
            isOneToOne: false
            referencedRelation: 'members'
            referencedColumns: ['id']
          }
        ]
      }
      push_subscriptions: {
        Row: {
          id: string
          member_id: string
          household_id: string
          endpoint: string
          p256dh: string
          auth: string
          user_agent: string | null
          created_at: string
        }
        Insert: {
          id?: string
          member_id: string
          household_id: string
          endpoint: string
          p256dh: string
          auth: string
          user_agent?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          member_id?: string
          household_id?: string
          endpoint?: string
          p256dh?: string
          auth?: string
          user_agent?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'push_subscriptions_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'members'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'push_subscriptions_household_id_fkey'
            columns: ['household_id']
            isOneToOne: false
            referencedRelation: 'households'
            referencedColumns: ['id']
          }
        ]
      }
      notification_preferences: {
        Row: {
          id: string
          member_id: string
          event_reminders: boolean
          event_reminder_minutes: number
          task_digest: boolean
          task_digest_time: string
          quiet_hours_start: string | null
          quiet_hours_end: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          member_id: string
          event_reminders?: boolean
          event_reminder_minutes?: number
          task_digest?: boolean
          task_digest_time?: string
          quiet_hours_start?: string | null
          quiet_hours_end?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          member_id?: string
          event_reminders?: boolean
          event_reminder_minutes?: number
          task_digest?: boolean
          task_digest_time?: string
          quiet_hours_start?: string | null
          quiet_hours_end?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'notification_preferences_member_id_fkey'
            columns: ['member_id']
            isOneToOne: true
            referencedRelation: 'members'
            referencedColumns: ['id']
          }
        ]
      }
      sent_notifications: {
        Row: {
          id: string
          event_id: string | null
          member_id: string
          notification_type: string
          sent_at: string
        }
        Insert: {
          id?: string
          event_id?: string | null
          member_id: string
          notification_type: string
          sent_at?: string
        }
        Update: {
          id?: string
          event_id?: string | null
          member_id?: string
          notification_type?: string
          sent_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'sent_notifications_event_id_fkey'
            columns: ['event_id']
            isOneToOne: false
            referencedRelation: 'events'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'sent_notifications_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'members'
            referencedColumns: ['id']
          }
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
  }
}

export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row']
export type InsertTables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Insert']
export type UpdateTables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Update']

// Convenience types
export type Household = Tables<'households'>
export type Member = Tables<'members'>
export type Event = Tables<'events'>
export type Task = Tables<'tasks'>
export type TaskCompletion = Tables<'task_completions'>
export type List = Tables<'lists'>
export type ListItem = Tables<'list_items'>
export type HouseholdInvite = Tables<'household_invites'>
export type Reward = Tables<'rewards'>
export type RewardRedemption = Tables<'reward_redemptions'>
export type DeviceLink = Tables<'device_links'>

export type Album = Tables<'albums'>
export type Media = Tables<'media'>
export type MediaType = 'photo' | 'video'

export type PushSubscription = Tables<'push_subscriptions'>
export type NotificationPreferences = Tables<'notification_preferences'>
export type SentNotification = Tables<'sent_notifications'>
export type NotificationType = 'event_reminder' | 'task_digest'

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack'
export type RecipeSource = 'manual' | 'ai_generated' | 'imported'
export interface RecipeIngredient { item: string; quantity: string; unit: string }
export type Recipe = Tables<'recipes'>
export type Meal = Tables<'meals'>
