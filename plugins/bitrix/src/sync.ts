import attachment, { Attachment } from '@hcengineering/attachment'
import contact, { Channel, Contact } from '@hcengineering/contact'
import core, {
  PersonId,
  ApplyOperations,
  AttachedDoc,
  Class,
  concatLink,
  Data,
  Doc,
  DocumentUpdate,
  FindResult,
  generateId,
  Hierarchy,
  Mixin,
  MixinData,
  MixinUpdate,
  Ref,
  Space,
  Timestamp,
  TxOperations,
  TxProcessor,
  WithLookup,
  type Blob as PlatformBlob
} from '@hcengineering/core'
import gmail, { Message } from '@hcengineering/gmail'
import recruit from '@hcengineering/recruit'
import tags, { TagElement } from '@hcengineering/tags'
import { deepEqual } from 'fast-equals'
import { BitrixClient } from './client'
import bitrix from './index'
import {
  BitrixActivity,
  BitrixEntityMapping,
  BitrixEntityType,
  BitrixFieldMapping,
  BitrixFiles,
  BitrixOwnerType,
  BitrixResult,
  BitrixSyncDoc,
  LoginInfo
} from './types'
import { convert, ConvertResult } from './utils'
import chunter, { ChatMessage } from '@hcengineering/chunter'

async function updateDoc (client: ApplyOperations, doc: Doc, raw: Doc | Data<Doc>, date: Timestamp): Promise<Doc> {
  // We need to update fields if they are different.
  const documentUpdate: DocumentUpdate<Doc> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (['_class', '_id', 'modifiedBy', 'modifiedOn', 'space', 'attachedTo', 'attachedToClass'].includes(k)) {
      continue
    }
    const dv = (doc as any)[k]
    if (!deepEqual(dv, v) && v != null) {
      ;(documentUpdate as any)[k] = v
    }
  }
  if (Object.keys(documentUpdate).length > 0) {
    await client.update(doc, documentUpdate, false, date, doc.modifiedBy)
    TxProcessor.applyUpdate(doc, documentUpdate)
  }
  return doc
}

async function updateMixin (
  client: ApplyOperations,
  doc: Doc,
  raw: Doc | Data<Doc>,
  mixin: Ref<Class<Mixin<Doc>>>,
  modifiedBy: PersonId,
  modifiedOn: Timestamp
): Promise<Doc> {
  // We need to update fields if they are different.

  if (!client.getHierarchy().hasMixin(doc, mixin)) {
    await client.createMixin(
      doc._id,
      doc._class,
      doc.space,
      mixin,
      raw as MixinData<Doc, Mixin<Doc>>,
      modifiedOn,
      modifiedBy
    )
    return doc
  }

  const documentUpdate: MixinUpdate<Doc, Doc> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (['_class', '_id', 'modifiedBy', 'modifiedOn', 'space', 'attachedTo', 'attachedToClass'].includes(k)) {
      continue
    }
    const dv = (doc as any)[k]
    if (!deepEqual(dv, v) && v != null) {
      ;(documentUpdate as any)[k] = v
    }
  }
  if (Object.keys(documentUpdate).length > 0) {
    await client.updateMixin(doc._id, doc._class, doc.space, mixin, documentUpdate, modifiedOn, modifiedBy)
  }
  return doc
}

/**
 * Writes one Bitrix record and calls the monitor after a confirmed commit.
 * @public
 */
export async function syncDocument (
  client: TxOperations,
  existing: Doc | undefined,
  resultDoc: ConvertResult,
  info: LoginInfo,
  frontUrl: string,
  ops: SyncOptions,
  extraDocs: Map<Ref<Class<Doc>>, Doc[]>,
  monitor?: (doc: ConvertResult) => void
): Promise<void> {
  if (await syncDocumentConfirmed(client, existing, resultDoc, info, frontUrl, ops, extraDocs)) {
    monitor?.(resultDoc)
  }
}

