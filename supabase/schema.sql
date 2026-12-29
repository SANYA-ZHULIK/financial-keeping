-- ============================================================================
-- FinFlow Personal Finance — Supabase Schema & Belarusbank SMS Ingest RPC
-- Paste this entire script into Supabase -> SQL Editor -> New Query -> Run.
--
-- IMPORTANT: Replace 'CHANGE_ME_TO_YOUR_SECRET_KEY' below with your own
-- private password/token BEFORE clicking Run!
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Private config table (stores hashed sync secret; never exposed directly)
create table if not exists public.finflow_config (
  id int primary key check (id = 1),
  secret_hash text not null,
  updated_at timestamptz not null default now()
);

-- Set or update your personal secret key (REPLACE THE VALUE BELOW!)
insert into public.finflow_config (id, secret_hash)
values (1, encode(digest('CHANGE_ME_TO_YOUR_SECRET_KEY', 'sha256'), 'hex'))
on conflict (id) do update
  set secret_hash = excluded.secret_hash,
      updated_at = now();

-- 2. Synced app state snapshot (plans, goals, bills, transactions, settings)
create table if not exists public.finflow_state (
  id int primary key check (id = 1),
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 3. Incoming bank SMS queue (populated automatically by iPhone Shortcuts)
create table if not exists public.finflow_sms_inbox (
  id uuid primary key default gen_random_uuid(),
  sender text not null default 'Belarusbank',
  raw_text text not null,
  tx_type text not null check (tx_type in ('expense', 'income', 'unknown')),
  amount numeric(12, 2),
  currency text not null default 'BYN',
  category_id text not null default 'other',
  note text not null default '',
  card_balance numeric(12, 2),
  tx_date date not null default ((now() at time zone 'Europe/Minsk')::date),
  processed boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_finflow_sms_unprocessed
  on public.finflow_sms_inbox (processed, created_at);

-- Lock down all tables via RLS with ZERO public policies.
-- Only our SECURITY DEFINER RPC functions (which verify p_secret) can access them.
alter table public.finflow_config enable row level security;
alter table public.finflow_state enable row level security;
alter table public.finflow_sms_inbox enable row level security;

-- Helper: verify secret key
create or replace function public._finflow_check_secret(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_expected text;
  v_given text;
begin
  if p_secret is null or length(trim(p_secret)) < 6 then
    return false;
  end if;
  select secret_hash into v_expected from public.finflow_config where id = 1;
  if v_expected is null then
    return false;
  end if;
  v_given := encode(digest(p_secret, 'sha256'), 'hex');
  return v_given = v_expected;
end;
$$;

-- Helper: auto-categorize Belarusbank merchant/SMS text
create or replace function public._finflow_guess_category(p_text text, p_type text)
returns text
language plpgsql
immutable
as $$
declare
  u text := upper(coalesce(p_text, ''));
  v_mcc text[];
begin
  if p_type = 'income' then
    if u ~ '(ZARPLAT|ЗАРПЛАТ|AVANS|АВАНС|SALARY)' then return 'salary'; end if;
    if u ~ '(CASHBACK|КЭШБЭК|BONUS|БОНУС|PROCENT|ПРОЦЕНТ)' then return 'cashback'; end if;
    return 'other_inc';
  end if;

  -- Check MCC code if present in bank SMS/alert
  v_mcc := regexp_match(u, 'MCC[:\s#]*([0-9]{4})');
  if v_mcc is not null then
    case v_mcc[1]
      when '5411', '5422', '5441', '5451', '5462', '5499' then return 'groceries';
      when '5811', '5812', '5813', '5814' then return 'cafes';
      when '4111', '4112', '4121', '4131', '4784', '5541', '5542', '7523' then return 'transport';
      when '5912', '8011', '8021', '8042', '8062', '8071', '8099' then return 'health';
      when '5200', '5211', '5251', '5712', '5719', '4814', '4899', '4900' then return 'home';
      when '7832', '7922', '7941', '7991', '7997', '7999', '5815', '5816' then return 'leisure';
      when '5300', '5311', '5331', '5611', '5621', '5651', '5661', '5691', '5732', '5941', '5977' then return 'shopping';
      else null;
    end case;
  end if;

  -- Groceries (Belarus popular chains)
  if u ~ '(EVROOPT|ЕВРООПТ|SOSEDI|СОСЕДИ|SANTA|САНТА|GIPPO|ГИППО|KORONA|КОРОНА|GREEN|ГРИН|ALMI|АЛМИ|VITALUR|ВИТАЛЮР|HIT|ХИТ|GROSHYK|ГРОШЫК|BELMARKET|БЕЛМАРКЕТ|PROSTOR|ПРОСТОР|MART INN|DOBRONOM|ДОБРОНОМ|KOPEECHKA|КОПЕЕЧКА|MAGAZIN|PRODUKT|SUPERMARKET|BAKALE)' then
    return 'groceries';
  end if;

  -- Cafes & coffee
  if u ~ '(COFFEE|КОФЕ|CAFE|КАФЕ|RESTORAN|РЕСТОРАН|KFC|MAK\.BY|BURGER|PIZZA|ПИЦЦА|DOMINO|DODO|ДОДО|SUSHI|СУШИ|SHAVERMA|ШАУРМА|BAR |БАР |BISTRO|БИСТРО|PEKARNYA|ПЕКАРН|COFIX|SURF|PARAGRAPH)' then
    return 'cafes';
  end if;

  -- Transport & fuel
  if u ~ '(YANDEX|ЯНДЕКС|UBER|TAXI|ТАКСИ|BELARUSNEFT|БЕЛОРУСНЕФТЬ|AZS|АЗС|LUKOIL|ЛУКОЙЛ|GAZPROM|ГАЗПРОМ|A-100|А-100|METRO|МЕТРО|MINSKTRANS|МИНСКТРАНС|OPLATI|ОПЛАТИ|BZD|БЖД|RW\.BY|PARKING|ПАРКОВК)' then
    return 'transport';
  end if;

  -- Health & pharmacy
  if u ~ '(APTEKA|АПТЕК|PHARM|ФАРМ|ADEL|АДЕЛЬ|DOKTOR|ДОКТОР|CLINIC|КЛИНИК|MED|МЕД|STOMAT|СТОМАТ|INVITRO|SYNLAB|ЛОДЭ|LODE)' then
    return 'health';
  end if;

  -- Shopping & marketplaces
  if u ~ '(WILDBERRIES|WB|OZON|ОЗОН|21VEK|21ВЕК|5ELEMENT|5 ЭЛЕМЕНТ|MILA|МИЛА|OSTROV CHISTOTY|ОСТРОВ ЧИСТОТЫ|ZARA|MARK FORMELLE|CONTE|MEGATOP|BELWEST|KARI|FIX PRICE|ФИКС ПРАЙС|UNIQLO|DETMIR|ALIEXPRESS)' then
    return 'shopping';
  end if;

  -- Home & utilities / telecom
  if u ~ '(ERIP|ЕРИП|KOMMUNAL|КОММУНАЛ|BELTELECOM|БЕЛТЕЛЕКОМ|MTS|МТС|A1 |А1 |LIFE:\)|OMA|ОМА|MILE|МАТЕРИК|MATERIK|JYSK|AMI MEBEL)' then
    return 'home';
  end if;

  -- Leisure
  if u ~ '(KINO|КИНО|SILVER SCREEN|MOJO|FALCON|STEAM|PLAYSTATION|SPOTIFY|NETFLIX|YANDEX PLUS|TIKTOK|CONCERT|TEATR|ТЕАТР|GYM|ФИТНЕС|FITNESS)' then
    return 'leisure';
  end if;

  return 'other';
end;
$$;

-- RPC 1: Ping / connection check from FinFlow settings
create or replace function public.finflow_ping(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._finflow_check_secret(p_secret) then
    raise exception 'Unauthorized' using errcode = '28000';
  end if;

  return jsonb_build_object(
    'ok', true,
    'server_time', now(),
    'pending_sms', (select count(*) from public.finflow_sms_inbox where not processed)
  );
end;
$$;

-- RPC 2: Ingest SMS from iPhone Shortcuts (Belarusbank Latin & Cyrillic + Apple Pay dedupe)
create or replace function public.finflow_ingest_sms(
  p_secret text,
  p_text text,
  p_sender text default 'Belarusbank'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean text := trim(coalesce(p_text, ''));
  v_upper text := upper(v_clean);
  v_sender text := coalesce(nullif(trim(p_sender), ''), 'Belarusbank');
  v_type text := 'unknown';
  v_amount numeric(12, 2);
  v_balance numeric(12, 2);
  v_amt_match text[];
  v_bal_match text[];
  v_place_match text[];
  v_note text := '';
  v_norm_note text := '';
  v_cat text := 'other';
  v_is_bank_sms boolean := false;
  v_dup_row record;
  v_new_id uuid;
begin
  if not public._finflow_check_secret(p_secret) then
    raise exception 'Unauthorized' using errcode = '28000';
  end if;

  -- Serialize concurrent Apple Pay + Belarusbank SMS webhook calls to prevent race-condition duplicates
  perform pg_advisory_xact_lock(hashtext('finflow_ingest_sms'));

  if length(v_clean) < 5 then
    return jsonb_build_object('ok', false, 'reason', 'empty_sms');
  end if;

  -- Ignore OTP / 3DS confirmation codes so they never pollute transactions
  if v_upper ~ '(KOD|КОД|PAROL|ПАРОЛЬ|3-D|3DS|OTP|NIKOMU NE SOOBSCH|НИКОМУ НЕ СООБЩ)' and not (v_upper ~ '(OSTATOK|ОСТАТОК|DOSTUPNO|ДОСТУПНО|SPISANIE|СПИСАНИЕ|OPLATA|ОПЛАТА|ZACHISLENIE|ЗАЧИСЛЕНИЕ)') then
    return jsonb_build_object('ok', true, 'ignored', true, 'reason', 'otp_code');
  end if;

  -- Determine transaction type (income vs expense, Latin & Cyrillic).
  -- Check unmistakable income keywords first, then explicit debit keywords (so "OPLATA KREDITA"
  -- or "OPLATA ... POPOLNENIE MTS" is never misclassified as income), then generic credit/top-up.
  if v_upper ~ '(ZACHISL|ЗАЧИСЛ|VOZVR|ВОЗВР|OTMENA|ОТМЕНА|POSTUPL|ПОСТУПЛ|PRIHOD|ПРИХОД|PEREVOD NA KART|ПЕРЕВОД НА КАРТ|POPOLNENIE KART|ПОПОЛНЕНИЕ КАРТ)' then
    v_type := 'income';
  elsif v_upper ~ '(OPLATA|ОПЛАТ|SPISAN|СПИСАН|POKUPK|ПОКУПК|NALICHN|НАЛИЧН|VYDACHA|ВЫДАЧА|PEREVOD|ПЕРЕВОД|DEBIT|РАСХОД|СНЯТИЕ|SNYATIE|PLATEZH|ПЛАТЕЖ)' then
    v_type := 'expense';
  elsif v_upper ~ '(POPOLN|ПОПОЛН|CREDIT)' then
    v_type := 'income';
  end if;

  -- Extract card balance first (OSTATOK / DOSTUPNO / OST / BALANS)
  v_bal_match := regexp_match(v_clean, '(?:OSTATOK|OST\.?|DOSTUPNO|BALANS|ОСТАТОК|ОСТ\.?|ДОСТУПНО|БАЛАНС)[:\s]*([0-9][0-9[:space:]]*(?:[.,][0-9]{1,2})?)', 'i');
  if v_bal_match is not null then
    v_balance := replace(regexp_replace(v_bal_match[1], '[[:space:]]+', '', 'g'), ',', '.')::numeric(12, 2);
  end if;

  -- Extract operation amount (supports both "14,90 BYN" and Apple Pay "BYN 14,90", avoiding DD.MM.YYYY dates)
  v_amt_match := regexp_match(v_clean, '(?:SUMMA|СУММА)[:\s]*(?:BYN|BR)?\s*([0-9][0-9[:space:]]*(?:[.,][0-9]{1,2})?)', 'i');
  if v_amt_match is null then
    v_amt_match := regexp_match(v_clean, '(?:OPLATA|ОПЛАТА|SPISANIE|СПИСАНИЕ|ZACHISLENIE|ЗАЧИСЛЕНИЕ|POPOLNENIE|ПОПОЛНЕНИЕ)[:\s]*(?:BYN|BR)?\s*([0-9][0-9[:space:]]*(?:[.,][0-9]{1,2})?)\s*(?:BYN|BR|БР|Р\.?)', 'i');
  end if;
  if v_amt_match is null then
    v_amt_match := regexp_match(v_clean, '([0-9][0-9[:space:]]*(?:[.,][0-9]{1,2})?)\s*(?:BYN|BR)', 'i');
  end if;
  if v_amt_match is null then
    v_amt_match := regexp_match(v_clean, '(?:BYN|BR)\s*([0-9][0-9[:space:]]*(?:[.,][0-9]{1,2})?)', 'i');
  end if;
  if v_amt_match is not null then
    v_amount := replace(regexp_replace(v_amt_match[1], '[[:space:]]+', '', 'g'), ',', '.')::numeric(12, 2);
  end if;

  -- Default to expense if we found a BYN amount without an explicit income keyword
  if v_type = 'unknown' and v_amount is not null then
    v_type := 'expense';
  end if;

  v_is_bank_sms := (v_sender <> 'ApplePay') and (
    v_balance is not null
    or v_upper ~ '(OSTATOK|OST\.?|DOSTUPNO|MCC[:\s#]*[0-9]{4}|DATA\s+[0-9]{2}\.[0-9]{2}\.[0-9]{4}|KARTA|КАРТА)'
  );
  if not v_is_bank_sms and v_sender = 'Belarusbank' and v_upper ~ 'BYN\s+BYN' then
    v_sender := 'ApplePay';
  end if;

  -- Extract & clean merchant / place BEFORE deduplication:
  -- 1) Belarusbank SMS format: "... DATA 24.12.2026 23:15:13 A1.BY>MINSK>BY MCC:4814 ..."
  -- 2) Explicit "Место: ..."
  -- 3) Apple Pay format: "OPLATA 12,50 BYN EVROOPT" or "14,90 BYN BYN Shop ..."
  v_place_match := regexp_match(v_clean, '(?:DATA|ДАТА)\s+[0-9]{2}\.[0-9]{2}\.[0-9]{4}(?:\s+[0-9]{2}:[0-9]{2}(?::[0-9]{2})?)?\s+(.+?)(?:\s+MCC[:\s]|\s+OSTATOK|\s+OST\.?|\s+DOSTUPNO|\s+ОСТАТОК|$)', 'i');
  if v_place_match is null then
    v_place_match := regexp_match(v_clean, '(?:MESTO|МЕСТО)[:\s]+([^\n]+)', 'i');
  end if;
  if v_place_match is null then
    v_place_match := regexp_match(v_clean, '(?:BYN|BR)[,;\s]+([^;\n]+?)(?:\s+(?:KARTA|КАРТА|MCC|OSTATOK|OST|DOSTUPNO|ОСТАТОК|ДОСТУПНО)|$)', 'i');
  end if;
  if v_place_match is not null then
    v_note := trim(v_place_match[1]);
    -- Strip ">CITY>BY..." suffix from Belarusbank terminal descriptors
    v_note := regexp_replace(v_note, '>[A-ZА-ЯЁ0-9\s._/-]+>[A-Z]{2}.*$', '', 'i');
    -- Strip duplicated leading "BYN " / "BR " from Apple Pay shortcut templates
    v_note := regexp_replace(v_note, '^(?:BYN|BR)\s+', '', 'i');
    -- Remove stray quotes and normalize whitespace
    v_note := regexp_replace(v_note, '["''`«»]', '', 'g');
    v_note := left(regexp_replace(trim(both ' .,' from v_note), '\s+', ' ', 'g'), 60);
    if upper(v_note) ~ '^KARTA\s*#' then
      v_note := '';
    end if;
  end if;
  if v_note = '' then
    v_note := case when v_type = 'income' then 'Зачисление (Беларусбанк)' else 'Оплата (Беларусбанк)' end;
  end if;

  v_norm_note := lower(regexp_replace(v_note, '[^a-zа-яё0-9]+', '', 'gi'));
  v_cat := public._finflow_guess_category(v_clean, v_type);

  -- Deduplicate:
  -- 1) Identical raw_text within 15 minutes
  -- 2) Same amount + tx_type within 25 seconds (accidental shortcut double-fire, preserves real repeat purchases)
  -- 3) Same amount + tx_type within 15 minutes across different sources (Apple Pay + delayed Bank SMS)
  --    or matching normalized merchant name
  select id, processed, category_id, note, card_balance, sender
  into v_dup_row
  from public.finflow_sms_inbox
  where created_at > now() - interval '15 minutes'
    and (
      raw_text = v_clean
      or (
        v_amount is not null
        and amount = v_amount
        and tx_type = v_type
        and not (card_balance is not null and v_balance is not null and card_balance <> v_balance)
        and (
          created_at > now() - interval '25 seconds'
          or sender <> v_sender
          or ((card_balance is null) <> (v_balance is null))
        )
      )
    )
  order by created_at desc
  limit 1;

  if v_dup_row.id is not null then
    -- Enrich queued Apple Pay entry when richer Belarusbank SMS (MCC category / balance) arrives second
    if not v_dup_row.processed and v_is_bank_sms then
      update public.finflow_sms_inbox
      set category_id = case when category_id = 'other' and v_cat <> 'other' then v_cat else category_id end,
          card_balance = coalesce(card_balance, v_balance),
          note = case when note ~* '^(BYN|BR)\s+' or note in ('Оплата (Беларусбанк)', 'Зачисление (Беларусбанк)') then v_note else note end
      where id = v_dup_row.id;
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'id', v_dup_row.id);
  end if;

  insert into public.finflow_sms_inbox (
    sender, raw_text, tx_type, amount, currency, category_id, note, card_balance
  )
  values (
    v_sender,
    v_clean,
    v_type,
    v_amount,
    'BYN',
    v_cat,
    v_note,
    v_balance
  )
  returning id into v_new_id;

  return jsonb_build_object(
    'ok', true,
    'id', v_new_id,
    'tx_type', v_type,
    'amount', v_amount,
    'category_id', v_cat,
    'note', v_note,
    'card_balance', v_balance
  );
