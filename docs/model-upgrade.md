<!-- SPDX-License-Identifier: EPL-2.0 -->

# Model initialization and upgrade

A configuration note for self-hosted users.

## Required model transactions

When a workspace is created or upgraded, the workspace service (`pods/workspace`) and the admin tool (`dev/tool`) build the platform model from the model transactions of the release. Some of these transactions can fail to apply, for example an update whose document is missing from the model.

By default, such transactions are reported and the operation continues with the rest of the model. The workspace service logs one error line per build:

```
required model transactions were not applied; set MODEL_UPGRADE_STRICT=true to fail instead
```

The log entry contains `count` and `txIds`, the IDs of the transactions that were not applied.

## `MODEL_UPGRADE_STRICT`

Set `MODEL_UPGRADE_STRICT=true` on the workspace service, or on the admin tool, to make these operations fail instead:

- Workspace creation checks the model before the database is set up and fails without creating it.
- Workspace upgrade fails before migrations run.

In both cases the error is `Failed to apply required model transactions: <transaction IDs>`.

Any other value, or no value, keeps the default behaviour. Strict mode is useful to verify a release against a copy of existing workspaces before it is rolled out.