async function syncDocumentConfirmed (
  client: TxOperations,
  existing: Doc | undefined,
  resultDoc: ConvertResult,
  info: LoginInfo,
  frontUrl: string,
  ops: SyncOptions,
  extraDocs: Map<Ref<Class<Doc>>, Doc[]>
): Promise<boolean> {
  const hierarchy = client.getHierarchy()
  try {
    if (existing !== undefined) {
      // We need update document id.
      resultDoc.document._id = existing._id as Ref<BitrixSyncDoc>
    }
    const applyOp = client.apply(resultDoc.document._id)

    // Operations could add more change instructions
    for (const op of resultDoc.postOperations) {
      await op(resultDoc, extraDocs, ops, existing)
    }

    // const newDoc = existing === undefined
    existing = await updateMainDoc(applyOp)

    const mixins = { ...resultDoc.mixins }

    // Add bitrix sync mixin
    mixins[bitrix.mixin.BitrixSyncDoc] = {
      type: resultDoc.document.type,
      bitrixId: resultDoc.document.bitrixId,
      syncTime: Date.now()
    }

    // Check and update mixins
    await updateMixins(mixins, hierarchy, existing, applyOp, resultDoc.document)

    // Just create supplier documents, like TagElements.
    for (const ed of resultDoc.extraDocs) {
      const { _class, space, _id, ...data } = ed
      await applyOp.createDoc(_class, space, data, _id, resultDoc.document.modifiedOn, resultDoc.document.modifiedBy)
    }

    const idMapping = new Map<Ref<Doc>, Ref<Doc>>()

    // Find all attachment documents to existing.
    const byClass = new Map<Ref<Class<Doc>>, (AttachedDoc & BitrixSyncDoc)[]>()

    for (const d of resultDoc.extraSync) {
      byClass.set(d._class, [...(byClass.get(d._class) ?? []), d])
    }

    for (const [cl, vals] of byClass.entries()) {
      await syncClass(applyOp, cl, vals, idMapping, resultDoc.document._id)
    }

    if (ops.syncAttachments ?? true) {
      // Sync gmail documents
      const emailAccount = resultDoc.extraSync.find(
        (it) =>
          it._class === contact.class.Channel && (it as unknown as Channel).provider === contact.channelProvider.Email
      )
      if (resultDoc.gmailDocuments.length > 0 && emailAccount !== undefined) {
        const emailReadId = idMapping.get(emailAccount._id) ?? emailAccount._id
        await syncClass(applyOp, gmail.class.Message, resultDoc.gmailDocuments, idMapping, emailReadId)
      }

      const attachIds = Array.from(
        new Set(resultDoc.blobs.map((it) => idMapping.get(it[0].attachedTo) ?? it[0].attachedTo)).values()
      )

      const existingBlobs = await client.findAll(attachment.class.Attachment, {
        attachedTo: { $in: [resultDoc.document._id, ...attachIds] }
      })
      for (const [ed, op, upd] of resultDoc.blobs) {
        let existing = existingBlobs.find((it) => {
          const bdoc = hierarchy.as<Doc, BitrixSyncDoc>(it, bitrix.mixin.BitrixSyncDoc)
          return bdoc.bitrixId === ed.bitrixId
        })
        // Check attachment document exists in our storage.

        if (existing !== undefined) {
          const ex = existing
          try {
            const resp = await fetch(concatLink(frontUrl, `/files?file=${existing?.file}&token=${info.token}`), {
              method: 'GET'
            })
            if (!resp.ok) {
              // Attachment is broken and need to be re-added.
              await applyOp.remove(ex)
              existing = undefined
            }
          } catch (err: any) {
            console.error(err)
            await applyOp.remove(ex)
            existing = undefined
          }
        }

        // For Attachments, just do it once per attachment and assume it is not changed.
        if (existing === undefined) {
          const attachmentId: Ref<Attachment> = generateId()
          try {
            const edData = await op()
            if (edData === undefined) {
              console.error('Failed to retrieve document data', ed.name)
              continue
            }
            const data = new FormData()
            data.append('file', edData)

            upd(edData, ed)

            ed.lastModified = edData.lastModified
            ed.size = edData.size
            ed.type = edData.type

            let updated = false
            for (const existingObj of existingBlobs) {
              if (
                existingObj.name === ed.name &&
                existingObj.size === ed.size &&
                (existingObj.type ?? null) === (ed.type ?? null)
              ) {
                if (!updated) {
                  await updateAttachedDoc(existingObj, applyOp, ed)
                  updated = true
                } else {
                  // Remove duplicate attachment
                  await applyOp.remove(existingObj)
                }
              }
            }

            if (!updated) {
              // No attachment, send to server
              const resp = await fetch(concatLink(frontUrl, '/files'), {
                method: 'POST',
                headers: {
                  Authorization: 'Bearer ' + info.token
                },
                body: data
              })
              if (resp.status === 200) {
                const uuid = (await resp.text()) as Ref<PlatformBlob>

                ed.file = uuid
                ed._id = attachmentId as Ref<Attachment & BitrixSyncDoc>

                await updateAttachedDoc(undefined, applyOp, ed)
              }
            }
          } catch (err: any) {
            console.error(err)
          }
        }
      }
    }
    const committed = await applyOp.commit()
    const confirmation: unknown = committed?.result
    if (confirmation !== true) return false
  } catch (err) {
    console.error(err)
    return false
  }
  return true

  async function syncClass (
    applyOp: ApplyOperations,
    cl: Ref<Class<Doc>>,
    vals: (AttachedDoc & BitrixSyncDoc)[],
    idMapping: Map<Ref<Doc>, Ref<Doc>>,
    attachedTo: Ref<Doc>
  ): Promise<void> {
    if (applyOp.getHierarchy().isDerived(cl, core.class.AttachedDoc)) {
      const existingByClass = await client.findAll(cl, {
        attachedTo
      })

      for (const valValue of vals) {
        const id = idMapping.get(valValue.attachedTo)
        if (id !== undefined) {
          valValue.attachedTo = id
        } else {
          // Update document id, for existing document.
          valValue.attachedTo = attachedTo
        }
        const existingIdx = existingByClass.findIndex((it) => {
          const bdoc = hierarchy.as<Doc, BitrixSyncDoc>(it, bitrix.mixin.BitrixSyncDoc)
          return bdoc.bitrixId === valValue.bitrixId && (bdoc.type ?? null) === (valValue.type ?? null)
        })
        let existing: Doc | undefined
        if (existingIdx >= 0) {
          existing = existingByClass.splice(existingIdx, 1).shift()
          if (existing !== undefined) {
            idMapping.set(valValue._id, existing._id)
          }
        }
        await updateAttachedDoc(existing, applyOp, valValue)
      }

      // Remove previous merged documents, probable they are deleted in bitrix or wrongly migrated.
      for (const doc of existingByClass) {
        await applyOp.remove(doc)
      }
    }
  }

  async function updateAttachedDoc (
    existing: WithLookup<Doc> | undefined,
    applyOp: ApplyOperations,
    valValue: AttachedDoc & BitrixSyncDoc
  ): Promise<void> {
    if (existing !== undefined) {
      // We need to update fields if they are different.
      existing = await updateDoc(applyOp, existing, valValue, Date.now())
      const existingM = hierarchy.as(existing, bitrix.mixin.BitrixSyncDoc)
      await updateMixin(
        applyOp,
        existingM,
        {
          type: valValue.type,
          bitrixId: valValue.bitrixId
        },
        bitrix.mixin.BitrixSyncDoc,
        valValue.modifiedBy,
        valValue.modifiedOn
      )
    } else {
      const { bitrixId, ...data } = valValue
      await applyOp.addCollection<Doc, AttachedDoc>(
        valValue._class,
        valValue.space,
        valValue.attachedTo,
        valValue.attachedToClass,
        valValue.collection,
        data,
        valValue._id,
        valValue.modifiedOn,
        valValue.modifiedBy
      )

      await applyOp.createMixin<Doc, BitrixSyncDoc>(
        valValue._id,
        valValue._class,
        valValue.space,
        bitrix.mixin.BitrixSyncDoc,
        {
          type: valValue.type,
          bitrixId: valValue.bitrixId
        },
        valValue.modifiedOn,
        valValue.modifiedBy
      )
    }
  }

  async function updateMainDoc (applyOp: ApplyOperations): Promise<BitrixSyncDoc> {
    if (existing !== undefined) {
      // We need to update fields if they are different.
      return (await updateDoc(applyOp, existing, resultDoc.document, resultDoc.document.modifiedOn)) as BitrixSyncDoc
      // Go over extra documents.
    } else {
      const { bitrixId, ...data } = resultDoc.document
      const id = await applyOp.createDoc<Doc>(
        resultDoc.document._class,
        resultDoc.document.space,
        data,
        resultDoc.document._id,
        resultDoc.document.modifiedOn,
        resultDoc.document.modifiedBy
      )
      resultDoc.document._id = id as Ref<BitrixSyncDoc>

      return resultDoc.document
    }
  }
}

