// SPDX-License-Identifier: EPL-2.0
import core, { type Doc, type TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import { createModel as createTaskModel } from '@hcengineering/model-task'
import { type ProjectTypeDescriptor } from '@hcengineering/task'
import view from '@hcengineering/view'
import { type Application } from '@hcengineering/workbench'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { createModel } from '../index'
import tracker from '../plugin'

const langDirectory = join(__dirname, '../../../../plugins/tracker-assets/lang')

function readStrings (file: string): Record<string, string> {
  const { string }: { string: Record<string, string> } = JSON.parse(readFileSync(join(langDirectory, file), 'utf8'))
  return string
}

const applicationLabels = [
  ['cs.json', 'Projekty', 'Přejít na projekty', 'Přehled'],
  ['de.json', 'Projekte', 'Zu Projekten wechseln', 'Tracker'],
  ['en.json', 'Projects', 'Switch to Projects', 'Tracker'],
  ['es.json', 'Proyectos', 'Cambiar a Proyectos', 'Seguimiento'],
  ['fr.json', 'Projets', 'Passer aux projets', 'Suivi'],
  ['it.json', 'Progetti', 'Passa a Progetti', 'Tracker'],
  ['ja.json', 'プロジェクト', 'プロジェクトに切り替え', 'トラッカー'],
  ['ko.json', '프로젝트', '프로젝트로 전환', '트래커'],
  ['pl.json', 'Projekty', 'Przełącz na projekty', 'Zarządzanie zadaniami'],
  ['pt-br.json', 'Projetos', 'Alternar para Projetos', 'Seguimento'],
  ['pt.json', 'Projetos', 'Mudar para Projetos', 'Seguimento'],
  ['ru.json', 'Проекты', 'Перейти к проектам', 'Трекер'],
  ['tr.json', 'Projeler', 'Projelere geç', 'Tracker'],
  ['zh.json', '项目', '切换到项目', '追踪器']
]

it.each(applicationLabels)(
  'uses the localized Projects name across the app entry points (%s)',
  (file, label, command, projectType) => {
    expect(readStrings(file)).toMatchObject({
      TrackerApplication: label,
      GotoTrackerApplication: command,
      ConfigLabel: label,
      TrackerProjectType: projectType
    })
  }
)

it('covers every Tracker locale', () => {
  const locales = readdirSync(langDirectory).filter((file) => file.endsWith('.json'))
  expect(locales.sort()).toEqual(applicationLabels.map(([file]) => file).sort())
})

it('uses a separate translated label for the project type under the same Tracker route', () => {
  const builder = new Builder()
  createCoreModel(builder)
  createTaskModel(builder)
  createModel(builder)
  const docs = builder.getTxes().filter((tx): tx is TxCreateDoc<Doc> => tx._class === core.class.TxCreateDoc)
  const application = docs.find((tx): tx is TxCreateDoc<Application> => tx.objectId === tracker.app.Tracker)
  const descriptor = docs.find(
    (tx): tx is TxCreateDoc<ProjectTypeDescriptor> => tx.objectId === tracker.descriptors.ProjectType
  )

  const actionCategory = docs.find((tx) => tx.objectId === tracker.category.Tracker)

  expect(actionCategory?.attributes).toMatchObject({ label: tracker.string.TrackerApplication, visible: true })
  expect(docs.filter((tx) => tx.objectClass === view.class.Action).map((tx) => tx.attributes)).toContainEqual(
    expect.objectContaining({ label: tracker.string.GotoTrackerApplication })
  )
  expect(application?.attributes).toMatchObject({ alias: 'tracker', label: tracker.string.TrackerApplication })
  expect(descriptor?.attributes.name).toBe('tracker:string:TrackerProjectType')
  expect(descriptor?.attributes.name).not.toBe(application?.attributes.label)
})
