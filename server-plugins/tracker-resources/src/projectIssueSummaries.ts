// SPDX-License-Identifier: EPL-2.0

import {
  AccountRole,
  type DomainParams,
  type DomainResult,
  type MeasureContext,
  type OperationDomain,
  type Ref,
  type SessionData
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import {
  BaseMiddleware,
  type Middleware,
  type PipelineContext,
  type ServerFindOptions,
  type SpaceSummary
} from '@hcengineering/server-core'
import tracker, {
  maxProjectIssueSummaries,
  projectIssueSummariesOperation,
  trackerOperationDomain,
  type Issue,
  type Project,
  type ProjectIssueTotals
} from '@hcengineering/tracker'

function record (value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseProjectIds (request: DomainParams): Array<Ref<Project>> {
  const command = request[projectIssueSummariesOperation]
  const params = record(command) ? command.params : undefined
  const ids = record(params) ? params.projects : undefined
  if (
    Object.keys(request).length !== 1 ||
    !record(command) ||
    Object.keys(command).length !== 1 ||
    !record(params) ||
    Object.keys(params).length !== 1 ||
    !Array.isArray(ids) ||
    ids.length > maxProjectIssueSummaries ||
    !ids.every((id) => typeof id === 'string' && id.length > 0)
  ) {
    throw new PlatformError(new Status(Severity.ERROR, platform.status.BadRequest, {}))
  }
  return [...new Set(ids as Array<Ref<Project>>)]
}

/** Return summaries through the ordinary issue read pipeline so document permissions still apply. */
export class ProjectIssueSummariesMiddleware extends BaseMiddleware implements Middleware {
  static async create (
    _ctx: MeasureContext,
    context: PipelineContext,
    next: Middleware | undefined
  ): Promise<ProjectIssueSummariesMiddleware> {
    return new ProjectIssueSummariesMiddleware(context, next)
  }

  override async domainRequest (
    ctx: MeasureContext<SessionData>,
    domain: OperationDomain,
    params: DomainParams
  ): Promise<DomainResult> {
    if (domain !== trackerOperationDomain || !record(params) || !(projectIssueSummariesOperation in params)) {
      return await this.provideDomainRequest(ctx, domain, params)
    }
    const projects = parseProjectIds(params)
    if (ctx.contextData.account.role === AccountRole.DocGuest || ctx.contextData.isTriggerCtx === true) {
      return { domain, value: undefined }
    }
    if (projects.length === 0) return { domain, value: [] }

    const options: ServerFindOptions<Issue> = {
      showArchived: true,
      summarizeSpaces: { spaceClass: tracker.class.Project, account: ctx.contextData.account.uuid }
    }
    const rows = (await this.provideFindAll<Issue>(
      ctx,
      tracker.class.Issue,
      { space: { $in: projects } },
      options
    )) as unknown as SpaceSummary[]
    const value: ProjectIssueTotals[] = rows.map(({ space, count, modifiedOn }) => ({
      project: space as Ref<Project>,
      count,
      modifiedOn
    }))
    return { domain, value }
  }
}
