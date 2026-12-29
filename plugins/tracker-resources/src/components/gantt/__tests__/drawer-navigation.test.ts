// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileFunction } from 'node:vm'
import { createSourceFile, isFunctionDeclaration, ModuleKind, ScriptTarget, transpileModule } from 'typescript'

interface OpenIssueResult {
  mobileDrawerOpen: boolean
  panel: unknown[] | undefined
}

function openIssue (layoutMode: 'phone' | 'desktop'): OpenIssueResult {
  const component = readFileSync(resolve(__dirname, '../GanttView.svelte'), 'utf8')
  const script = component.match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1]
  if (script === undefined) throw new Error('Missing component script')
  const source = createSourceFile('GanttView.ts', script, ScriptTarget.ES2022)
  const handler = source.statements.find(
    (statement) => isFunctionDeclaration(statement) && statement.name?.text === 'onIssueOpen'
  )
  if (handler === undefined) throw new Error('Missing issue open handler')
  const compiled = transpileModule(handler.getText(source), {
    compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.None }
  }).outputText
  const run = compileFunction(
    `const layoutMode = ${JSON.stringify(layoutMode)};
     let mobileDrawerOpen = true;
     let panel;
     const tracker = { component: { EditIssue: 'edit-issue' } };
     const showPanel = (...args) => { panel = args; };
     ${compiled}
     onIssueOpen({ detail: { issue: { _id: 'issue-1', _class: 'issue-class' } } });
     return { mobileDrawerOpen, panel };`
  ) as () => OpenIssueResult
  return run()
}

it.each([
  { layoutMode: 'phone' as const, expectedDrawerOpen: false },
  { layoutMode: 'desktop' as const, expectedDrawerOpen: true }
])(
  'opens the issue panel in $layoutMode layout with the correct drawer state',
  ({ layoutMode, expectedDrawerOpen }) => {
    const result = openIssue(layoutMode)

    expect(result.panel).toEqual(['edit-issue', 'issue-1', 'issue-class', 'content'])
    expect(result.mobileDrawerOpen).toBe(expectedDrawerOpen)
  }
)
