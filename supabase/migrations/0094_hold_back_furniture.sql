-- Hold the three furniture pieces back from the Desk Finds shop until the Workspace view exists.
-- The shelf, plant stand and reading chair are wall and floor pieces; the Desktop view is top-down,
-- so a member could buy one and never see it (Desk Finds item art notes, "Furniture visibility").
--
-- is_active = false takes an item out of the shop (spend_deskbits only sells active items) but keeps
-- the row, so anyone who already owns one keeps it and it stays usable once Workspace ships.
-- No prices, ownership rows or ledger entries change. To bring them back later:
--   update public.shop_items set is_active = true where category = 'furniture';
update public.shop_items
   set is_active = false
 where key in ('floating_shelf_with_books', 'window_plant_stand', 'corner_reading_chair')
   and is_active;
