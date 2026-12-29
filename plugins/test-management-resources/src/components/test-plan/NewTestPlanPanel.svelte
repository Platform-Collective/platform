<!--
// Copyright © 2024 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->
<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte'

  import { Analytics } from '@hcengineering/analytics'
  import { AttachmentStyledBox } from '@hcengineering/attachment-resources'
  import {
    ActionContext,
    createMarkup,
    createMarkupPersistence,
    createTransactionState,
    getClientWithTxErrors,
    runCreateTransaction,
    updateMarkup
  } from '@hcengineering/presentation'
  import core, { Data, Ref, generateId, getCurrentAccount, makeCollabId } from '@hcengineering/core'
  import testManagement, {
    TestProject,
    TestPlan,
    TestCase,
    TestPlanItem,
    TestManagementEvents
  } from '@hcengineering/test-management'
  import { Panel } from '@hcengineering/panel'
  import { ModernButton, EditBox, Label } from '@hcengineering/ui'
  import { EmptyMarkup, isEmptyMarkup } from '@hcengineering/text'
  import { IntlString, setPlatformStatus, unknownError } from '@hcengineering/platform'
  import { Attachment } from '@hcengineering/attachment'
  import { Employee } from '@hcengineering/contact'

  import NewTestPlanAside from './NewTestPlanAside.svelte'
  import TestCaseSelector from '../test-case/TestCaseSelector.svelte'
  import { getProjectFromLocation } from '../../navigation'

  export let space: Ref<TestProject> = getProjectFromLocation()
  export let testCases: TestCase[] = []

  const id: Ref<TestPlan> = generateId()
  const me = getCurrentAccount()
  const descriptionTarget = makeCollabId(testManagement.class.TestPlan, id, 'description')
  const descriptionMarkup = createMarkupPersistence(
    async (markup) => await createMarkup(descriptionTarget, markup),
    async (markup) => await updateMarkup(descriptionTarget, markup)
  )

  const object: Data<TestPlan> = {
    name: '' as IntlString,
    description: null
  }
  const newDoc: TestPlan = {
    ...object,
    _id: id,
    space,
    modifiedOn: 0,
    modifiedBy: me.primarySocialId,
    _class: testManagement.class.TestPlan
  }
  let defaultAssignee: Ref<Employee> | undefined = undefined

  const dispatch = createEventDispatcher()
  const client = getClientWithTxErrors()

  let description = EmptyMarkup
  let descriptionBox: AttachmentStyledBox
  let creation = createTransactionState()
  let attachments: Map<Ref<Attachment>, Attachment> = new Map<Ref<Attachment>, Attachment>()

  async function onSave(): Promise<void> {
    try {
      const transaction = runCreateTransaction({
        state: creation,
        prepare: async () => {
          const applyOp = client.apply()
          const descriptionRef =
            descriptionMarkup.reference !== null || !isEmptyMarkup(description)
              ? await descriptionMarkup.save(description)
              : null
          await applyOp.createDoc(testManagement.class.TestPlan, space, { ...object, description: descriptionRef }, id)
          const finalize = await descriptionBox.prepareAttachments(applyOp, id)
          return { context: applyOp, finalize, commit: async () => await applyOp.commit() }
        },
        extend: async (applyOp) => {
          const testCasesArray = testCases instanceof Array ? testCases : [testCases]
          const createPromises = testCasesArray.map(async (testCase) => {
            const testPlanItemId: Ref<TestPlanItem> = generateId()
            const testPlanItemData: Data<TestPlanItem> = {
              attachedTo: id,
              attachedToClass: testManagement.class.TestPlan,
              testCase: testCase._id,
              testSuite: testCase.attachedTo,
              assignee: defaultAssignee,
              collection: 'items'
            }

            return await applyOp.addCollection(
              testManagement.class.TestPlanItem,
              space,
              id,
              testManagement.class.TestPlan,
              'items',
              testPlanItemData,
              testPlanItemId
            )
          })
          await Promise.all(createPromises)
        },
        committed: () => {
          Analytics.handleEvent(TestManagementEvents.TestPlanCreated, { id })
          dispatch('close')
        }
      })
      creation = creation
      await transaction
    } catch (err) {
      Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      await setPlatformStatus(unknownError(err))
    } finally {
      creation = creation
    }
  }

  onMount(() => dispatch('open', { ignoreKeys: [] }))
</script>

{#if object}
  <ActionContext context={{ mode: 'editor' }} />
  <Panel
    object={newDoc}
    isHeader={false}
    isAside={true}
    isSub={false}
    adaptive={'disabled'}
    withoutActivity={true}
    on:open
    on:close={() => dispatch('close')}
  >
    <svelte:fragment slot="title">
      <Label label={testManagement.string.CreateTestPlan} />
    </svelte:fragment>
    <EditBox
      bind:value={object.name}
      placeholder={testManagement.string.TestPlanTitle}
      kind={'large-style'}
      autoFocus
    />

    <AttachmentStyledBox
      bind:this={descriptionBox}
      objectId={id}
      _class={testManagement.class.TestPlan}
      {space}
      alwaysEdit
      showButtons={false}
      bind:content={description}
      placeholder={core.string.Description}
      kind="indented"
      isScrollable={false}
      kitOptions={{ reference: true }}
      enableAttachments={false}
      on:attachments={(ev) => {
        if (ev.detail.size > 0) attachments = ev.detail.values
        else if (ev.detail.size === 0 && ev.detail.values != null) {
          attachments.clear()
          attachments = attachments
        }
      }}
    />

    <div class="space-divider" />
    <div class="flex flex-between">
      <div id="test-cases-selector">
        <TestCaseSelector bind:objects={testCases} />
      </div>
      <ModernButton
        label={testManagement.string.Save}
        size="medium"
        kind={'primary'}
        disabled={object?.name.trim().length === 0 ||
          testCases?.length === 0 ||
          creation.creating ||
          creation.commitUncertain ||
          creation.creationCommitted}
        on:click={onSave}
      />
    </div>
    <svelte:fragment slot="aside">
      <NewTestPlanAside bind:defaultAssignee />
    </svelte:fragment>
  </Panel>
{/if}