end;
$$;

-- RPC 3: Pull synced state + pending bank SMS into FinFlow app
create or replace function public.finflow_pull(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_state jsonb;
  v_updated timestamptz;
  v_pending jsonb;
begin
  if not public._finflow_check_secret(p_secret) then
    raise exception 'Unauthorized' using errcode = '28000';
  end if;

  select payload, updated_at into v_state, v_updated
  from public.finflow_state where id = 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'sender', sender,
    'raw_text', raw_text,
    'tx_type', tx_type,
    'amount', amount,
    'category_id', category_id,
    'note', note,
    'card_balance', card_balance,
    'tx_date', tx_date,
    'created_at', created_at
  ) order by created_at asc), '[]'::jsonb)
  into v_pending
  from public.finflow_sms_inbox
  where not processed;

  return jsonb_build_object(
    'ok', true,
    'state', v_state,
    'updated_at', v_updated,
    'pending_sms', v_pending
  );
end;
$$;

-- RPC 4: Push updated app state + acknowledge processed SMS IDs
create or replace function public.finflow_push(
  p_secret text,
  p_state jsonb,
  p_ack_sms_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._finflow_check_secret(p_secret) then
    raise exception 'Unauthorized' using errcode = '28000';
  end if;

  insert into public.finflow_state (id, payload, updated_at)
  values (1, coalesce(p_state, '{}'::jsonb), now())
  on conflict (id) do update
    set payload = excluded.payload,
        updated_at = now();

  if array_length(p_ack_sms_ids, 1) > 0 then
    update public.finflow_sms_inbox
    set processed = true
    where id = any(p_ack_sms_ids);
  end if;

  return jsonb_build_object('ok', true, 'updated_at', now());
end;
$$;

-- Allow anon role to invoke only our secret-protected RPC endpoints
grant usage on schema public to anon, authenticated;

revoke all on public.finflow_config from anon, authenticated;
revoke all on public.finflow_state from anon, authenticated;
revoke all on public.finflow_sms_inbox from anon, authenticated;

grant execute on function public.finflow_ping(text) to anon, authenticated;
grant execute on function public.finflow_ingest_sms(text, text, text) to anon, authenticated;
grant execute on function public.finflow_pull(text) to anon, authenticated;
grant execute on function public.finflow_push(text, jsonb, uuid[]) to anon, authenticated;

notify pgrst, 'reload schema';
