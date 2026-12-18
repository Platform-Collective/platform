# Compact workbench and panels

## Compact shell transitions

The shell has one committed presentation state: layout (compact or desktop),
main overlay (none, navigation, More, widget, properties or create), its ordered
child dialogs, and the sidebar's active widget and retained contexts. Overlay
transitions are serialized through the overlay controller. Requests may wait,
succeed or be refused; a refusal preserves a visible, operable source state.

| Event | Transition and commit |
| --- | --- |
| Open widget | Retain its context and request the widget overlay. Expansion is provisional until acceptance; refusal restores the minimized sidebar and remains retryable. |
| Close or replace overlay | Check the main guard and every child guard, then retire the entire branch and its history entries. |
| Leave compact layout | Close the owned More/widget branch. Keep its presentation mounted while pending or refused. Preserve panel and widget contexts. |
| Enter compact layout | Minimize the desktop sidebar without deleting its contexts. |
| Select application | Close guarded overlays, then commit the route. Reset filters only when the application context changes; the destination loads its own preference. |
| Change identity | Detach old extensions and their cleanup from the old sidebar owner. Park registrations until a client confirms the account and workspace. Mount each extension once for that client. |
| Move extension target | Move existing DOM between target and parking; preserve the component instance. |
| Select tab | Use a focusable selection button; expose active state and separate menu/close actions. All compact targets measure at least 44 by 44 CSS pixels. |
| Update widget preference | Apply the same role and preference rules to configuration and widget access. |
| Receive notification event | Update the authoritative unread total independently of the loaded display window. |

Sidebar persistence belongs to a captured account/workspace/client owner,
never to whichever URL happens to be current during cleanup. A new owner loads
its own durable state before accepting writes. Old cleanup cannot write to it.

Platform errors, maintenance and account restrictions remain visible in compact
layout independently of whether More is open. Legacy and communication counts
use independent live queries; display pagination cannot change either count.

## Panel layout and widget availability

### Panel lifecycle

An open panel has a content identity, editor state and a layout mode. The layout
is compact when the viewport is compact or the device uses the mobile layout;
otherwise it is desktop. Layout is independent of content lifetime.

| Event | Transition |
| --- | --- |
| Open content | Mount its header and body once in the current layout |
| Desktop to compact | Change geometry and scrolling; retain mounted header and body |
| Compact to desktop | Restore desktop geometry; retain mounted header and body |
| Resize within either mode | Recalculate bounds without changing content identity |
| Focus or edit | Retain draft, selection and component-local state |
| Close content | Destroy that content; a later open starts a new lifetime |

While the same content is open, each header/body slot has one stable subtree.
Changing layout preserves DOM identity, focus, selection and local editor state.
Compact content can scroll to its last element without overflowing the panel.

### Widget availability

Widget state is absent, retained while minimized, or active. Model type, role and
preferences determine which retained states can be selected from the shell.

| Event | Transition |
| --- | --- |
| Open More in a fresh workspace | Offer allowed fixed widgets and enabled configurable widgets; omit flexible widgets without state |
| A consumer supplies tabs or component data | Flexible widget becomes available |
| Minimize widget | Retain data, tabs and selected tab; keep the widget available |
| Reopen from More | Activate the retained state without replacing its context |
| Update retained context while More is open | Reflect current availability and reopen the current data |
| Close widget or remove its last required tab | Remove its state; omit flexible widget from More |
| Enable or disable a configurable preference | Add or remove its entry in More |

Every offered widget is allowed for the account and satisfies the same selection
rules as the desktop widget bar. Opening a flexible widget from More never creates
an empty state in place of the consumer's context. Closing the More overlay does
not discard widget context.
