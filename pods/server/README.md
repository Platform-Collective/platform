# Transactor HTTP API

## Bulk write

`POST /api/v1/bulk-write/:workspaceId` accepts an ordered list of create groups. Send a workspace bearer token,
`Content-Type: application/json`, and an `Idempotency-Key` header. Each group names a space and contains
documents with model class IDs and attributes. A document may carry `_id`, a document ID in the format that
`GET /api/v1/generate-id/:workspaceId` returns (24 lowercase hexadecimal characters). Without `_id` the server
generates the ID. **A client that retries must send `_id` for every document**, see [Retries](#retries-and-limits).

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

The opt-in can restrict where documents are created. A subclass with its own opt-in has to repeat these settings:

- `spaceClass`: the space of the group must be of this class.
- `parent`: names the attribute that refers to the parent, the class of the parent and the ID of the root. The
  attribute is required then. It must contain the root, a stored document of the same space, or a document that
  the same group lists before the child with an `_id`. The server checks this right before the submission. The
  check does not lock the parent: if somebody moves it at the same moment, the document can end up below a parent
  in another space.

`document.class.Document` accepts only teamspaces and parents of the same teamspace. A group that breaks such a
rule is `invalid`.

Groups are checked and submitted one after another, and a group is submitted as a single apply.

A successful HTTP response has status 200 and contains one result per group in input order.

| Group status    | Meaning                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acknowledged`  | The adapter confirmed each create, and every document was in storage afterwards. `ids` lists the document IDs in input order.                            |
| `exists`        | At least one supplied `_id` is taken in the storage domain of its class by a document the account can read. This request submitted nothing of the group. |
| `forbidden`     | The account cannot submit to the space, or the pipeline definitively denied permission before writing.                                                   |
| `invalid`       | A class, attribute, space or parent is outside the bulk create contract, or transaction validation rejected the group before writing.                    |
| `unknown`       | The write outcome is uncertain, or an ID collision cannot be disclosed. `attemptedIds` lists the IDs of the group.                                       |
| `not_attempted` | Processing stopped at an earlier group, or the server could not complete this group’s preliminary checks.                                                |

### Failure semantics

A supplied `_id` must be free in the storage domain of its class, whichever class stored a document with that
ID. The server checks that before the submission and answers `exists` when the account can read the stored
document. A collision with a document outside the read access of the account is not disclosed: the group is
reported as `unknown` without being submitted, which is also what a submission would run into.

A group is written on a best-effort basis, not as a transaction. The storage adapters write every domain on its
own, and one of them can store some documents of a domain and reject others. **After `unknown`, any subset of the
group can be stored**, including none and all of it. The server never removes documents that were written.

To acknowledge a group, the server needs a confirmation from the storage adapter for each submitted create
transaction, and it checks that the documents are in storage. It does not compare their content: a trigger may
change a new document in the same request, and a database may return a value in another form. The result is
`unknown` when a confirmation or a document is missing, or when an error occurs after a possible write. This
includes a document that was removed again before the check.

After `unknown` the server does not process later groups; they are `not_attempted`. Read `attemptedIds` to find
out which documents exist. Then send the missing documents and the later groups with a new key. Treat supplied
IDs that stay unreadable while the server keeps answering `unknown` as IDs that cannot be used, and send those
documents with other IDs.

A definitive permission or validation rejection allows later groups to proceed. If a preliminary check fails
and the server cannot determine whether it can submit the group, it returns `not_attempted` and stops.

### Retries and limits

Keys contain 1–160 characters from letters, digits, underscore, period, colon, at sign and hyphen. Within
the serving process, a key belongs to the workspace and account. After completion the process keeps a receipt
for up to five minutes. Repeating the key with byte-identical JSON replays a retained result without writing
again. A replay checks that the account can still read the spaces of the groups whose results contain document
IDs and answers 403 otherwise. It performs no write, so it does not recheck write permissions. A different body
with a retained key returns 409.

The server retains a receipt if any group is acknowledged or if a submitted group has an uncertain write
outcome. A hidden ID collision on its own leaves no receipt. The process keeps at most 16 completed receipts of
an account, counted over all of its workspaces, and has 1,024 places for the receipts of all accounts. When the account has 16 receipts or no place is free, a further completed write drops the oldest
receipt of the same account. It never drops more than one, and requests of other accounts never drop a receipt.
An account that writes a lot therefore has less than five minutes to replay a result. Requests that were
rejected before a write was submitted do not drop a receipt. A submitted group that ends as `unknown` keeps one
and can drop another, even if none of its documents was stored.

**A repeat without a receipt is executed as a new request.** Only the document IDs protect against duplicates
then. Supply `_id` for every document of a request that you may repeat: the group then answers `exists` and
nothing is created twice. A document without `_id` gets a new ID and is created again. The protection lasts as
long as the document exists; a late repeat creates a document again that was deleted in the meantime.

The endpoint uses the request limiter that all REST routes share, with the same 429 response and headers. One
request per key is in progress at a time: an identical request that is still running answers 429
`batch_in_progress`, and its receipt is never dropped. An account can run at most 16 requests at a time in the
process; a further one answers 429 `receipt_capacity`. A running request also holds a place for its receipt:
a free one, or the place of one completed receipt of its account that no other running request holds. Without
such a place it answers `receipt_capacity` as well. All of these send `Retry-After` and `Retry-After-ms`.

The maximum body size is 256 KiB of uncompressed JSON. A request can contain at most 32 groups and 128
documents.

Invalid request structure or a missing key returns 400. A missing or invalid bearer token returns 401. A
session without bulk write access returns 403. The server returns 413 for an oversized request and 415 when
the media type or encoding is unsupported.

### Reconciliation

A retry replays the result only while the same server process still holds the receipt. After a restart, on a
different server, after five minutes or once further writes of the account dropped the receipt, the same key
executes again.

1. After a timeout, a lost connection or a 503 response, repeat the same key and body.
2. After `exists` or `unknown`, read the supplied IDs. `exists` does not mean that the whole group is stored,
   because an earlier attempt may have written only a part of it.
3. Send the documents that are missing with the same `_id` values and a new key. If a document is stored in the
   meantime, this answers `exists` or `unknown` as well, and you continue with step 2.

Without `_id` this is not possible. Reconcile such a request with your own data before you repeat it.

Older servers reject `_id` with 400 `invalid_batch`. Establish that the serving server accepts `_id` before
you rely on it. A document with `_id` and a class that is not opted in answers 200 with `invalid` on a
supporting server and 400 on an older one, and nothing is written either way.

This endpoint requires no schema migration. Use it only with servers that support the route.
