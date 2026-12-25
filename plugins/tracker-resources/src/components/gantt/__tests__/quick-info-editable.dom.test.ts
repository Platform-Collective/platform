/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileFunction } from 'node:vm'
import { createSourceFile, isFunctionDeclaration, ModuleKind, ScriptTarget, transpileModule } from 'typescript'

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: {
  target: HTMLElement
  props?: Record<string, unknown>
}) => MountedComponent

const { componentRuntime } = require('../../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    modules: Map<string, unknown>
    load: (filename: string) => Record<string, unknown>
    evaluate: (source: string, filename: string) => Record<string, unknown>
  }
}

interface QuickInfoProps {
  editable?: boolean
}

function openQuickInfo (canEdit: boolean): QuickInfoProps | undefined {
  const component = readFileSync(resolve(__dirname, '../GanttView.svelte'), 'utf8')
  const script = component.match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1]
  if (script === undefined) throw new Error('Missing component script')
  const source = createSourceFile('GanttView.ts', script, ScriptTarget.ES2022)
  const handler = source.statements.find(
    (statement) => isFunctionDeclaration(statement) && statement.name?.text === 'handleBarClick'
  )
  if (handler === undefined) throw new Error('Missing bar click handler')
  const compiled = transpileModule(handler.getText(source), {
    compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.None }
  }).outputText
  const run = compileFunction(
    `const lastCanvasPanEndedAt = 0;
     const quickInfoOnClick = true;
     const editableIssueIds = new Set(${canEdit ? "['issue-1']" : '[]'});
     let multiSelectedIssueIds = [];
     let lastClickedIssueId;
     let selectedIssueId;
     let focusedIssueId;
     const orderedSelectableIds = [];
     const toggleSelection = () => [];
     const selectRange = () => [];
     const clearSelection = () => [];
     const GanttQuickInfoPopup = {};
     let popupProps;
     const showPopup = (_component, props) => { popupProps = props; };
     const showPanel = () => {};
     ${compiled}
     handleBarClick({ detail: { target: { kind: 'issue', doc: { _id: 'issue-1' } }, metaKey: false, ctrlKey: false, shiftKey: false } });
     return popupProps;`
  ) as unknown as () => QuickInfoProps | undefined
  return run()
}

describe('Gantt quick-info permissions', () => {
  let component: MountedComponent | undefined
  let target: HTMLElement | undefined

  afterEach(() => {
    component?.$destroy()
    target?.remove()
  })

  it.each([false, true])('passes editable=%s to the popup', (editable) => {
    expect(openQuickInfo(editable)?.editable).toBe(editable)
  })

  it.each([false, true])('sets every editor disabled state for editable=%s', (editable) => {
    const { modules, load, evaluate } = componentRuntime()
    const editor = load(resolve(__dirname, 'QuickInfoEditorStub.svelte')).default
    const label = evaluate('<span />', resolve(__dirname, 'QuickInfoLabelStub.svelte')).default
    modules.set('@hcengineering/core', {})
    modules.set('@hcengineering/tracker', {})
    modules.set('@hcengineering/ui', { Button: editor, Label: label })
    modules.set('../../plugin', { default: { string: {} } })
    for (const path of [
      '../../issues/StatusEditor.svelte',
      '../../issues/PriorityEditor.svelte',
      '../../issues/AssigneeEditor.svelte',
      '../../issues/StartDateEditor.svelte',
      '../../issues/DueDateEditor.svelte',
      '../../issues/timereport/EstimationEditor.svelte'
    ]) {
      modules.set(resolve(__dirname, path), { default: editor })
    }
    const Popup = load(resolve(__dirname, '../GanttQuickInfoPopup.svelte')).default as ComponentConstructor
    target = document.body.appendChild(document.createElement('div'))
    component = new Popup({
      target,
      props: { issue: { _id: 'issue-1', identifier: 'PROJ-1', title: 'Issue' }, editable }
    })

    const disabled = Array.from(target.querySelectorAll('.quick-info__row')).map(
      (row) => row.querySelector<HTMLButtonElement>(':scope > button')?.disabled
    )
    expect(disabled).toEqual([!editable, !editable, !editable, !editable, !editable, !editable])
  })
})