async function updateMixins (
  mixins: Record<Ref<Mixin<Doc>>, Data<Doc>>,
  hierarchy: Hierarchy,
  existing: Doc,
  applyOp: ApplyOperations,
  resultDoc: BitrixSyncDoc
): Promise<void> {
  for (const [m, mv] of Object.entries(mixins)) {
    const mRef = m as Ref<Mixin<Doc>>
    if (!hierarchy.hasMixin(existing, mRef)) {
      await applyOp.createMixin(
        resultDoc._id,
        resultDoc._class,
        resultDoc.space,
        m as Ref<Mixin<Doc>>,
        mv,
        resultDoc.modifiedOn,
        resultDoc.modifiedBy
      )
    } else {
      const existingM = hierarchy.as(existing, mRef)
      await updateMixin(applyOp, existingM, mv, mRef, resultDoc.modifiedBy, resultDoc.modifiedOn)
    }
  }
}

/**
 * @public
 */
export function processComment (comment: string): string {
  comment = comment.split('\n').join('\n</br>')
  comment = comment
    .split(/\[(\/?[^[\]]+)]/gi)
    .map((args: string) => {
      if (args.startsWith('/URL')) {
        return '</a>'
      }

      if (args.startsWith('URL=')) {
        return `<a href="${args.substring(4)}">`
      }
      if (args.includes('/FONT')) {
        return '</span>'
      }
      if (args.includes('FONT')) {
        return `<span style="font: ${args.substring(4)};">`
      }

      if (args.includes('/SIZE')) {
        return '</span>'
      }
      if (args.includes('SIZE')) {
        return `<span style="font-size: ${args.substring(4)};">`
      }

      if (args.includes('/COLOR')) {
        return '</span>'
      }
      if (args.includes('COLOR')) {
        return `<span style="color: ${args.substring(5)};">`
      }

      if (args.includes('/IMG')) {
        return '"/>'
      }
      if (args.includes('IMG')) {
        return `<img ${args.substring(3)} src="`
      }

      if (args.includes('/TABLE')) {
        return '</table>'
      }
      if (args.includes('TABLE')) {
        return '<table>'
      }

      return `<${args}>`
    })
    .join()
  return comment
}

/**
 * @public
 */
