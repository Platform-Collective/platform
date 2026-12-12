# Transactor HTTP API

## Bulk write

`POST /api/v1/bulk-write/:workspaceId` accepts an ordered list of create groups. Send a workspace bearer token,
`Content-Type: application/json`, and an `Idempotency-Key` header. Each group names a space and contains
documents with model class IDs and attributes. A document may carry `_id`, a document ID in the format that
`GET /api/v1/generate-id/:workspaceId` returns (24 lowercase hexadecimal characters). Without `_id` the server
generates the ID.

```json
{
  "groups": [
    {
      "space": "first-space-id",
      "documents": [
        { "class": "example.class.Document", "attributes": { "title": "First document" } },
        {
          "_id": "6710a4b2c3d4e5f60718293a",
          "class": "example.class.Document",
          "attributes": { "title": "Second document" }
        }
      ]
    },
    {
      "space": "second-space-id",
      "documents": [
        { "class": "example.class.Document", "attributes": { "title": "Third document" } }
      ]
    }
  ]
}
```

The server requires a workspace role of User or higher and rejects delegated grants and upgrade sessions. A
group is submitted when the account can read its space and the space is neither archived nor a system space.
Membership is not required: every account of the workspace can submit to a public space. The transaction
pipeline applies its own permission checks to the submitted creates.

Only classes that opt in are accepted. Apply `core.mixin.BulkCreate` with `enabled: true` to the class. A
subclass inherits the opt-in and can switch it off with `enabled: false`. Spaces, attached documents, blobs
and the configuration, model, space and transaction domains stay excluded. Each document goes through the
regular transaction pipeline with declared writable attributes, and the server sets authorship. Updates and
deletes are outside this contract.

Groups are checked and submitted one after another, and a group is submitted as a single apply.

A successful HTTP response has status 200 and contains one result per group in input order.

| Group status | Meaning |
| --- | --- |
| `acknowledged` | The group was submitted and every document was read back from storage. `ids` lists the document IDs in input order. |
| `exists` | A supplied `_id` is taken in the storage domain of its class by a document the account can read. Nothing of the group was submitted. |
| `forbidden` | The account cannot read the space, or the pipeline rejected the group. |
| `invalid` | A class or attribute is outside the bulk create contract, or the pipeline rejected the group as malformed. |
| `unknown` | The server could not confirm that the whole group is stored. `attemptedIds` lists the IDs of the group. |
| `not_attempted` | The group was not submitted: an earlier group returned `unknown`, or the server could not check it before submission. |

### Failure semantics

A supplied `_id` must be free in the storage domain of its class, whichever class stored a document with that
ID. The server checks that before the submission and answers `exists` when the account can read the stored
document. A collision with a document outside the read access of the account is not disclosed: the group is
reported as `unknown` without being submitted, which is also what a submission would run into.

Storage is not transactional across the documents of a group. The storage adapters write every domain on its
own and do not report every failed insert. The server therefore reads the documents back after the submission
and reports `unknown` unless all of them are stored in the space of the group. After `unknown`, read
`attemptedIds` to find out which documents exist; the submission is not rolled back, and later groups are not
submitted. Treat an `unknown` group whose supplied IDs stay unreadable as IDs that cannot be used, and send
those documents with other IDs.

A check that fails before the submission leaves the group untouched and is reported as `not_attempted`.

### Retries and limits

Keys contain 1–160 characters from letters, digits, underscore, period, colon, at sign and hyphen. Within
the serving process, a key belongs to the workspace and account. The process retains results for five minutes
after completion. Repeating the key with byte-identical JSON replays those results without writing again. A
replay checks that the account can still read the spaces of the groups whose results contain document IDs and
answers 403 otherwise. It performs no write, so it does not recheck write permissions. A different body with a
retained key returns 409.

The endpoint uses the request limiter that all REST routes share, with the same 429 response and headers. An
account also holds at most 16 receipts in the process, counted over all of its workspaces, and one request per
key is in progress at a time. Requests whose groups were all rejected keep no receipt. Both limits answer 429
with `Retry-After` and `Retry-After-ms`: `receipt_capacity` when the account holds 16 receipts,
`batch_in_progress` for an identical request that is still running.

The maximum body size is 256 KiB of uncompressed JSON. A request can contain at most 32 groups and 128
documents.

Invalid request structure or a missing key returns 400. A missing or invalid bearer token returns 401. A
session without bulk write access returns 403. The server returns 413 for an oversized request and 415 when
the media type or encoding is unsupported.

### Reconciliation

A retry replays the result only while the same server process still holds the receipt. After a restart, on a
different server, or five minutes after completion, the same key executes again.

- Supply `_id` when a duplicate would matter. A repeat then answers `exists` instead of creating the documents
  again. Read the IDs to recover the result.
- Without `_id`, a repeat creates the documents again with new IDs. Reconcile such a request with your own
  data before you repeat it.
- After `unknown`, a 503 response or a timeout, repeat the same key and body first. Then read `attemptedIds`
  or the supplied IDs and send the missing documents with a new key.

Older servers reject `_id` with 400 `invalid_batch`. Establish that the serving server accepts `_id` before
you rely on it. A document with `_id` and a class that is not opted in answers 200 with `invalid` on a
supporting server and 400 on an older one, and nothing is written either way.

This endpoint requires no schema migration. Use it only with servers that support the route.
