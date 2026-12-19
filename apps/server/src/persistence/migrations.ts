import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export const migrations = {
  "0001_server_meta": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE server_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `;
  }),
  "0002_mail": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        preset TEXT NOT NULL,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        sync_status_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE mailboxes (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        delimiter TEXT NOT NULL,
        uid_validity TEXT,
        uid_next INTEGER,
        unread INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL DEFAULT 0,
        synced INTEGER NOT NULL DEFAULT 0,
        last_synced_at TEXT,
        UNIQUE (account_id, path)
      )
    `;
    yield* sql`
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
        uid INTEGER NOT NULL,
        message_id TEXT,
        in_reply_to TEXT,
        subject TEXT NOT NULL,
        from_json TEXT NOT NULL,
        to_json TEXT NOT NULL,
        cc_json TEXT NOT NULL,
        reply_to_json TEXT NOT NULL,
        date TEXT NOT NULL,
        seen INTEGER NOT NULL,
        flagged INTEGER NOT NULL,
        answered INTEGER NOT NULL,
        draft INTEGER NOT NULL,
        size INTEGER NOT NULL,
        has_attachments INTEGER NOT NULL,
        snippet TEXT NOT NULL DEFAULT '',
        UNIQUE (mailbox_id, uid)
      )
    `;
    yield* sql`CREATE INDEX messages_mailbox_date ON messages (mailbox_id, date DESC)`;
    yield* sql`CREATE INDEX messages_message_id ON messages (message_id)`;
    yield* sql`
      CREATE TABLE message_bodies (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        text TEXT,
        html TEXT,
        references_json TEXT NOT NULL,
        attachments_json TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      )
    `;
  }),
  "0003_agents": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE threads (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        mode TEXT NOT NULL,
        title TEXT NOT NULL,
        context_message_id TEXT,
        status_json TEXT NOT NULL,
        provider_session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE thread_items (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        item_json TEXT NOT NULL,
        UNIQUE (thread_id, seq)
      )
    `;
  }),
  "0004_triage": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE message_triage (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        reason TEXT NOT NULL,
        provider TEXT NOT NULL,
        triaged_at TEXT NOT NULL
      )
    `;
  }),
  "0005_snooze": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE message_snoozes (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        until TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `;
    yield* sql`CREATE INDEX message_snoozes_until ON message_snoozes (until)`;
  }),
  "0006_follow_ups": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE follow_ups (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        message_id_header TEXT NOT NULL,
        subject TEXT NOT NULL,
        recipients_json TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        remind_at TEXT NOT NULL,
        status TEXT NOT NULL,
        replied_at TEXT
      )
    `;
    yield* sql`CREATE INDEX follow_ups_status ON follow_ups (status, remind_at)`;
  }),
  "0007_mute": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE muted_conversations (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        subject TEXT NOT NULL,
        muted_at TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE muted_message_ids (
        conversation_id TEXT NOT NULL REFERENCES muted_conversations(id) ON DELETE CASCADE,
        message_id_header TEXT NOT NULL,
        PRIMARY KEY (conversation_id, message_id_header)
      )
    `;
    yield* sql`CREATE INDEX muted_message_ids_header ON muted_message_ids (message_id_header)`;
  }),
  "0008_thread_usage": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE threads ADD COLUMN usage_json TEXT NOT NULL DEFAULT '{}'`;
  }),
  "0009_thread_queue": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE threads ADD COLUMN queue_json TEXT NOT NULL DEFAULT '[]'`;
  }),
  "0010_account_auth": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE accounts ADD COLUMN auth_json TEXT NOT NULL DEFAULT '{"_tag":"password"}'`;
  }),
  "0011_screener": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE messages ADD COLUMN sender TEXT NOT NULL DEFAULT ''`;
    yield* sql`
      UPDATE messages SET sender = lower(trim(coalesce(json_extract(from_json, '$[0].address'), '')))
    `;
    yield* sql`CREATE INDEX messages_sender ON messages (sender)`;
    yield* sql`
      CREATE TABLE senders (
        address TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        decision TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        source TEXT NOT NULL,
        suggestion_category TEXT,
        suggestion_reason TEXT,
        suggestion_provider TEXT,
        suggested_at TEXT
      )
    `;
    yield* sql`CREATE INDEX senders_decision ON senders (decision)`;
    yield* sql`
      CREATE TABLE screener_marks (
        mailbox_id TEXT PRIMARY KEY REFERENCES mailboxes(id) ON DELETE CASCADE,
        uid INTEGER NOT NULL
      )
    `;
  }),
  "0012_sender_destinations": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE senders_next (
        address TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        decision TEXT,
        decided_at TEXT,
        source TEXT,
        destination TEXT,
        destination_at TEXT,
        suggestion_category TEXT,
        suggestion_reason TEXT,
        suggestion_provider TEXT,
        suggested_at TEXT
      )
    `;
    yield* sql`
      INSERT INTO senders_next (address, name, decision, decided_at, source, suggestion_category,
        suggestion_reason, suggestion_provider, suggested_at)
      SELECT address, name, decision, decided_at, source, suggestion_category, suggestion_reason,
        suggestion_provider, suggested_at
      FROM senders
    `;
    yield* sql`DROP TABLE senders`;
    yield* sql`ALTER TABLE senders_next RENAME TO senders`;
    yield* sql`CREATE INDEX senders_decision ON senders (decision)`;
    yield* sql`CREATE INDEX senders_destination ON senders (destination)`;
  }),
  "0013_reply_later": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE reply_later (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        subject TEXT NOT NULL,
        from_name TEXT NOT NULL,
        from_address TEXT NOT NULL,
        added_at TEXT NOT NULL,
        draft_status TEXT,
        draft_text TEXT,
        draft_error TEXT,
        draft_provider TEXT,
        draft_for TEXT,
        draft_updated_at TEXT
      )
    `;
    yield* sql`CREATE INDEX reply_later_account ON reply_later (account_id)`;
    yield* sql`
      CREATE TABLE reply_later_message_ids (
        entry_id TEXT NOT NULL REFERENCES reply_later(id) ON DELETE CASCADE,
        message_id_header TEXT NOT NULL,
        PRIMARY KEY (entry_id, message_id_header)
      )
    `;
    yield* sql`CREATE INDEX reply_later_message_ids_header ON reply_later_message_ids (message_id_header)`;
  }),
  "0014_contact_notifications": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE senders ADD COLUMN notify TEXT`;
    yield* sql`ALTER TABLE senders ADD COLUMN notify_at TEXT`;
    yield* sql`CREATE INDEX senders_notify ON senders (notify)`;
    yield* sql`
      CREATE TABLE watched_conversations (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        subject TEXT NOT NULL,
        watched_at TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE watched_message_ids (
        conversation_id TEXT NOT NULL REFERENCES watched_conversations(id) ON DELETE CASCADE,
        message_id_header TEXT NOT NULL,
        PRIMARY KEY (conversation_id, message_id_header)
      )
    `;
    yield* sql`CREATE INDEX watched_message_ids_header ON watched_message_ids (message_id_header)`;
  }),
  "0015_access_tokens": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE access_tokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        level TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      )
    `;
  }),
  "0016_unsubscribe": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE message_bodies ADD COLUMN unsubscribe_json TEXT`;
    yield* sql`
      CREATE TABLE unsubscribe_requests (
        address TEXT PRIMARY KEY,
        method TEXT NOT NULL,
        requested_at TEXT NOT NULL
      )
    `;
  }),
  "0017_account_signature": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE accounts ADD COLUMN signature TEXT NOT NULL DEFAULT ''`;
  }),
  "0018_account_color": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE accounts ADD COLUMN color TEXT`;
  }),
  "0020_follow_up_added_at": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE follow_ups ADD COLUMN added_at TEXT`;
  }),
  "0021_thread_rule": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE threads ADD COLUMN rule_id TEXT`;
    yield* sql`CREATE INDEX threads_rule ON threads (rule_id)`;
  }),
  "0022_rule_automation": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE mailboxes ADD COLUMN automation_uid INTEGER`;
    yield* sql`ALTER TABLE message_triage ADD COLUMN rule_id TEXT`;
    yield* sql`
      CREATE TABLE automation_handled (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        message_id_header TEXT NOT NULL,
        handled_at TEXT NOT NULL,
        PRIMARY KEY (account_id, message_id_header)
      )
    `;
  }),
  "0023_message_found": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE messages ADD COLUMN found INTEGER NOT NULL DEFAULT 0`;
  }),
  "0024_account_health": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE accounts ADD COLUMN last_synced_at TEXT`;
    yield* sql`ALTER TABLE accounts ADD COLUMN last_error TEXT`;
    yield* sql`ALTER TABLE accounts ADD COLUMN last_pass_at TEXT`;
    yield* sql`
      UPDATE accounts
      SET last_synced_at = json_extract(sync_status_json, '$.lastSyncedAt'),
        last_pass_at = json_extract(sync_status_json, '$.lastSyncedAt')
      WHERE json_extract(sync_status_json, '$._tag') = 'idle'
    `;
    yield* sql`
      UPDATE accounts
      SET last_pass_at = json_extract(sync_status_json, '$.at'),
        last_error = json_object(
          'message', json_extract(sync_status_json, '$.message'),
          'at', json_extract(sync_status_json, '$.at'),
          'reason', CASE
            WHEN json_extract(sync_status_json, '$.signInRequired') THEN 'signInRequired'
            ELSE 'failed'
          END
        )
      WHERE json_extract(sync_status_json, '$._tag') = 'error'
    `;
  }),
  "0025_devices": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE devices (
        id TEXT PRIMARY KEY,
        instance TEXT NOT NULL,
        name TEXT NOT NULL,
        permissions TEXT NOT NULL,
        user_agent TEXT NOT NULL,
        login TEXT,
        session_hash TEXT UNIQUE,
        session_issued_at TEXT,
        created_at TEXT NOT NULL,
        collected_at TEXT,
        last_used_at TEXT
      )
    `;
  }),
  "0026_durable_handoff": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE triage_rule_picks (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        rule_id TEXT NOT NULL,
        picked_at TEXT NOT NULL
      )
    `;
    yield* sql`ALTER TABLE reply_later ADD COLUMN draft_auto INTEGER NOT NULL DEFAULT 0`;
  }),
  "0027_mail_delivery": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE mail_arrivals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        mailbox_id TEXT NOT NULL,
        uid_validity TEXT NOT NULL,
        uid INTEGER NOT NULL,
        message_id TEXT,
        message_id_header TEXT,
        stored_at TEXT NOT NULL,
        deadline_at TEXT NOT NULL,
        processing TEXT NOT NULL,
        job_id TEXT,
        thread_id TEXT,
        job_outcome TEXT,
        processed_at TEXT,
        released_at TEXT,
        release_reason TEXT,
        hold TEXT,
        alert TEXT NOT NULL,
        quiet_reason TEXT,
        moved_by_job INTEGER NOT NULL DEFAULT 0,
        catch_up INTEGER NOT NULL DEFAULT 0,
        UNIQUE (mailbox_id, uid_validity, uid)
      )
    `;
    yield* sql`
      CREATE INDEX mail_arrivals_open ON mail_arrivals (deadline_at)
      WHERE released_at IS NULL OR alert = 'pending' OR processing != 'done'
    `;
    yield* sql`CREATE INDEX mail_arrivals_message ON mail_arrivals (message_id)`;
  }),
  "0028_device_previous_session": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE devices ADD COLUMN previous_session_hash TEXT`;
    yield* sql`CREATE INDEX devices_previous_session ON devices (previous_session_hash)`;
  }),
  "0029_drafts": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE drafts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        state TEXT NOT NULL,
        to_text TEXT NOT NULL,
        cc_text TEXT NOT NULL,
        bcc_text TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        follow_up_days INTEGER,
        reply_to_message_id TEXT,
        reply_message_id_header TEXT,
        reply_references TEXT,
        content_hash TEXT NOT NULL,
        copy_of TEXT,
        copy_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_on TEXT NOT NULL,
        updated_by TEXT,
        send_message_id_header TEXT,
        send_stage TEXT,
        send_uncertain INTEGER NOT NULL DEFAULT 0,
        sent_rejected TEXT,
        ended_at TEXT
      )
    `;
    yield* sql`CREATE INDEX drafts_open ON drafts (state, updated_at)`;
    yield* sql`CREATE INDEX drafts_reply ON drafts (reply_message_id_header)`;
  }),
};
