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
      "documents": [{ "class": "example.class.Document", "attributes": { "title": "Third document" } }]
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

| Group status    | Meaning                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acknowledged`  | The adapter confirmed each create, and storage readback matched the document as normalized by the pipeline. `ids` lists the document IDs in input order. |
| `exists`        | A supplied `_id` is taken in the storage domain of its class by a document the account can read. Nothing of the group was submitted.                     |
| `forbidden`     | The account cannot submit to the space, or the pipeline definitively denied permission before writing.                                                   |
| `invalid`       | A class or attribute is outside the bulk create contract, or transaction validation rejected the group before writing.                                   |
| `unknown`       | The write outcome is uncertain, or an ID collision cannot be disclosed. `attemptedIds` lists the IDs of the group.                                       |
| `not_attempted` | Processing stopped at an earlier group, or the server could not complete this group’s preliminary checks.                                                |

### Failure semantics

A supplied `_id` must be free in the storage domain of its class, whichever class stored a document with that
ID. The server checks that before the submission and answers `exists` when the account can read the stored
document. A collision with a document outside the read access of the account is not disclosed: the group is
reported as `unknown` without being submitted, which is also what a submission would run into.

Storage is not transactional across the documents of a group. The storage adapters write every domain on its
own and do not report every failed insert. To acknowledge the group, the server needs confirmation for each
submitted create transaction and a matching readback of its normalized document, including its class, space
and creation metadata. Missing confirmation, a readback mismatch or an error after possible persistence
yields `unknown`. After `unknown`, read `attemptedIds` to find out which documents exist. The server stops processing
later groups, and any documents already written remain stored. Treat an `unknown` group whose supplied IDs
stay unreadable as IDs that cannot be used, and send those documents with other IDs.

A definitive permission or validation rejection allows later groups to proceed. If a preliminary check fails
and the server cannot determine whether it can submit the group, it returns `not_attempted` and stops.

### Retries and limits

Keys contain 1–160 characters from letters, digits, underscore, period, colon, at sign and hyphen. Within
the serving process, a key belongs to the workspace and account. The process retains receipts for five minutes
after completion. Repeating the key with byte-identical JSON replays a retained result without writing again. A
replay checks that the account can still read the spaces of the groups whose results contain document IDs and
answers 403 otherwise. It performs no write, so it does not recheck write permissions. A different body with a
retained key returns 409.

The endpoint uses the request limiter that all REST routes share, with the same 429 response and headers. An
account also holds at most 16 receipts in the process, counted over all of its workspaces, and one request per
key is in progress at a time. The server retains a receipt if any group is acknowledged or if a submitted group
has an uncertain write outcome. A hidden ID collision on its own leaves no receipt. Both limits answer 429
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
