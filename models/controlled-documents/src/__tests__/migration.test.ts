// SPDX-License-Identifier: EPL-2.0

import { documentsId, DocumentState } from '@hcengineering/controlled-documents'
import type { MigrationClient } from '@hcengineering/model'
import documents, { DOMAIN_DOCUMENTS } from '../index'
import { documentsOperation } from '../migration'

describe('migrateInvalidDocumentState migration', () => {
  it('excludes documents with a missing or null state from controlled state cleanup', async () => {
    const find = jest.fn().mockResolvedValue([])
    const client = {
      migrateState: new Map([
        [
          documentsId,
          new Set([
            'migrateSpaceTypes',
            'migrateDocSections',
            'migrateProjectMetaRank',
            'migrateSequnce',
            'migrateDocumentMetaInternalCode',
            'migrateCancelDuplicateActiveRequests',
            'migrateExternalApprovers'
          ])
        ]
      ]),
      logger: { log: jest.fn(), error: jest.fn() },
      find,
      bulk: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockResolvedValue(undefined)
    } as unknown as MigrationClient

    await documentsOperation.migrate(client, 'upgrade')

    expect(find).toHaveBeenCalledWith(DOMAIN_DOCUMENTS, {
      _class: documents.class.ControlledDocument,
      state: { $nin: [DocumentState.Draft, null] },
      controlledState: { $exists: true }
    })
  })
})
