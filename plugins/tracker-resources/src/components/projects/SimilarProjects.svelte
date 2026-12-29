<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { getName } from '@hcengineering/contact'
  import { employeeByIdStore, employeeRefByAccountUuidStore } from '@hcengineering/contact-resources'
  import { AccountRole, getCurrentAccount, hasAccountRole, notEmpty, type Ref } from '@hcengineering/core'
  import { getClient, MessageBox } from '@hcengineering/presentation'
  import { trackerId, type Project } from '@hcengineering/tracker'
  import { Button, getCurrentLocation, Label, locationToUrl, navigate, showPopup } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import tracker from '../../plugin'

  export let projects: Project[]
  export let disabled = false

  const dispatch = createEventDispatcher<{ open: void }>()
  const client = getClient()
  const hierarchy = client.getHierarchy()
  const account = getCurrentAccount()
  let joining: Ref<Project> | undefined

  function projectLocation(project: Project): ReturnType<typeof getCurrentLocation> {
    const location = getCurrentLocation()
    return { path: [...location.path.slice(0, 2), trackerId, project._id, 'issues'] }
  }

  function open(event: MouseEvent, project: Project): void {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (disabled) return
    navigate(projectLocation(project))
    dispatch('open')
  }

  async function join(project: Project): Promise<void> {
    if (disabled || joining !== undefined) return
    joining = project._id
    try {
      const ops = client
        .apply(`join-similar-project:${project._id}`)
        .match(tracker.class.Project, { _id: project._id, private: false, archived: { $ne: true } })
        .notMatch(tracker.class.Project, { _id: project._id, members: account.uuid })
      await ops.update(project, { $push: { members: account.uuid } })
      if (!(await ops.commit()).result) {
        const joined = await client.findOne(tracker.class.Project, { _id: project._id, members: account.uuid })
        if (joined === undefined) throw new Error('Project membership did not change')
      }
    } catch {
      showPopup(MessageBox, {
        label: tracker.string.JoinSimilarProject,
        message: tracker.string.SimilarProjectActionFailed
      })
    } finally {
      joining = undefined
    }
  }
</script>

{#if projects.length > 0}
  <section class="similar-projects" aria-labelledby="similar-projects-title" data-testid="similar-projects">
    <strong id="similar-projects-title" aria-live="polite">
      <Label label={tracker.string.SimilarProjects} />
    </strong>
    <ul>
      {#each projects as project (project._id)}
        {@const member = project.members?.includes(account.uuid) === true}
        {@const ownerNames = (project.owners ?? [])
          .map((owner) => $employeeRefByAccountUuidStore.get(owner))
          .filter(notEmpty)
          .map((ref) => $employeeByIdStore.get(ref))
          .filter(notEmpty)
          .map((employee) => getName(hierarchy, employee))}
        <li data-project-id={project._id}>
          <div class="summary">
            <div class="title">{project.name} <span>({project.identifier})</span></div>
            <div class="details">
              {#if ownerNames.length > 0}
                <Label label={tracker.string.SimilarProjectOwners} params={{ owners: ownerNames.join(', ') }} />
              {:else}
                <Label label={tracker.string.SimilarProjectOwnersUnavailable} />
              {/if}
              <span aria-hidden="true">·</span>
              <Label label={member ? tracker.string.SimilarProjectMember : tracker.string.SimilarProjectNotMember} />
            </div>
          </div>
          {#if member && !disabled}
            <a href={locationToUrl(projectLocation(project))} on:click={(event) => open(event, project)}>
              <Label label={tracker.string.Open} />
            </a>
          {:else if !project.private && !project.archived && hasAccountRole(account, AccountRole.User) && !member}
            <Button
              label={tracker.string.JoinSimilarProject}
              kind="secondary"
              size="small"
              disabled={disabled || joining !== undefined}
              loading={joining === project._id}
              on:click={() => void join(project)}
            />
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style lang="scss">
  .similar-projects {
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.5rem;
    padding: 0.75rem;
    min-width: 0;
  }

  ul {
    list-style: none;
    margin: 0.375rem 0 0;
    padding: 0;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
    padding: 0.375rem 0;
  }

  li + li {
    border-top: 1px solid var(--theme-divider-color);
  }

  .summary {
    min-width: 0;
    flex: 1 1 12rem;
    overflow-wrap: anywhere;
  }

  .title {
    font-weight: 500;
  }

  .title span,
  .details {
    color: var(--theme-caption-color);
  }
</style>