export const defaultSyncPeriod = 1000 * 60 * 60 * 24

/** Outcome of a synchronization run, including records from nested runs. @public */
export interface BitrixSyncReport {
  /** Records whose write the workspace confirmed. */
  synchronized: number
  /** Failed or unconfirmed writes and errors outside pagination. */
  failed: number
  /** Source rows consumed by the requested scan, including skips and duplicates. */
  recordsRead: number
  /** At least one scan could not reliably reach the end of its source. */
  incomplete: boolean
}

/**
 * @public
 */
export interface SyncOptions {
  client: TxOperations
  bitrixClient: BitrixClient
  space: Ref<Space> | undefined
  mapping: WithLookup<BitrixEntityMapping>
  limit: number
  skip?: number
  direction: 'ASC' | 'DSC'
  frontUrl: string
  loginInfo: LoginInfo
  monitor: (total: number) => void
  blobProvider?: (blobRef: { file: string, id: string }) => Promise<Blob | undefined>
  extraFilter?: Record<string, any>
  syncPeriod?: number

  // Override to skip synchronization for few areas
  syncComments?: boolean
  syncEmails?: boolean
  syncAttachments?: boolean
  syncVacancy?: boolean
  /** Receives the final counts, including incomplete scans and setup failures. */
  report?: (report: BitrixSyncReport) => void
}

const MAX_MEMBERSHIP_CHECKS = 100
const MEMBERSHIP_BATCH_SIZE = 100
const MAX_USER_PAGES = 200

function isBitrixId (id: unknown): id is string | number {
  return (
    (typeof id === 'string' || typeof id === 'number') &&
    /^[1-9]\d*$/.test(String(id)) &&
    Number.isSafeInteger(Number(id))
  )
}

type PendingMemberships = Map<Ref<Doc>, (doc: BitrixSyncDoc) => Promise<void>>

interface SyncOptionsExtra {
  ownerTypeValues: BitrixOwnerType[]
  commentFieldKeys: string[]
  allMappings: FindResult<BitrixEntityMapping>
  userList: Map<string, PersonId>
  outcome: BitrixSyncReport
  activeRecords: Map<string, PendingMemberships>
  membershipChecks: { remaining: number }
}

interface EntitySyncResult {
  documents: BitrixSyncDoc[]
  sourceComplete: boolean
  recordsRead: number
}

/**
 * @public
 */
export async function performSynchronization (ops: SyncOptions): Promise<BitrixSyncDoc[]> {
  const outcome: BitrixSyncReport = { synchronized: 0, failed: 0, recordsRead: 0, incomplete: false }
  try {
    const commentFields = await ops.bitrixClient.call(BitrixEntityType.Comment + '.fields', {})

    const ownerTypes = await ops.bitrixClient.call('crm.enum.ownertype', {})

    const ownerTypeValues = ownerTypes.result as BitrixOwnerType[]

    const commentFieldKeys = Object.keys(commentFields.result)

    const allEmployee: any = []
    // const allEmployee = await ops.client.findAll(contact.class.PersonAccount, {})

    const allMappings = await ops.client.findAll<BitrixEntityMapping>(
      bitrix.class.EntityMapping,
      {},
      {
        lookup: {
          _id: {
            fields: bitrix.class.FieldMapping
          }
        }
      }
    )

    const userList = new Map<string, PersonId>()

    // Fill all users and create new ones, if required.
    await synchronizeUsers(userList, ops, allEmployee)

    const result = await doPerformSync({
      ...ops,
      ownerTypeValues,
      commentFieldKeys,
      allMappings,
      userList,
      outcome,
      activeRecords: new Map(),
      membershipChecks: { remaining: MAX_MEMBERSHIP_CHECKS },
      monitor: (total) => {
        outcome.recordsRead++
        ops.monitor?.(total)
      }
    })
    return result.documents
  } catch (err) {
    outcome.failed++
    throw err
  } finally {
    ops.report?.(outcome)
  }
}

