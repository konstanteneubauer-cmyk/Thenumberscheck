CREATE OR REPLACE FUNCTION public.tnc_owner_list_deputies()
 RETURNS TABLE(user_id uuid, alias text, email text, status text, created_at timestamp with time zone, activated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM tnc_private.platform_admins p
    WHERE p.user_id = auth.uid() AND p.admin_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    p.user_id,
    coalesce(a.alias, i.alias) AS alias,
    coalesce(u.email, i.email)::text AS email,
    'active'::text AS status,
    coalesce(i.created_at, p.created_at) AS created_at,
    coalesce(i.activated_at, p.created_at) AS activated_at
  FROM tnc_private.platform_admins p
  LEFT JOIN tnc_private.login_aliases a ON a.user_id = p.user_id
  LEFT JOIN auth.users u ON u.id = p.user_id
  LEFT JOIN tnc_private.admin_invitations i
    ON i.activated_user_id = p.user_id OR i.invited_user_id = p.user_id
  WHERE p.admin_role = 'deputy'

  UNION ALL

  SELECT
    i.invited_user_id AS user_id,
    coalesce(a.alias, i.alias) AS alias,
    i.email::text,
    'pending'::text AS status,
    i.created_at,
    NULL::timestamptz AS activated_at
  FROM tnc_private.admin_invitations i
  LEFT JOIN tnc_private.login_aliases a ON a.user_id = i.invited_user_id
  WHERE i.revoked_at IS NULL
    AND i.activated_at IS NULL
    AND i.invited_user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM tnc_private.platform_admins p WHERE p.user_id = i.invited_user_id
    )

  UNION ALL

  SELECT
    coalesce(i.activated_user_id, i.invited_user_id) AS user_id,
    i.alias,
    i.email::text,
    'revoked'::text AS status,
    i.created_at,
    i.activated_at
  FROM tnc_private.admin_invitations i
  JOIN auth.users u ON u.id = coalesce(i.activated_user_id, i.invited_user_id)
  WHERE i.revoked_at IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM tnc_private.platform_admins p WHERE p.user_id = u.id
    )

  ORDER BY status ASC, created_at DESC;
END;
$function$
;
