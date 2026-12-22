-- Wipe all test counting before the real count starts.
-- Keeps: the 2,297 FieldPro tools and everyone's logins.
-- Removes: every count, every spot (including "Other" places), final-check switches,
--          and any tools the crew added during testing.
delete from public.counts;
delete from public.areas;
delete from public.base_status;
delete from public.tools where fp_status = 'Added in count';
select (select count(*) from public.tools) as tools_left,
       (select count(*) from public.counts) as counts_left,
       (select count(*) from public.areas) as spots_left;
