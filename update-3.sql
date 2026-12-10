-- =====================================================================
-- White Flo CRM — оновлення 3 (після update-2.sql). Можна запускати повторно.
--   1. Фото з Telegram-групи: папка створюється через upsert за external_ref,
--      а для цього потрібен звичайний (не частковий) унікальний індекс.
--   2. Колір каналу в «Переписках»: Telegram синій, Viber фіолетовий,
--      кожен акаунт Instagram — свій колір.
-- =====================================================================

-- 1. Індекси для upsert (кілька рядків без external_ref дозволені: NULL не дублюється)
drop index if exists photo_folders_ext;
create unique index if not exists photo_folders_ext on photo_folders (external_ref);
drop index if exists photos_ext;
create unique index if not exists photos_ext on photos (external_ref);

-- 2. Колір каналу
alter table channels add column if not exists color text;
do $$ begin
  alter table channels add constraint channels_color_hex check (color is null or color ~ '^#[0-9A-Fa-f]{6}$');
exception when duplicate_object then null; end $$;
update channels set color = '#E0A106' where color is null and purpose <> 'photos' and kind = 'instagram' and (name ilike '%white%' or brand ilike '%white%');
update channels set color = '#E85D14' where color is null and purpose <> 'photos' and kind = 'instagram' and (name ilike '%broom%' or brand ilike '%broom%');
update channels set color = '#D93D7A' where color is null and purpose <> 'photos' and kind = 'instagram';
update channels set color = '#1787D9' where color is null and purpose <> 'photos' and kind = 'telegram';
update channels set color = '#7556E8' where color is null and purpose <> 'photos' and kind = 'viber';
update channels set color = '#3F51C9' where color is null and purpose <> 'photos' and kind = 'facebook';
