// SPDX-License-Identifier: EPL-2.0

import type { Class, Doc, Ref } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import notification from '@hcengineering/notification'

import * as notificationModel from '..'

describe('join request notification models', () => {
  it('includes ProjectJoinRequestInboxNotification in common inbox notification queries', () => {
    const builder = new Builder()
    builder.createModel(notificationModel.TProjectJoinRequestInboxNotification)

    expect(
      builder.hierarchy.isDerived(
        notification.class.ProjectJoinRequestInboxNotification,
        notification.class.CommonInboxNotification
      )
    ).toBe(true)
  })

  it('includes supplied SpaceJoinNotification in common inbox notification queries', () => {
    const spaceJoinModel = (
      notificationModel as typeof notificationModel & {
        TSpaceJoinNotification?: typeof notificationModel.TProjectJoinRequestInboxNotification
      }
    ).TSpaceJoinNotification
    const spaceJoinClass = (
      notification.class as typeof notification.class & { SpaceJoinNotification?: Ref<Class<Doc>> }
    ).SpaceJoinNotification

    expect(spaceJoinModel).toBeDefined()
    expect(spaceJoinClass).toBeDefined()
    if (spaceJoinModel === undefined || spaceJoinClass === undefined) {
      return
    }

    const builder = new Builder()
    builder.createModel(spaceJoinModel)

    expect(builder.hierarchy.isDerived(spaceJoinClass, notification.class.CommonInboxNotification)).toBe(true)
  })
})
