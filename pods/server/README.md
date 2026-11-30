# Transactor HTTP API

## Bulk write

`POST /api/v1/bulk-write/:workspaceId` accepts an ordered list of create groups. Send a workspace bearer token,
`Content-Type: application/json`, and an `Idempotency-Key` header. Each group names a space and contains
documents with model class IDs and attributes.

```json
{
  "groups": [
    {
      "space": "first-space-id",
      "documents": [
        { "class": "example.class.Document", "attributes": { "title": "First document" } }
      ]
    },
    {
      "space": "second-space-id",
      "documents": [
        { "class": "example.class.Document", "attributes": { "title": "Second document" } }
      ]
    }
  ]
}
```

The server requires a workspace role of User or higher and checks active space membership or ownership
at the start of each group. The endpoint accepts ordinary workspace sessions and rejects delegated grants and
upgrade sessions. Each document goes through the regular transaction pipeline. The API
accepts ordinary standalone documents with declared writable attributes. It generates document IDs and
sets authorship. Space administration, model writes, attachments, blobs, updates and deletes are outside
this contract.

A successful HTTP response has status 200 and contains one result per group in input order.

| Group status | Meaning |
| --- | --- |
| `acknowledged` | The transaction pipeline acknowledged the group. `ids` contains generated document IDs in input order. |
| `forbidden` | The space access check rejected the group. |
| `invalid` | A class or attribute is outside the bulk create contract. |
| `unknown` | The server could not confirm the group result. `attemptedIds` lists the IDs submitted so far. |
| `not_attempted` | An earlier group returned `unknown`. |

The pipeline may commit writes and side effects separately. A group has no storage-level atomicity guarantee.
A failure from the transaction pipeline is reported as `unknown` because part of the group may have committed.
Processing continues after failures detected by the space and model checks before submission. Use
`attemptedIds` to check which documents are visible after an uncertain write.

### Retries and limits

Keys contain 1–160 characters from letters, digits, underscore, period, colon, at sign and hyphen.
Within the serving process, a key belongs to the workspace and account. The process retains results for
five minutes after completion. Repeating the key with byte-identical JSON replays those results after
rechecking space access for groups whose results contain document IDs. A different body with a retained key returns 409.

Automatic retries require the same live server process and a retained receipt. A restart, a different
server, or receipt expiry may allow a second execution. Reconcile after a timeout when you cannot establish
those conditions. Retrying a recorded `unknown` returns its stored status and performs no writes.

The maximum body size is 256 KiB of uncompressed JSON. A request can contain at most 32 groups and 128
documents. Each request costs one point plus one per group, one per document and one per started 8 KiB
of body. Each workspace/account pair has a 512-point budget per 30-second window and one active request
in the serving process. Replays count toward the budget. The server returns 429 with `Retry-After` when
budget, concurrency or receipt capacity is exhausted. The normal request limiter also applies.

Invalid request structure or a missing key returns 400. A missing or invalid bearer token returns 401.
A session without bulk write access returns 403. The server returns 413 for an oversized request and 415
when the media type or encoding is unsupported.

This endpoint requires no schema migration. Use it only with servers that support the route. During
a rolling upgrade, establish endpoint support before the first write and reconcile an ambiguous response
before using a different write path.
