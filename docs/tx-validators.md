# Transaction validators

Server plugins can register a `serverCore.class.TxValidator` document in the code model to enforce rules before matching transactions are stored. Validators cannot produce transactions and receive deeply frozen transaction copies. Clients cannot create, update, or remove validator documents; entries outside the system model are ignored.

```ts
builder.createDoc(serverCore.class.TxValidator, core.space.Model, {
  validator: myPlugin.validator.ValidateDocuments,
  objectClass: myPlugin.class.Document,
  txMatch: { _class: core.class.TxUpdateDoc } // optional
})
```

A validator implements `TxValidatorFunc`:

```ts
export async function validateDocuments (
  txes: TxCUD<Doc>[],
  control: TxValidatorControl
): Promise<void> {
  for (const tx of txes) {
    const stored = await control.current(tx)
    if (!isAllowed(tx, stored, control.account)) {
      throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    }
  }
}
```

The control object provides the acting account, hierarchy, model, and document reads. `current(tx)` returns a copy of the stored document with earlier transactions for the same object in this request already applied, or `undefined` for a new or removed document. `findAllUnfiltered` reads downstream of space-security middleware and therefore bypasses document-level read restrictions. Results are only for server-side validation and must never be returned to clients.

A validator can return a synchronous `() => void` finalizer instead of `undefined`. Returned finalizers run after downstream processing succeeds or fails, including when a later validator rejects. Every finalizer is attempted; a finalizer error is logged without replacing the downstream result. A validator can use this to hold a request-local lock across the downstream write, but must release the lock itself if it rejects before returning the finalizer.

`objectClass` includes subclasses, including classes registered while the server is running once they are visible in the hierarchy. A subclass created in the currently uncommitted batch is not known to hierarchy lookup yet. The cache refreshes when the class hierarchy changes.

An optional `domain` limits a validator to classes stored in that domain, for example to check a field that several task classes share.

Cost per request: for a non-system account the middleware checks every changed transaction for a write to the validator class itself (a hierarchy ancestor lookup, no I/O). Matching a transaction to its validators is then a map lookup, and only the first transaction of a class does the hierarchy walk. The middleware allocates the control object once a class matches a registered validator and copies transactions only after optional query filters match. It still traverses nested write batches with no registered validators to enforce the validator-document write restriction.

Transactions in nested `TxApplyIf` batches, including applies of a derived class, are validated together with the rest of the request in depth-first list order. A transaction object that is listed more than once is passed to the validator once per occurrence.

By default, validators run before `TxApplyIf` is unpacked. A rejection fails the complete apply batch before storage and uses a `PlatformError`; unexpected validator errors also fail closed and the client only receives a generic `InternalServerError` (details are logged on the server). System-account and derived transactions are excluded by default. A validator can opt into them with `includeSystem` and `includeDerived`.

Validators with `includeDerived` are not run before the apply is unpacked. They run after `ApplyTx`, inside its scope serialization, and see the transactions of one apply at a time (client transactions included). The all-or-nothing rejection of a whole request therefore holds only for validators without `includeDerived`; transactions of the same request that are not wrapped in an apply may already be stored when such a validator rejects.

Validators without `includeDerived` run outside any scope serialization. Two concurrent requests can both pass a check-then-write rule (for example "no duplicate") because neither sees the other's write yet. A validator author who needs such a rule to hold must either use `includeDerived`, which serializes applies that share a scope, or back the rule with a deterministic object id or a unique constraint that the storage rejects.

A validator resource that cannot be loaded is logged on the server with its resource and object class. It rejects writes of that class with a generic `InternalServerError` that does not contain the resource id, and does not prevent unrelated classes from being written.