async function doPerformSync (
  ops: SyncOptions & SyncOptionsExtra,
  onActiveContact?: (memberships: PendingMemberships) => void
): Promise<EntitySyncResult> {
  const run: EntitySyncResult = { documents: [], sourceComplete: false, recordsRead: 0 }

  try {
    if (ops.space === undefined || ops.mapping.$lookup?.fields === undefined) {
      return run
    }
    const initialOffset = ops.skip ?? 0
    let offset = initialOffset
    let sourceTotal: number | undefined
    let consistent = true
    let reachedEnd = false
    let previousPageHadNoNewIds = false
    const limit = Number.isFinite(ops.limit) ? Math.floor(ops.limit) : 0
    const seenIds = new Set<string>()

    const sel = ['*', 'UF_*', 'EMAIL', 'IM', 'WEB']

    const allTagElements = await ops.client.findAll<TagElement>(tags.class.TagElement, {})

    const extraDocs = new Map<Ref<Class<Doc>>, Doc[]>()

    extraDocs.set(recruit.class.Vacancy, await ops.client.findAll(recruit.class.Vacancy, {}))
    extraDocs.set(recruit.class.Applicant, await ops.client.findAll(recruit.class.Applicant, {}))

    while (run.recordsRead < limit) {
      const q: Record<string, any> = {
        select: sel,
        order: { ID: ops.direction },
        start: offset
      }
      if (ops.extraFilter !== undefined) {
        q.filter = ops.extraFilter
      }
      let result: BitrixResult
      try {
        result = await ops.bitrixClient.call(ops.mapping.type + '.list', q)
      } catch (err) {
        console.error('Failed to read Bitrix page', err)
        break
      }
      if (!Array.isArray(result?.result)) break
      if (
        !Number.isSafeInteger(result.total) ||
        result.total < 0 ||
        (sourceTotal !== undefined && result.total !== sourceTotal)
      ) {
        consistent = false
      }
      sourceTotal = result.total

      const fields = ops.mapping.$lookup?.fields as BitrixFieldMapping[]

      const toProcess = result.result
      const syncTime = Date.now()
      const remaining = limit - run.recordsRead
      const records = toProcess.slice(0, remaining)

      const existingDocuments = await ops.client.findAll<Doc>(ops.mapping.ofClass, {
        [bitrix.mixin.BitrixSyncDoc + '.bitrixId']: { $in: records.map((it) => String(it?.ID)) },
        [bitrix.mixin.BitrixSyncDoc + '.type']: ops.mapping.type
      })
      const defaultCategories = await ops.client.findAll(tags.class.TagCategory, {
        default: true
      })
      const seenBeforePage = seenIds.size
      for (const r of records) {
        run.recordsRead++
        ops.monitor(result.total)
        if ((typeof r?.ID !== 'string' || r.ID.trim().length === 0) && !Number.isSafeInteger(r?.ID)) {
          consistent = false
          ops.outcome.failed++
          continue
        }
        const id = String(r.ID)
        if (seenIds.has(id)) {
          consistent = false
          continue
        }
        seenIds.add(id)
        const recordKey = JSON.stringify([ops.mapping.type, id])
        const pending = ops.activeRecords.get(recordKey)
        if (pending !== undefined) {
          if (onActiveContact !== undefined) onActiveContact(pending)
          else ops.outcome.failed++
          continue
        }
        const existingDoc = existingDocuments.find(
          (it) => ops.client.getHierarchy().as(it, bitrix.mixin.BitrixSyncDoc).bitrixId === id
        )
        if (existingDoc !== undefined) {
          const bd = ops.client.getHierarchy().as(existingDoc, bitrix.mixin.BitrixSyncDoc)
          if (bd.syncTime !== undefined && bd.syncTime + (ops.syncPeriod ?? defaultSyncPeriod) > syncTime) {
            continue
          }
        }
        const memberships = new Map<Ref<Doc>, (doc: BitrixSyncDoc) => Promise<void>>()
        ops.activeRecords.set(recordKey, memberships)
        try {
          const res = await convert(
            ops.client,
            ops.mapping,
            ops.space,
            fields,
            r,
            ops.userList,
            existingDoc,
            defaultCategories,
            allTagElements,
            ops.blobProvider
          )

          if (ops.mapping.comments && ((ops.syncComments ?? true) || (ops.syncEmails ?? true))) {
            await downloadComments(res, ops, ops.commentFieldKeys, ops.userList, ops.ownerTypeValues)
          }

          if (res.syncRequests.length > 0) {
            for (const r of res.syncRequests) {
              const m = ops.allMappings.find((it) => (it.type ?? null) === (r.type ?? null))
              if (m !== undefined) {
                const nested = await doPerformSync({
                  ...ops,
                  mapping: m,
                  skip: 0,
                  extraFilter: { ID: r.bitrixId },
                  monitor: () => {}
                })
                const d = nested.documents.find((doc) => doc.bitrixId === r.bitrixId)
                if (d !== undefined) {
                  r.update(d._id)
                }
              }
            }
          }

          const confirmed = await syncDocumentConfirmed(
            ops.client,
            existingDoc,
            res,
            ops.loginInfo,
            ops.frontUrl,
            { ...ops, syncAttachments: ops.mapping.attachments && (ops.syncAttachments ?? true) },
            extraDocs
          )
          if (!confirmed) {
            ops.outcome.failed++
            continue
          }
          ops.outcome.synchronized++
          run.documents.push(res.document)
          for (const d of res.extraDocs) {
            // update tags if required
            if (d._class === tags.class.TagElement) {
              allTagElements.push(d as TagElement)
            }
          }

          for (const addMember of memberships.values()) {
            try {
              await addMember(res.document)
            } catch (err) {
              ops.outcome.failed++
              console.error('Failed to add Bitrix organization member', err)
            }
          }

          if (ops.mapping.type === BitrixEntityType.Company) {
            // We need to perform contact mapping if they are defined.
            const contactMapping = ops.allMappings.find((it) => it.type === BitrixEntityType.Contact)
            if (contactMapping !== undefined) {
              await performOrganizationContactSynchronization(
                {
                  ...ops,
                  mapping: contactMapping,
                  limit: 100
                },
                {
                  res
                }
              )
            }
          }
        } catch (err) {
          ops.outcome.failed++
          console.error('Failed to synchronize Bitrix record', id, err)
          await new Promise((resolve) => {
            // Sleep for a while
            setTimeout(resolve, 1000)
          })
        } finally {
          ops.activeRecords.delete(recordKey)
        }
      }

      const pageEnd = offset + toProcess.length
      if (result.next === undefined) {
        const startedPastEnd = offset === initialOffset && toProcess.length === 0 && offset > sourceTotal
        reachedEnd = toProcess.length <= remaining && (pageEnd === sourceTotal || startedPastEnd)
        break
      }
      const pageHadNoNewIds = seenIds.size === seenBeforePage
      if (
        toProcess.length === 0 ||
        (pageHadNoNewIds && previousPageHadNoNewIds) ||
        !Number.isSafeInteger(result.next) ||
        result.next <= offset ||
        result.next !== pageEnd
      ) {
        break
      }
      // The cursor can remain usable even when the reported total has become stale.
      if (result.next >= sourceTotal) consistent = false
      previousPageHadNoNewIds = pageHadNoNewIds
      offset = result.next
    }
    run.sourceComplete = initialOffset === 0 && consistent && reachedEnd
    if (!consistent || !reachedEnd) ops.outcome.incomplete = true
  } catch (err) {
    ops.outcome.failed++
    ops.outcome.incomplete = true
    console.error(err)
  }
  return run
}

