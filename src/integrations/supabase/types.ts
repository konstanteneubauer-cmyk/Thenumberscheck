export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      admin_company_audit: {
        Row: {
          action: string
          actor_user_id: string
          after_values: NonNullable<Json>
          before_values: NonNullable<Json>
          company_id: string
          created_at: string
          id: string
          target_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_user_id: string
          after_values: NonNullable<Json>
          before_values: NonNullable<Json>
          company_id: string
          created_at?: string
          id?: string
          target_id: string
        }
        Update: {
          action?: string
          actor_user_id?: string
          after_values?: NonNullable<Json>
          before_values?: NonNullable<Json>
          company_id?: string
          created_at?: string
          id?: string
          target_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_company_audit_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      branch_members: {
        Row: {
          active: boolean
          branch_id: string
          created_at: string | null
          created_by: string | null
          must_change_password: boolean
          password_changed_at: string | null
          password_reset_generation: string | null
          revoked_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          branch_id: string
          created_at?: string | null
          created_by?: string | null
          must_change_password?: boolean
          password_changed_at?: string | null
          password_reset_generation?: string | null
          revoked_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          active?: boolean
          branch_id?: string
          created_at?: string | null
          created_by?: string | null
          must_change_password?: boolean
          password_changed_at?: string | null
          password_reset_generation?: string | null
          revoked_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "branch_members_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          area_sqm: number | null
          capacity_counts: NonNullable<Json>
          city: string | null
          company_id: string
          created_at: string | null
          id: string
          name: string
          postal_code: string | null
        }
        ComputedFields: never
        Insert: {
          area_sqm?: number | null
          capacity_counts?: NonNullable<Json>
          city?: string | null
          company_id: string
          created_at?: string | null
          id?: string
          name: string
          postal_code?: string | null
        }
        Update: {
          area_sqm?: number | null
          capacity_counts?: NonNullable<Json>
          city?: string | null
          company_id?: string
          created_at?: string | null
          id?: string
          name?: string
          postal_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "branches_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      closure_periods: {
        Row: {
          branch_id: string
          closed_reading_id: string
          company_id: string
          created_at: string
          created_by: string
          id: string
          note: string | null
          reading_type: string
          reopened_reading_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          closed_reading_id: string
          company_id: string
          created_at?: string
          created_by?: string
          id?: string
          note?: string | null
          reading_type: string
          reopened_reading_id: string
          updated_at?: string
        }
        Update: {
          branch_id?: string
          closed_reading_id?: string
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          note?: string | null
          reading_type?: string
          reopened_reading_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "closure_periods_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closure_periods_closed_reading_id_fkey"
            columns: ["closed_reading_id"]
            isOneToOne: false
            referencedRelation: "readings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closure_periods_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closure_periods_reopened_reading_id_fkey"
            columns: ["reopened_reading_id"]
            isOneToOne: false
            referencedRelation: "readings"
            referencedColumns: ["id"]
          },
        ]
      }
      companies: {
        Row: {
          created_at: string | null
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          name: string
        }
        Update: {
          created_at?: string | null
          id?: string
          name?: string
        }
        Relationships: []
      }
      company_members: {
        Row: {
          company_id: string
          created_at: string | null
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string | null
          role: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_members_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_setup: {
        Row: {
          branch_drafts: NonNullable<Json>
          company_id: string
          completed_at: string | null
          created_at: string
          current_step: number
          industry: string | null
          metric_config: Json | null
          other_capacity_label: string
          planned_branch_count: number | null
          setup_completed: boolean
          updated_at: string
          use_branch_managers: boolean
          use_regional_managers: boolean
        }
        ComputedFields: never
        Insert: {
          branch_drafts?: NonNullable<Json>
          company_id: string
          completed_at?: string | null
          created_at?: string
          current_step?: number
          industry?: string | null
          metric_config?: Json | null
          other_capacity_label?: string
          planned_branch_count?: number | null
          setup_completed?: boolean
          updated_at?: string
          use_branch_managers?: boolean
          use_regional_managers?: boolean
        }
        Update: {
          branch_drafts?: NonNullable<Json>
          company_id?: string
          completed_at?: string | null
          created_at?: string
          current_step?: number
          industry?: string | null
          metric_config?: Json | null
          other_capacity_label?: string
          planned_branch_count?: number | null
          setup_completed?: boolean
          updated_at?: string
          use_branch_managers?: boolean
          use_regional_managers?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "company_setup_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      materials: {
        Row: {
          active: boolean
          company_id: string
          created_at: string | null
          id: string
          name: string
          unit: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          company_id: string
          created_at?: string | null
          id?: string
          name: string
          unit: string
        }
        Update: {
          active?: boolean
          company_id?: string
          created_at?: string | null
          id?: string
          name?: string
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "materials_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      order_plans: {
        Row: {
          article: string
          branch_id: string
          company_id: string
          created_at: string
          created_by: string
          distribution_cost: number
          id: string
          quantity: number
          separate_shipping_cost: number
          status: string
          supplier: string
          unit: string
          updated_at: string
          window_end: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          article: string
          branch_id: string
          company_id: string
          created_at?: string
          created_by?: string
          distribution_cost: number
          id?: string
          quantity: number
          separate_shipping_cost: number
          status?: string
          supplier: string
          unit: string
          updated_at?: string
          window_end: string
          window_start: string
        }
        Update: {
          article?: string
          branch_id?: string
          company_id?: string
          created_at?: string
          created_by?: string
          distribution_cost?: number
          id?: string
          quantity?: number
          separate_shipping_cost?: number
          status?: string
          supplier?: string
          unit?: string
          updated_at?: string
          window_end?: string
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_plans_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_plans_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      purchases: {
        Row: {
          article: string
          base_unit: string
          branch_id: string
          company_id: string
          created_at: string
          created_by: string
          delivery_cost: number
          id: string
          pack_count: number
          price_basis: string
          price_total: number
          purchased_on: string
          supplier: string
          units_per_pack: number
          updated_at: string
          vat_rate: number
        }
        ComputedFields: never
        Insert: {
          article: string
          base_unit: string
          branch_id: string
          company_id: string
          created_at?: string
          created_by?: string
          delivery_cost: number
          id?: string
          pack_count: number
          price_basis: string
          price_total: number
          purchased_on: string
          supplier: string
          units_per_pack: number
          updated_at?: string
          vat_rate: number
        }
        Update: {
          article?: string
          base_unit?: string
          branch_id?: string
          company_id?: string
          created_at?: string
          created_by?: string
          delivery_cost?: number
          id?: string
          pack_count?: number
          price_basis?: string
          price_total?: number
          purchased_on?: string
          supplier?: string
          units_per_pack?: number
          updated_at?: string
          vat_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchases_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      readings: {
        Row: {
          branch_id: string
          created_at: string | null
          id: string
          material_id: string | null
          note: string | null
          photo_path: string | null
          reading_type: string
          recorded_at: string
          unit: string
          value: number
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string | null
          id?: string
          material_id?: string | null
          note?: string | null
          photo_path?: string | null
          reading_type: string
          recorded_at: string
          unit: string
          value: number
        }
        Update: {
          branch_id?: string
          created_at?: string | null
          id?: string
          material_id?: string | null
          note?: string | null
          photo_path?: string | null
          reading_type?: string
          recorded_at?: string
          unit?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "readings_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "readings_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_requests: {
        Row: {
          company_id: string | null
          company_name: string
          created_at: string
          email: string
          id: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          company_name: string
          created_at?: string
          email: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          company_id?: string | null
          company_name?: string
          created_at?: string
          email?: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "registration_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_shipping_quotes: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          id: string
          max_quantity: number
          shared_shipping_cost: number
          supplier: string
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          created_by?: string
          id?: string
          max_quantity: number
          shared_shipping_cost: number
          supplier: string
          unit: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          max_quantity?: number
          shared_shipping_cost?: number
          supplier?: string
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "supplier_shipping_quotes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      tnc_admin_company_workspace: {
        Args: { p_company_id: string }
        Returns: Json
      }
      tnc_admin_correct_branch: {
        Args: {
          p_area_sqm: number
          p_branch_id: string
          p_city: string
          p_company_id: string
        }
        Returns: undefined
      }
      tnc_admin_correct_branch_checked: {
        Args: {
          p_area_sqm: number
          p_branch_id: string
          p_city: string
          p_company_id: string
          p_expected_area_sqm: number
          p_expected_city: string
          p_expected_name: string
        }
        Returns: undefined
      }
      tnc_admin_correct_company: {
        Args: { p_company_id: string; p_name: string }
        Returns: undefined
      }
      tnc_admin_list_companies: {
        Args: Record<PropertyKey, never>
        Returns: {
          branch_count: number
          id: string
          name: string
        }[]
      }
      tnc_admin_role: { Args: Record<PropertyKey, never>; Returns: string }
      tnc_admin_team_workspace: {
        Args: { p_company_id: string }
        Returns: Json
      }
      tnc_approve_registration_request: {
        Args: { p_request_id: string }
        Returns: string
      }
      tnc_count_pending_registration_requests: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      tnc_create_company: { Args: { company_name: string }; Returns: string }
      tnc_delete_team_reader: {
        Args: { p_branch_id: string; p_user_id: string }
        Returns: undefined
      }
      tnc_get_own_login_alias: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      tnc_insert_checked_reading: {
        Args: { p_previous: Json; p_reading: Json }
        Returns: string
      }
      tnc_insert_reading_with_photo: {
        Args: { p_photo: string; p_previous: Json; p_reading: Json }
        Returns: string
      }
      tnc_is_platform_admin: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      tnc_jobs_workspace: {
        Args: { p_action?: Json; p_company_id: string; p_month?: string }
        Returns: Json
      }
      tnc_list_registration_requests: {
        Args: Record<PropertyKey, never>
        Returns: {
          company_id: string
          company_name: string
          created_at: string
          email: string
          id: string
          reviewed_at: string
          status: string
          user_id: string
        }[]
      }
      tnc_manage_checked_reading: {
        Args: {
          p_branch: string
          p_delete: boolean
          p_id: string
          p_neighbors: Json
          p_note: string
          p_old_note: string
          p_old_recorded_at: string
          p_old_value: number
          p_recorded_at: string
          p_value: number
        }
        Returns: boolean
      }
      tnc_manage_reading: {
        Args: {
          p_branch: string
          p_delete: boolean
          p_id: string
          p_note: string
          p_old_note: string
          p_old_recorded_at: string
          p_old_value: number
          p_recorded_at: string
          p_value: number
        }
        Returns: boolean
      }
      tnc_month_archive: { Args: { p_company_id: string }; Returns: Json }
      tnc_owner_list_deputies: {
        Args: Record<PropertyKey, never>
        Returns: {
          activated_at: string
          alias: string
          created_at: string
          email: string
          status: string
          user_id: string
        }[]
      }
      tnc_owner_prepare_delete_deputy: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      tnc_owner_revoke_deputy: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      tnc_owner_update_deputy_alias: {
        Args: { p_alias: string; p_user_id: string }
        Returns: undefined
      }
      tnc_reader_assert_password_change_session: {
        Args: { p_session_id: string; p_user_id: string }
        Returns: undefined
      }
      tnc_reader_complete_password_change: {
        Args: { p_session_id: string; p_user_id: string }
        Returns: undefined
      }
      tnc_reader_workspace: { Args: Record<PropertyKey, never>; Returns: Json }
      tnc_reading_photo: { Args: { p_id: string }; Returns: string }
      tnc_register_branch: {
        Args: {
          p_branch: Json
          p_company_id: string
          p_expected_updated_at: string
        }
        Returns: Json
      }
      tnc_reject_registration_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      tnc_rename_team_reader: {
        Args: {
          p_company_id: string
          p_expected_name: string
          p_name: string
          p_user_id: string
        }
        Returns: undefined
      }
      tnc_resolve_login_alias: {
        Args: { p_alias: string; p_password: string }
        Returns: string
      }
      tnc_save_company_settings: {
        Args: {
          p_company_id: string
          p_expected_name: string
          p_expected_updated_at: string
          p_name: string
          p_setup: Json
        }
        Returns: string
      }
      tnc_save_metrics: {
        Args: {
          p_company_id: string
          p_complete: boolean
          p_config: Json
          p_expected_updated_at: string
          p_materials: Json
        }
        Returns: string
      }
      tnc_set_own_login_alias: { Args: { p_alias: string }; Returns: undefined }
      tnc_submit_registration_request: {
        Args: { p_company_name: string }
        Returns: string
      }
      tnc_team_finalize_create: {
        Args: {
          p_alias: string
          p_branch_id: string
          p_leader_user_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      tnc_team_prepare_create: {
        Args: { p_alias: string; p_branch_id: string }
        Returns: string
      }
      tnc_team_prepare_password_reset: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      tnc_team_revoke_reader: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      tnc_team_workspace: { Args: Record<PropertyKey, never>; Returns: Json }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
