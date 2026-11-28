import { Migration } from '@mikro-orm/migrations';

export class Migration20261128135926 extends Migration {

  override name = 'Migration20261128135926';

  override up(): void | Promise<void> {
    this.addSql(`create sequence if not exists "ticket_key_seq" start 100;`);
    this.addSql(`create sequence if not exists "case_key_seq" start 100;`);
    this.addSql(`create table "attachment" ("id" varchar(255) not null, "owner_kind" varchar(255) not null, "owner_id" varchar(255) not null, "sha256" varchar(255) not null, "media_type" varchar(255) not null, "size" int not null, "data" bytea not null, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "attachment_owner_index" on "attachment" ("owner_kind", "owner_id");`);

    this.addSql(`create table "building_management" ("id" varchar(255) not null, "name" varchar(255) not null, "contact_name" varchar(255) null, "email" varchar(255) null, "phone" varchar(255) null, "emergency_line" varchar(255) null, primary key ("id"));`);

    this.addSql(`create table "city" ("id" varchar(255) not null, "pms_id" varchar(255) not null, "id_reference" varchar(255) not null, "parent" varchar(255) null, "nearby" jsonb not null default '[]', "operational_info" jsonb null, "name" varchar(255) not null, "country" varchar(255) not null, "tz" varchar(255) not null, "lat" double precision not null, "lng" double precision not null, "zoom" double precision not null, primary key ("id"));`);
    this.addSql(`alter table "city" add constraint "city_pms_id_unique" unique ("pms_id");`);
    this.addSql(`alter table "city" add constraint "city_name_unique" unique ("name");`);

    this.addSql(`create table "domain_event" ("id" varchar(255) not null, "type" varchar(255) not null, "at" timestamptz not null, "actor" jsonb not null, "ticket_id" varchar(255) null, "case_id" varchar(255) null, "conversation_id" varchar(255) null, "payload" jsonb not null, primary key ("id"));`);
    this.addSql(`create index "domain_event_ticket_id_index" on "domain_event" ("ticket_id");`);
    this.addSql(`create index "domain_event_case_id_index" on "domain_event" ("case_id");`);
    this.addSql(`create index "domain_event_conversation_id_index" on "domain_event" ("conversation_id");`);

    this.addSql(`create table "email" ("id" varchar(255) not null, "received_at" timestamptz not null, "from_name" varchar(255) not null, "from_email" varchar(255) not null, "to" jsonb not null, "cc" jsonb not null, "subject" varchar(255) not null, "body" text not null, "attachments" jsonb not null, "read" boolean not null, "mailbox" varchar(255) not null, primary key ("id"));`);
    this.addSql(`create index "email_received_at_index" on "email" ("received_at");`);

    this.addSql(`create table "knowledge_entry" ("id" varchar(255) not null, "status" varchar(255) not null, "ai_eligible" boolean not null, "links" jsonb not null, "place_ids" text[] not null, "latest_revision" int not null, primary key ("id"));`);

    this.addSql(`create table "manager" ("id" varchar(255) not null, "name" varchar(255) not null, "kind" varchar(255) not null, "refund_limit_eur" int not null default 100, "on_duty_phone" varchar(255) null, primary key ("id"));`);

    this.addSql(`create table "owner" ("id" varchar(255) not null, "name" varchar(255) not null, "email" varchar(255) not null, "language" varchar(255) not null, "approval_limit_eur" int not null, "emergency_rule" text null, "contract_ends_on" varchar(255) null, "who_pays" text null, "insurer" varchar(255) null, "policy_number" varchar(255) null, primary key ("id"));`);

    this.addSql(`create table "person" ("id" varchar(255) not null, "type" varchar(255) not null, "name" varchar(255) not null, "description" text null, "parent" varchar(255) null, "attributes" jsonb not null, "contacts" jsonb not null, "status" varchar(255) not null, "email" varchar(255) null, "avatar_url" varchar(255) null, "shifts" jsonb not null default '[]', "share_location" boolean not null default false, primary key ("id"));`);
    this.addSql(`create index "person_type_index" on "person" ("type");`);
    this.addSql(`alter table "person" add constraint "person_email_unique" unique ("email");`);

    this.addSql(`create table "knowledge_revision" ("id" varchar(255) not null, "entry_id" varchar(255) not null, "revision" int not null, "title" varchar(255) not null, "summary" text null, "tags" jsonb not null default '[]', "body_markdown" text not null, "created_at" timestamptz not null, "created_by_id" varchar(255) null, primary key ("id"));`);
    this.addSql(`create index "knowledge_revision_tsv_index" on "knowledge_revision" using gin (to_tsvector('simple', "title" || ' ' || "body_markdown"));`);
    this.addSql(`alter table "knowledge_revision" add constraint "knowledge_revision_entry_revision_unique" unique ("entry_id", "revision");`);

    this.addSql(`create table "playbook_proposal" ("id" varchar(255) not null, "key" varchar(255) not null, "kind" varchar(255) not null, "playbook_id" varchar(255) not null, "playbook_title" varchar(255) not null, "headline" text not null, "finding" text not null, "summary" text not null, "case_ids" jsonb not null, "draft" jsonb not null, "changes" jsonb not null, "basis" jsonb not null, "base_revision_id" varchar(255) null, "status" varchar(255) not null, "created_by" jsonb not null, "created_at" timestamptz not null, "decided_by" jsonb null, "decided_at" timestamptz null, "written_with" varchar(255) null, primary key ("id"));`);
    this.addSql(`create index "playbook_proposal_key_index" on "playbook_proposal" ("key");`);
    this.addSql(`create index "playbook_proposal_playbook_id_index" on "playbook_proposal" ("playbook_id");`);
    this.addSql(`create index "playbook_proposal_status_index" on "playbook_proposal" ("status");`);

    this.addSql(`create table "playbook_revision" ("id" varchar(255) not null, "playbook_id" varchar(255) not null, "playbook" jsonb not null, "published_at" timestamptz not null, "published_by" jsonb not null, "proposal_id" varchar(255) null, "restored_from" varchar(255) null, primary key ("id"));`);
    this.addSql(`create index "playbook_revision_playbook_id_index" on "playbook_revision" ("playbook_id");`);

    this.addSql(`create table "property" ("id" varchar(255) not null, "pms_id" varchar(255) not null, "id_reference" varchar(255) not null, "parent" varchar(255) null, "nearby" jsonb not null default '[]', "operational_info" jsonb null, "city_id" varchar(255) not null, "sku" varchar(255) not null, "profile" jsonb not null, "access_info" jsonb not null, "house_rules" jsonb null, "point_of_contacts" jsonb not null default '[]', "custom_field_values" jsonb not null, primary key ("id"));`);
    this.addSql(`alter table "property" add constraint "property_pms_id_unique" unique ("pms_id");`);

    this.addSql(`create table "building" ("id" varchar(255) not null, "pms_id" varchar(255) not null, "id_reference" varchar(255) not null, "parent" varchar(255) null, "nearby" jsonb not null default '[]', "operational_info" jsonb null, "property_id" varchar(255) not null, "name" varchar(255) not null, "city" varchar(255) not null, "address" varchar(255) not null, "country" varchar(255) not null, "gas_emergency_line" varchar(255) null, "lat" double precision null, "lng" double precision null, "city_id" varchar(255) not null, "entrance" text null, "district" varchar(255) null, "management_id" varchar(255) null, "profile" jsonb not null, "access_info" jsonb not null, "other_details" jsonb null, primary key ("id"));`);
    this.addSql(`alter table "building" add constraint "building_pms_id_unique" unique ("pms_id");`);

    this.addSql(`create table "seed_state" ("id" varchar(255) not null, "finished_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "smart_lock" ("id" varchar(255) not null, "provider" varchar(255) not null, "external_id" varchar(255) not null, "name" varchar(255) not null, "type" varchar(255) not null, "device_kind" varchar(255) not null, "has_keypad" boolean not null, "status" varchar(255) not null, "battery_level" int null, "lock_state" varchar(255) null, "last_seen_at" timestamptz null, primary key ("id"));`);

    this.addSql(`create table "lock_access_code" ("id" varchar(255) not null, "lock_id" varchar(255) not null, "reservation_id" varchar(255) not null, "cipher" text not null, "valid_from" timestamptz not null, "valid_until" timestamptz not null, "status" varchar(255) not null, primary key ("id"));`);
    this.addSql(`create index "lock_access_code_reservation_id_index" on "lock_access_code" ("reservation_id");`);

    this.addSql(`create table "staff_location" ("person_id" varchar(255) not null, "lat" double precision null, "lng" double precision null, "accuracy" double precision null, "at" timestamptz null, primary key ("person_id"));`);

    this.addSql(`create table "team" ("id" varchar(255) not null, "kind" varchar(255) not null, "name" varchar(255) not null, "city" varchar(255) null, "manager_id" varchar(255) not null, "about" text null, primary key ("id"));`);

    this.addSql(`create table "team_member" ("team_id" varchar(255) not null, "person_id" varchar(255) not null, "role" varchar(255) not null default 'member', "on_duty" boolean not null default false, primary key ("team_id", "person_id"));`);

    this.addSql(`create table "translation" ("id" varchar(255) not null, "lang" varchar(255) not null, "source" text not null, "text" text not null, "refused" boolean not null default false, "manual" boolean not null default false, "context" text null, "created_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "unit" ("id" varchar(255) not null, "pms_id" varchar(255) not null, "id_reference" varchar(255) not null, "parent" varchar(255) null, "nearby" jsonb not null default '[]', "operational_info" jsonb null, "sku" varchar(255) not null, "name" varchar(255) not null, "building_id" varchar(255) not null, "owner_id" varchar(255) not null, "manager_id" varchar(255) not null, "city" varchar(255) not null, "floor" int null, "category" varchar(255) null, "listing_type" varchar(255) not null, "max_occupancy" int not null, "bedrooms" int not null, "bathrooms" int not null, "balconies" int not null, "avg_rating" double precision null, "min_nights" int not null, "max_nights" int not null, "max_children_allowed" int not null, "max_infants_allowed" int not null, "max_pets_allowed" int not null, "profile" jsonb not null, "access_info" jsonb not null, "house_rules" jsonb null, "point_of_contacts" jsonb not null default '[]', "other_details" jsonb null, "equipment_and_amenities" jsonb not null default '[]', "links" jsonb not null default '[]', "custom_field_values" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "unit" add constraint "unit_pms_id_unique" unique ("pms_id");`);
    this.addSql(`alter table "unit" add constraint "unit_id_reference_unique" unique ("id_reference");`);

    this.addSql(`create table "reservation" ("id" varchar(255) not null, "external_id" varchar(255) not null, "is_current" boolean not null default true, "unit_id" varchar(255) not null, "organisation_id" varchar(255) not null, "user_resource_id" varchar(255) null, "source_pms" varchar(255) not null, "source_connection_id" varchar(255) null, "channel_name" varchar(255) not null, "channel_id" int null, "channel_reservation_id" varchar(255) null, "listing_name" varchar(255) not null, "lifecycle_state" varchar(255) not null, "payment_state" varchar(255) not null, "reservation_created_at" timestamptz not null, "cancelled_at" timestamptz null, "arrival_date" varchar(255) not null, "departure_date" varchar(255) not null, "check_in_time" varchar(255) not null, "check_out_time" varchar(255) not null, "check_in_at" timestamptz not null, "check_out_at" timestamptz not null, "total_price" numeric(10,0) not null, "total_paid" numeric(10,0) not null, "guest" jsonb not null, "pricing" jsonb not null, "operational_data" jsonb not null, "cancellation_policy" varchar(255) null, primary key ("id"));`);
    this.addSql(`alter table "reservation" add constraint "reservation_external_id_unique" unique ("external_id");`);
    this.addSql(`create index "reservation_unit_check_in_index" on "reservation" ("unit_id", "check_in_at");`);

    this.addSql(`create table "reservation_charge" ("id" varchar(255) not null, "reservation_id" varchar(255) not null, "kind" varchar(255) not null, "title" varchar(255) not null, "amount_cents" int not null, "status" varchar(255) not null, "document_id" varchar(255) null, "at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "conversation" ("id" varchar(255) not null, "reservation_id" varchar(255) null, "channel" varchar(255) not null, "mode" varchar(255) not null, "language" varchar(255) null, "external_id" varchar(255) null, "external_reservation_id" varchar(255) null, "source" varchar(255) null, "channel_type" varchar(255) null, "created_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "message" ("id" varchar(255) not null, "conversation_id" varchar(255) not null, "role" varchar(255) not null, "text" text not null, "audience" varchar(255) not null default 'everyone', "private_to" varchar(255) null, "sources" jsonb null, "parts" jsonb null, "attachments" jsonb null, "author" jsonb null, "kind" varchar(255) null, "cause" varchar(255) null, "round" varchar(255) null, "round_at" bigint null, "lang" varchar(255) null, "text_en" text null, "guest_text" text null, "rule_line" boolean not null default false, "as_written" boolean not null default false, "filled_values" jsonb null, "chip" varchar(255) null, "sent_by" varchar(255) null, "is_automation" boolean not null default false, "external_id" varchar(255) null, "communication_type" varchar(255) null, "is_incoming" boolean null, "sent_via_channel_manager" boolean null, "attachment_notes" jsonb null, "answers_message_id" varchar(255) null, "created_at" timestamptz not null, "seq" bigserial, primary key ("id"));`);
    this.addSql(`create index "message_conversation_created_index" on "message" ("conversation_id", "created_at");`);

    this.addSql(`create table "conversation_member" ("id" varchar(255) not null, "conversation_id" varchar(255) not null, "kind" varchar(255) not null, "staff_id" varchar(255) null, "agent_id" varchar(255) null, "role" varchar(255) null, "answering" boolean not null default false, "joined_at" timestamptz not null, "left_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "conversation_member_conversation_index" on "conversation_member" ("conversation_id");`);

    this.addSql(`create table "floor_plan" ("id" varchar(255) not null, "unit_id" varchar(255) null, "building_id" varchar(255) null, "name" varchar(255) not null, "order" int not null, "shapes" jsonb not null, "underlay" jsonb null, "updated_by" varchar(255) not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "floor_plan_unit_id_index" on "floor_plan" ("unit_id");`);
    this.addSql(`create index "floor_plan_building_id_index" on "floor_plan" ("building_id");`);
    this.addSql(`alter table "floor_plan" add constraint "floor_plan_one_place_check" check ((unit_id IS NULL) <> (building_id IS NULL));`);

    this.addSql(`create table "plan_marker" ("id" varchar(255) not null, "floor_id" varchar(255) not null, "kind" varchar(255) not null, "name" varchar(255) not null, "x" double precision not null, "y" double precision not null, "anchor" jsonb null, "note" text not null, "photo_id" varchar(255) null, "appliance_kind" varchar(255) null, "file_id" varchar(255) null, "visibility" varchar(255) not null, "aliases" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "plan_marker_floor_id_index" on "plan_marker" ("floor_id");`);

    this.addSql(`create table "guest_case" ("id" varchar(255) not null, "key" varchar(255) not null, "conversation_id" varchar(255) not null, "reservation_id" varchar(255) null, "unit_id" varchar(255) not null, "origin" varchar(255) not null default 'guest', "whole_building" boolean not null default false, "kind" varchar(255) not null default 'problem', "playbook_id" varchar(255) null, "playbook_revision" int null, "severity" varchar(255) not null, "status" varchar(255) not null, "summary" text not null, "guest_status" text null, "guest_status_as_written" boolean not null default false, "guest_tried" boolean not null default false, "guest_status_values" jsonb null, "steps_handed_at" timestamptz null, "playbook_trace" jsonb null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_key_unique" unique ("key");`);

    this.addSql(`create table "decision" ("id" varchar(255) not null, "kind" varchar(255) not null, "case_id" varchar(255) null, "ticket_id" varchar(255) null, "document_id" varchar(255) null, "reservation_id" varchar(255) null, "decider" varchar(255) not null, "decider_id" varchar(255) null, "waiting_for" jsonb not null default '[]', "asked_by" jsonb not null, "asked_at" timestamptz not null, "limit_cents" int null, "amount_cents" int not null, "reason" text not null, "facts" text null, "due_at" timestamptz null, "status" varchar(255) not null, "outcome" varchar(255) null, "note" text null, "decided_by" jsonb null, "decided_at" timestamptz null, "reminded_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "decision_ticket_id_index" on "decision" ("ticket_id");`);
    this.addSql(`create index "decision_document_id_index" on "decision" ("document_id");`);
    this.addSql(`create index "decision_reservation_id_index" on "decision" ("reservation_id");`);
    this.addSql(`create index "decision_status_index" on "decision" ("status");`);

    this.addSql(`create table "ticket" ("id" varchar(255) not null, "key" varchar(255) not null, "case_id" varchar(255) null, "title" varchar(255) not null, "description" text not null, "team" varchar(255) not null, "assignee_id" varchar(255) null, "scope" jsonb not null, "status" varchar(255) not null, "priority" varchar(255) not null, "due_at" timestamptz null, "sla_breached_at" timestamptz null, "eta" timestamptz null, "eta_missed_for" timestamptz null, "playbook_step" varchar(255) null, "guest_facing" boolean not null default false, "cost_estimate_eur" int null, "owner_decision_id" varchar(255) null, "handover_kind" varchar(255) null, "job_id" int null, "department" varchar(255) not null default 'maintenance', "scheduled_date" varchar(255) null, "scheduled_time" varchar(255) null, "finished_at" timestamptz null, "notes" text null, "assignees" jsonb not null default '[]', "reservation_id" varchar(255) null, "created_by" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "ticket" add constraint "ticket_key_unique" unique ("key");`);
    this.addSql(`alter table "ticket" add constraint "ticket_job_id_unique" unique ("job_id");`);
    this.addSql(`create unique index ticket_case_step_unique on ticket (case_id, playbook_step) where playbook_step is not null;`);

    this.addSql(`create table "ticket_suggestion" ("id" varchar(255) not null, "case_id" varchar(255) not null, "ticket_id" varchar(255) null, "change" jsonb not null, "reason" text not null, "status" varchar(255) not null, "created_by" jsonb not null, "created_at" timestamptz not null, "resolved_by" jsonb null, "resolved_at" timestamptz null, "result_ticket_id" varchar(255) null, primary key ("id"));`);
    this.addSql(`create index "ticket_suggestion_status_index" on "ticket_suggestion" ("status");`);

    this.addSql(`create table "document" ("id" varchar(255) not null, "case_id" varchar(255) null, "unit_id" varchar(255) null, "reservation_id" varchar(255) null, "kind" varchar(255) not null, "serial" int not null default 1, "ref" varchar(255) not null, "status" varchar(255) not null, "audience" varchar(255) not null, "title" varchar(255) not null, "line" text not null, "body" jsonb not null, "created_by" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, "sent_at" timestamptz null, "signed_at" timestamptz null, "decided_by" jsonb null, "decided_at" timestamptz null, "reminded_at" timestamptz null, "waiting_since" timestamptz null, "amount_cents" int null, "delivered" int null, "waiting_for" jsonb null, "decision_id" varchar(255) null, "undelivered" int null, primary key ("id"));`);
    this.addSql(`create index "document_unit_index" on "document" ("unit_id");`);
    this.addSql(`create unique index document_case_kind_serial_unique on document (case_id, kind, serial) where case_id is not null;`);

    this.addSql(`create table "apartment_file" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "kind" varchar(255) not null, "title" varchar(255) not null, "subtitle" varchar(255) not null, "appliance_kind" varchar(255) null, "attachment_id" varchar(255) not null, "media_type" varchar(255) not null, "pages" int null, "version" int not null default 1, "lineage" varchar(255) not null, "replaced_by" varchar(255) null, "fixie_may_use" boolean not null default false, "uploaded_by" jsonb not null, "created_at" timestamptz not null, "removed_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "apartment_file_unit_index" on "apartment_file" ("unit_id");`);

    this.addSql(`create table "file_chunk" ("id" varchar(255) not null, "file_id" varchar(255) not null, "page" int null, "text" text not null, primary key ("id"));`);
    this.addSql(`create index "file_chunk_file_index" on "file_chunk" ("file_id");`);
    this.addSql(`create index "file_chunk_tsv_index" on "file_chunk" using gin (to_tsvector('simple', "text"));`);

    this.addSql(`create table "access_log" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "staff_id" varchar(255) null, "which" varchar(255) not null, "kind" varchar(255) not null, "detail" text null, "reservation_id" varchar(255) null, "at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "access_log_unit_id_at_index" on "access_log" ("unit_id", "at");`);

    this.addSql(`create table "access_code" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "which" varchar(255) not null, "cipher" text not null, "valid_from" timestamptz not null, "replaced_at" timestamptz null, "by" varchar(255) not null, primary key ("id"));`);
    this.addSql(`create index "access_code_unit_id_which_index" on "access_code" ("unit_id", "which");`);

    this.addSql(`create table "unit_block" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "from_day" varchar(255) not null, "to_day" varchar(255) not null, "reason" text not null, "by" varchar(255) not null, "created_at" timestamptz not null, "removed_at" timestamptz null, primary key ("id"));`);

    this.addSql(`alter table "knowledge_revision" add constraint "knowledge_revision_entry_id_foreign" foreign key ("entry_id") references "knowledge_entry" ("id") on delete cascade;`);
    this.addSql(`alter table "knowledge_revision" add constraint "knowledge_revision_created_by_id_foreign" foreign key ("created_by_id") references "person" ("id") on delete set null;`);

    this.addSql(`alter table "property" add constraint "property_city_id_foreign" foreign key ("city_id") references "city" ("id");`);

    this.addSql(`alter table "building" add constraint "building_property_id_foreign" foreign key ("property_id") references "property" ("id");`);
    this.addSql(`alter table "building" add constraint "building_city_id_foreign" foreign key ("city_id") references "city" ("id");`);
    this.addSql(`alter table "building" add constraint "building_management_id_foreign" foreign key ("management_id") references "building_management" ("id") on delete set null;`);

    this.addSql(`alter table "lock_access_code" add constraint "lock_access_code_lock_id_foreign" foreign key ("lock_id") references "smart_lock" ("id");`);

    this.addSql(`alter table "staff_location" add constraint "staff_location_person_id_foreign" foreign key ("person_id") references "person" ("id") on update cascade on delete cascade;`);

    this.addSql(`alter table "team" add constraint "team_manager_id_foreign" foreign key ("manager_id") references "manager" ("id");`);

    this.addSql(`alter table "team_member" add constraint "team_member_team_id_foreign" foreign key ("team_id") references "team" ("id") on update cascade on delete cascade;`);
    this.addSql(`alter table "team_member" add constraint "team_member_person_id_foreign" foreign key ("person_id") references "person" ("id") on update cascade on delete cascade;`);

    this.addSql(`alter table "unit" add constraint "unit_building_id_foreign" foreign key ("building_id") references "building" ("id");`);
    this.addSql(`alter table "unit" add constraint "unit_owner_id_foreign" foreign key ("owner_id") references "owner" ("id");`);
    this.addSql(`alter table "unit" add constraint "unit_manager_id_foreign" foreign key ("manager_id") references "manager" ("id");`);

    this.addSql(`alter table "reservation" add constraint "reservation_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "reservation_charge" add constraint "reservation_charge_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id");`);

    this.addSql(`alter table "conversation" add constraint "conversation_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on delete set null;`);

    this.addSql(`alter table "message" add constraint "message_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id");`);
    this.addSql(`alter table "message" add constraint "message_private_to_foreign" foreign key ("private_to") references "person" ("id") on delete cascade;`);

    this.addSql(`alter table "conversation_member" add constraint "conversation_member_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id") on delete cascade;`);
    this.addSql(`alter table "conversation_member" add constraint "conversation_member_staff_id_foreign" foreign key ("staff_id") references "person" ("id") on delete cascade;`);

    this.addSql(`alter table "floor_plan" add constraint "floor_plan_unit_id_foreign" foreign key ("unit_id") references "unit" ("id") on delete set null;`);
    this.addSql(`alter table "floor_plan" add constraint "floor_plan_building_id_foreign" foreign key ("building_id") references "building" ("id") on delete set null;`);

    this.addSql(`alter table "plan_marker" add constraint "plan_marker_floor_id_foreign" foreign key ("floor_id") references "floor_plan" ("id") on delete cascade;`);

    this.addSql(`alter table "guest_case" add constraint "guest_case_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id");`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on delete set null;`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "decision" add constraint "decision_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on delete set null;`);

    this.addSql(`alter table "ticket" add constraint "ticket_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on delete set null;`);
    this.addSql(`alter table "ticket" add constraint "ticket_assignee_id_foreign" foreign key ("assignee_id") references "person" ("id") on delete set null;`);
    this.addSql(`alter table "ticket" add constraint "ticket_owner_decision_id_foreign" foreign key ("owner_decision_id") references "decision" ("id") on delete set null;`);
    this.addSql(`alter table "ticket" add constraint "ticket_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on delete set null;`);

    this.addSql(`alter table "ticket_suggestion" add constraint "ticket_suggestion_case_id_foreign" foreign key ("case_id") references "guest_case" ("id");`);
    this.addSql(`alter table "ticket_suggestion" add constraint "ticket_suggestion_ticket_id_foreign" foreign key ("ticket_id") references "ticket" ("id") on delete set null;`);
    this.addSql(`alter table "ticket_suggestion" add constraint "ticket_suggestion_result_ticket_id_foreign" foreign key ("result_ticket_id") references "ticket" ("id") on delete set null;`);

    this.addSql(`alter table "document" add constraint "document_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_unit_id_foreign" foreign key ("unit_id") references "unit" ("id") on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_decision_id_foreign" foreign key ("decision_id") references "decision" ("id") on delete set null;`);

    this.addSql(`alter table "apartment_file" add constraint "apartment_file_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "file_chunk" add constraint "file_chunk_file_id_foreign" foreign key ("file_id") references "apartment_file" ("id");`);

    this.addSql(`alter table "access_log" add constraint "access_log_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);
    this.addSql(`alter table "access_log" add constraint "access_log_staff_id_foreign" foreign key ("staff_id") references "person" ("id") on delete set null;`);

    this.addSql(`alter table "access_code" add constraint "access_code_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "unit_block" add constraint "unit_block_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);
  }

}