async function performOrganizationContactSynchronization (
  ops: SyncOptions & SyncOptionsExtra,
  extra: {
    res: ConvertResult
  }
): Promise<void> {
  const organization = extra.res.document
  const deferred = new Set<PendingMemberships>()
  const contacts = await doPerformSync(
    {
      ...ops,
      skip: 0,
      extraFilter: { COMPANY_ID: organization.bitrixId },
      monitor: () => {}
    },
    (memberships) => deferred.add(memberships)
  )
  const existingMembers = await ops.client.findAll(contact.class.Member, { attachedTo: organization._id })
  const addMember = async (doc: BitrixSyncDoc): Promise<void> => {
    const member = doc._id as unknown as Ref<Contact>
    const existing = existingMembers.findIndex((entry) => entry.contact === member)
    if (existing !== -1) {
      existingMembers.splice(existing, 1)
      return
    }
    await ops.client.addCollection(
      contact.class.Member,
      organization.space,
      organization._id,
      organization._class,
      'members',
      {
        contact: member
      }
    )
  }
  for (const doc of contacts.documents) {
    await addMember(doc)
  }
  // An ancestor cannot finish writing until this scan returns.
  for (const memberships of deferred) {
    memberships.set(organization._id, addMember)
  }
  // A consistent scan can still miss a contact if the rows move between pages.
  if (!contacts.sourceComplete || contacts.documents.length !== contacts.recordsRead) return
  if (!isBitrixId(organization.bitrixId)) return
  const hierarchy = ops.client.getHierarchy()
  // Unmapped members use no request, so keep reading until the allowance is spent or no member is left.
  for (
    let start = 0;
    start < existingMembers.length && ops.membershipChecks.remaining > 0;
    start += MEMBERSHIP_BATCH_SIZE
  ) {
    const candidates = existingMembers.slice(start, start + MEMBERSHIP_BATCH_SIZE)
    const localContacts = await ops.client.findAll(ops.mapping.ofClass, {
      _id: { $in: candidates.map((member) => member.contact) },
      [bitrix.mixin.BitrixSyncDoc + '.type']: BitrixEntityType.Contact
    })
    const byId = new Map(localContacts.map((doc) => [doc._id, hierarchy.as(doc, bitrix.mixin.BitrixSyncDoc)]))
    for (const member of candidates) {
      if (ops.membershipChecks.remaining <= 0) return
      const mappedContact = byId.get(member.contact)
      const id = mappedContact?.bitrixId
      if (mappedContact?.type !== BitrixEntityType.Contact || !isBitrixId(id)) continue
      ops.membershipChecks.remaining--
      if (await isConfirmedFormerMember(ops.bitrixClient, String(id), organization.bitrixId)) {
        await ops.client.remove(member)
      }
    }
  }
}

async function isConfirmedFormerMember (client: BitrixClient, contactId: string, companyId: string): Promise<boolean> {
  try {
    const response = await client.call('crm.contact.company.items.get', { id: contactId })
    return (
      response != null &&
      !('error' in response) &&
      !('error_description' in response) &&
      response.next === undefined &&
      Array.isArray(response.result) &&
      (response.total === undefined || response.total === response.result.length) &&
      response.result.every((binding) => isBitrixId(binding?.COMPANY_ID) && String(binding.COMPANY_ID) !== companyId)
    )
  } catch {
    return false
  }
}

