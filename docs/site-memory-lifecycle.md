# Derived site memory

The local replay viewer does not populate the registry. A registry memory is a separate, explicitly ingested `fsp.engram/0.1` record. Its `retention_until` is supplied by the data owner; omitting it leaves **no deadline**, not a default of 30 days. The local raw-clip retention schedule does not remove derived records.

At the deadline, `/api/memory` stops returning the record to every role. A retry of the same memory can shorten but cannot remove or extend its deadline. Expired records remain in D1 until an administrator deletes them. There is no automatic physical purge job in this release.

Using the registry's existing administrator credentials and an opaque site reference:

- `GET /api/admin/memory-retention?site=<site>` previews total, expired and undated records without exposing their contents.
- `DELETE /api/admin/memory-retention?site=<site>&scope=expired` removes that site's expired records, leaving undated and unexpired records alone.
- `DELETE /api/admin/memory-retention?site=<site>&id=<engram_id>` removes one named derived record, even before expiry.

Deletion is idempotent and applies to the primary registry only. It does not erase the owner's source files, other separately derived records, browser downloads, provider backups, or stop an upstream producer from posting the memory again. For an owner deletion request, stop re-ingestion and cover the corresponding sources and derived records as well.
