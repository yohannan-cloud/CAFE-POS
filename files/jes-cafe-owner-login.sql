-- ============================================================
-- JES Cafe - set the real OWNER login (name + password)
-- Run this in the Supabase SQL editor when you want to change the
-- owner's email, display name or password. Safe to run again.
--
-- WHERE THE OWNER LOGIN LIVES
--   The login is a normal Supabase Auth account (Authentication -> Users).
--   There is no owner name/password stored anywhere inside the app, so this
--   file and the Supabase dashboard are the only places that set it.
--
-- HOW TO USE
--   1. Change the three values below to the real owner details.
--   2. Press Run.
--   3. Sign in on the app with that email + password.
--
-- If the account does not exist yet, this creates it, confirms the email and
-- gives it the owner role. If it already exists, this replaces its password
-- and name and makes sure the role is "owner".
-- ============================================================

do $$
declare
  -- ============ EDIT THESE THREE LINES ============
  -- v_email    = the OWNER EMAIL. This is the login name typed on the
  --              sign-in screen (the "Email" box).
  -- v_password = the password typed on the sign-in screen.
  -- v_name     = name shown on screen and on the owner dashboard.
  --
  -- The real values are NOT stored in this file on purpose: keep the project
  -- free of login details. Type them here, run the script, then do not save
  -- them back into the file.
  v_email    text := 'owner@example.com';   -- <<< owner's email = login name
  v_password text := 'change-me-8-chars';   -- <<< owner's password (8+ characters)
  v_name     text := 'Owner';              -- <<< name shown on screen
  -- ================================================
  v_id uuid;
begin
  if btrim(v_email) = '' or position('@' in v_email) = 0 then
    raise exception 'Put the real owner email in v_email first';
  end if;
  if length(v_password) < 8 then
    raise exception 'The password must be at least 8 characters';
  end if;

  select id into v_id from auth.users where lower(email) = lower(btrim(v_email)) limit 1;

  if v_id is null then
    v_id := gen_random_uuid();

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) values (
      '00000000-0000-0000-0000-000000000000',
      v_id,
      'authenticated',
      'authenticated',
      lower(btrim(v_email)),
      crypt(v_password, gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', v_name),
      '', '', '', ''
    );

    -- Some Supabase versions keep an identities row; password sign-in works
    -- without it, so a failure here must not stop the script.
    begin
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), v_id, v_id::text,
              jsonb_build_object('sub', v_id::text, 'email', lower(btrim(v_email))),
              'email', now(), now(), now());
    exception when others then
      null;
    end;
  else
    update auth.users
    set encrypted_password = crypt(v_password, gen_salt('bf')),
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        updated_at = now(),
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
                             || jsonb_build_object('full_name', v_name)
    where id = v_id;
  end if;

  -- Profile: the name shown on screen and the owner role.
  insert into public.profiles (id, full_name, role)
  values (v_id, v_name, 'owner')
  on conflict (id) do update
    set full_name = excluded.full_name,
        role = 'owner';

  raise notice 'Owner login is ready for %', v_email;
end;
$$;

-- Confirm it: exactly one owner should be listed.
select u.email, p.full_name, p.role
from public.profiles p
join auth.users u on u.id = p.id
order by p.role, u.email;
