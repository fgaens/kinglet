## Decisions

- **Track by Message-ID.** `MailComposer` already generates the Message-ID; with
  `followUpDays` set it stores `follow_ups(id, account_id, message_id_header, subject,
  recipients_json, sent_at, remind_at, status, replied_at)`. No dependency on the Sent folder
  being synced.
- **Reply detection** runs every 60 seconds and on every `MessagesChanged` event: a
  follow-up is replied when a message outside Sent and Drafts of the same account has
  `in_reply_to` equal to the header or a fetched body whose References contain it.
- **Due is derived** (`status = waiting AND remind_at <= now`). The loop publishes
  `FollowUpsChanged` when something was replied or became due since the last check.
- **Follow up** opens compose with the same recipients and `Re:` subject. It does not thread
  because the sent copy may not be stored locally.
- **Agent sends** through MCP do not set reminders; that can come later.