async function downloadComments (
  res: ConvertResult,
  ops: {
    client: TxOperations
    bitrixClient: BitrixClient
    space: Ref<Space> | undefined
    mapping: WithLookup<BitrixEntityMapping>
    limit: number
    direction: 'ASC' | 'DSC'
    frontUrl: string
    loginInfo: LoginInfo
    monitor: (total: number) => void
    blobProvider?: ((blobRef: { file: string, id: string }) => Promise<Blob | undefined>) | undefined
    syncComments?: boolean
    syncEmails?: boolean
  },
  commentFieldKeys: string[],
  userList: Map<string, PersonId>,
  ownerTypeValues: BitrixOwnerType[]
): Promise<void> {
  const entityType = ops.mapping.type.replace('crm.', '')
  const ownerType = ownerTypeValues.find((it) => it.SYMBOL_CODE.toLowerCase() === entityType)
  if (ownerType === undefined) {
    throw new Error(`No owner type found for ${entityType}`)
  }
  if (ops.syncComments ?? true) {
    const commentsData = await ops.bitrixClient.call(BitrixEntityType.Comment + '.list', {
      filter: {
        ENTITY_ID: res.document.bitrixId,
        ENTITY_TYPE: entityType
      },
      select: commentFieldKeys,
      order: { ID: ops.direction }
    })
    for (const it of commentsData.result) {
      const c: ChatMessage & BitrixSyncDoc = {
        _id: generateId(),
        _class: chunter.class.ChatMessage,
        message: processComment(it.COMMENT as string),
        bitrixId: `${it.ID as string}`,
        type: it.ENTITY_TYPE,
        attachedTo: res.document._id,
        attachedToClass: res.document._class,
        collection: 'comments',
        space: res.document.space,
        modifiedBy: userList.get(it.AUTHOR_ID) ?? core.account.System,
        modifiedOn: new Date(it.CREATED ?? new Date().toString()).getTime(),
        attachments: 0
      }
      if (Object.keys(it.FILES ?? {}).length > 0) {
        for (const [, v] of Object.entries(it.FILES as BitrixFiles)) {
          c.message += `</br> Attachment: <a href='${v.urlDownload}'>${v.name} by ${v.authorName}</a>`
          // Direct link, we could download using fetch.
          c.attachments = (c.attachments ?? 0) + 1
          res.blobs.push([
            {
              _id: generateId(),
              _class: attachment.class.Attachment,
              attachedTo: c._id,
              attachedToClass: c._class,
              bitrixId: `attach-${v.id}`,
              collection: 'attachments',
              file: '' as Ref<PlatformBlob>,
              lastModified: Date.now(),
              modifiedBy: userList.get(it.AUTHOR_ID) ?? core.account.System,
              modifiedOn: new Date(it.CREATED ?? new Date().toString()).getTime(),
              name: v.name,
              size: v.size,
              space: c.space,
              type: 'file'
            },
            async (): Promise<File | undefined> => {
              const blob = await ops.blobProvider?.({ file: v.urlDownload, id: `${v.id}` })
              if (blob !== undefined) {
                return new File([blob], v.name)
              }
            },
            (file: File, attach: Attachment) => {
              attach.attachedTo = c._id
              attach.type = file.type
              attach.size = file.size
              attach.name = file.name
            }
          ])
        }
      }
      res.extraSync.push(c)
    }
  }
  if (ops.syncEmails ?? true) {
    const emailAccount = res.extraSync.find(
      (it) =>
        it._class === contact.class.Channel && (it as unknown as Channel).provider === contact.channelProvider.Email
    )
    if (emailAccount !== undefined) {
      const communications = await ops.bitrixClient.call('crm.activity.list', {
        order: { ID: 'DESC' },
        filter: {
          OWNER_ID: res.document.bitrixId,
          OWNER_TYPE_ID: ownerType.ID
        },
        select: ['*', 'COMMUNICATIONS']
      })
      const cr = Array.isArray(communications.result)
        ? (communications.result as BitrixActivity[])
        : [communications.result as BitrixActivity]
      for (const comm of cr) {
        if (comm.PROVIDER_TYPE_ID === 'EMAIL') {
          const parser = new DOMParser()

          const c: Message & BitrixSyncDoc = {
            _id: generateId(),
            _class: gmail.class.Message,
            content: comm.DESCRIPTION,
            textContent:
              (parser.parseFromString(comm.DESCRIPTION, 'text/html').textContent ?? '')
                .split('\n')
                .slice(0, 3)
                .join('\n') ?? '',
            incoming: comm.DIRECTION === '1',
            sendOn: new Date(comm.CREATED ?? new Date().toString()).getTime(),
            subject: comm.SUBJECT,
            bitrixId: `${comm.ID}`,
            from: comm.SETTINGS?.EMAIL_META?.from ?? '',
            to: comm.SETTINGS?.EMAIL_META?.to ?? '',
            replyTo: comm.SETTINGS?.EMAIL_META?.replyTo ?? comm.SETTINGS?.MESSAGE_HEADERS?.['Reply-To'] ?? '',
            messageId: comm.SETTINGS?.MESSAGE_HEADERS?.['Message-Id'] ?? '',
            attachedTo: emailAccount._id as unknown as Ref<Channel>,
            attachedToClass: emailAccount._class,
            collection: 'items',
            space: res.document.space,
            modifiedBy: userList.get(comm.AUTHOR_ID) ?? core.account.System,
            modifiedOn: new Date(comm.CREATED ?? new Date().toString()).getTime()
          }
          res.gmailDocuments.push(c)
        }
      }
    }
  }
}

