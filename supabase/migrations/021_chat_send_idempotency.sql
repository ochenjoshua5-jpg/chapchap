-- A client key is stable across a lost response and subsequent retries. Receipt
-- creation and the message write share the same transaction and a per-key lock.
create table public.chapchap_chat_send_receipts (
  sender_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null,
  convo_id uuid not null references public.chapchap_chat_convos(id) on delete cascade,
  payload_hash bytea not null,
  message_id uuid not null,
  rev bigint not null,
  sent_at timestamptz not null,
  primary key (sender_id, client_id)
);
alter table public.chapchap_chat_send_receipts enable row level security;
revoke all on public.chapchap_chat_send_receipts from public, anon, authenticated;

create function public.chapchap_chat_send_message_idempotent(
  p_convo_id uuid, p_message jsonb, p_client_id uuid
) returns table(message_id uuid, rev bigint, sent_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_receipt public.chapchap_chat_send_receipts%rowtype;
  v_sent record;
  v_hash bytea;
begin
  if v_user is null then raise exception using message = 'CHAPCHAP_CHAT_NOT_AUTHORIZED'; end if;
  if p_client_id is null or jsonb_typeof(p_message) is distinct from 'object' then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  if not exists (select 1 from public.chapchap_chat_members m where m.convo_id = p_convo_id and m.user_id = v_user) then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_CONVO';
  end if;
  v_hash := sha256(convert_to(p_message::text, 'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':' || p_client_id::text, 0));
  select * into v_receipt from public.chapchap_chat_send_receipts r
    where r.sender_id = v_user and r.client_id = p_client_id;
  if found then
    if v_receipt.convo_id <> p_convo_id or v_receipt.payload_hash <> v_hash then
      raise exception using message = 'CHAPCHAP_CHAT_IDEMPOTENCY_CONFLICT';
    end if;
    return query select v_receipt.message_id, v_receipt.rev, v_receipt.sent_at;
    return;
  end if;
  select * into v_sent from public.chapchap_chat_send_message(p_convo_id, p_message);
  insert into public.chapchap_chat_send_receipts(sender_id,client_id,convo_id,payload_hash,message_id,rev,sent_at)
    values (v_user,p_client_id,p_convo_id,v_hash,v_sent.message_id,v_sent.rev,v_sent.sent_at);
  return query select v_sent.message_id, v_sent.rev, v_sent.sent_at;
end $$;
revoke all on function public.chapchap_chat_send_message_idempotent(uuid,jsonb,uuid) from public, anon;
grant execute on function public.chapchap_chat_send_message_idempotent(uuid,jsonb,uuid) to authenticated;

create function public.chapchap_chat_send_message_batch_idempotent(p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_convo uuid;
  v_client uuid;
  v_sent record;
  v_result jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 100 then
    raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    begin
      v_convo := (v_item->>'convoId')::uuid;
      v_client := (v_item->>'clientMessageId')::uuid;
    exception when others then
      raise exception using message = 'CHAPCHAP_CHAT_INVALID_REQUEST';
    end;
    select * into v_sent from public.chapchap_chat_send_message_idempotent(v_convo, v_item->'message', v_client);
    v_result := v_result || jsonb_build_array(jsonb_build_object('convoId',v_convo,'messageId',v_sent.message_id,'rev',v_sent.rev,'sentAt',v_sent.sent_at));
  end loop;
  return v_result;
end $$;
revoke all on function public.chapchap_chat_send_message_batch_idempotent(jsonb) from public, anon;
grant execute on function public.chapchap_chat_send_message_batch_idempotent(jsonb) to authenticated;