async function synchronizeUsers (
  userList: Map<string, PersonId>,
  ops: {
    client: TxOperations
    bitrixClient: BitrixClient
    space: Ref<Space> | undefined
    mapping: WithLookup<BitrixEntityMapping>
    limit: number
    direction: 'ASC' | 'DSC'
    frontUrl: string
    loginInfo: LoginInfo
    monitor: (total: number) => void
    blobProvider?: ((blobRef: { file: string, id: string }) => Promise<Blob | undefined>) | undefined
  },
  allEmployee: FindResult<any>
): Promise<void> {
  let totalUsers: number | undefined
  let offset = 0

  const employeesList = await ops.client.findAll(
    contact.mixin.Employee,
    {},
    {
      lookup: {
        _id: {
          channels: contact.class.Channel
        }
      }
    }
  )
  const employees = new Map(employeesList.map((it) => [it._id, it]))

  for (let page = 0; page < MAX_USER_PAGES; page++) {
    const users = await ops.bitrixClient.call('user.search', { start: offset })
    if (
      users == null ||
      'error' in users ||
      'error_description' in users ||
      !Array.isArray(users.result) ||
      !Number.isSafeInteger(users.total) ||
      users.total < 0 ||
      (totalUsers !== undefined && users.total !== totalUsers)
    ) {
      throw new Error('Invalid Bitrix user pagination')
    }
    totalUsers = users.total
    const end = offset + users.result.length
    if (
      (users.next === undefined && end !== totalUsers) ||
      (users.next !== undefined &&
        (users.result.length === 0 || !Number.isSafeInteger(users.next) || users.next !== end || end >= totalUsers))
    ) {
      throw new Error('Invalid Bitrix user pagination')
    }
    for (const u of users.result) {
      if (!isBitrixId(u?.ID) || userList.has(String(u.ID))) {
        throw new Error('Invalid Bitrix user pagination')
      }
      let account = allEmployee.find((it) => it.email === u.EMAIL)

      if (account === undefined) {
        // Try to find from employee
        employeesList.forEach((it) => {
          if ((it.$lookup?.channels as Channel[])?.some((q) => q.value === u.EMAIL)) {
            account = allEmployee.find((qit) => qit.person === it._id)
          }
        })
      }

      const accountId = account?._id
      if (accountId === undefined) {
        // const employeeId = await ops.client.createDoc(contact.class.Person, contact.space.Contacts, {
        //   name: combineName(u.NAME, u.LAST_NAME),
        //   avatarType: AvatarType.EXTERNAL,
        //   avatarProps: { url: u.PERSONAL_PHOTO },
        //   city: u.PERSONAL_CITY
        // })
        // await ops.client.createMixin(employeeId, contact.class.Person, contact.space.Contacts, contact.mixin.Employee, {
        //   active: u.ACTIVE
        // })
        // accountId = await ops.client.createDoc(contact.class.PersonAccount, core.space.Model, {
        //   email: u.EMAIL,
        //   person: employeeId,
        //   role: AccountRole.User
        // })
        // if (u.EMAIL !== undefined && u.EMAIL !== null) {
        //   await ops.client.addCollection(
        //     contact.class.Channel,
        //     contact.space.Contacts,
        //     employeeId,
        //     contact.mixin.Employee,
        //     'channels',
        //     {
        //       provider: contact.channelProvider.Email,
        //       value: u.EMAIL.trim()
        //     }
        //   )
        // }
        // await ops.client.createMixin<Doc, BitrixSyncDoc>(
        //   employeeId,
        //   contact.mixin.Employee,
        //   contact.space.Contacts,
        //   bitrix.mixin.BitrixSyncDoc,
        //   {
        //     type: 'employee',
        //     bitrixId: `${u.ID as string}`,
        //     syncTime: Date.now()
        //   }
        // )
      } else if (account != null) {
        const emp = employees.get(account.person)
        if (emp !== undefined && !ops.client.getHierarchy().hasMixin(emp, bitrix.mixin.BitrixSyncDoc)) {
          await ops.client.createMixin<Doc, BitrixSyncDoc>(emp._id, emp._class, emp.space, bitrix.mixin.BitrixSyncDoc, {
            type: 'employee',
            bitrixId: `${u.ID as string}`,
            syncTime: Date.now()
          })
        }
        // TODO: Commented to replace names
        // if (emp !== undefined && emp.name !== combineName(u.NAME, u.LAST_NAME)) {
        //   await ops.client.update(emp, { name: combineName(u.NAME, u.LAST_NAME) })
        // }
        // if (account.name !== combineName(u.NAME, u.LAST_NAME)) {
        //   await ops.client.update(account, { name: combineName(u.NAME, u.LAST_NAME) })
        // }
      }
      userList.set(String(u.ID), accountId)
    }
    if (users.next === undefined) return
    offset = users.next
  }
  throw new Error('Bitrix user pagination exceeded the page limit')
}
