# Adaptive viewport, forms and overlays

## Viewport height stabilization

The keyboard-height latch has two states:
`tracking` (accept layout measurements) and `keyboard` (retain the pre-keyboard
height). Text focus alone is insufficient evidence of an on-screen keyboard.
Keyboard entry requires touch capability (`maxTouchPoints > 0` or a coarse
pointer), an editable text target, unchanged width, and a height decrease.

Invariant: on a device without touch capability, `layoutHeight` always equals
the measured document client height (falling back to `innerHeight`), even while
text is focused. Only the keyboard state may retain an older height. Visual
geometry always follows VisualViewport, or `innerHeight` without that API.

| Current state | Event / condition | Next state and action |
| --- | --- | --- |
| Either | Initial measurement, width change, orientation change, or height reaches/exceeds baseline | Tracking; accept measured height |
| Either | No touch capability, including a pointer-capability change | Tracking; accept measured height immediately |
| Tracking | Touch + editable text + same-width height decrease | Keyboard; retain baseline |
| Tracking | Other layout measurement (including non-text/read-only focus) | Tracking; accept measured height |
| Keyboard | Same-width measurement below baseline, including blur and intermediate keyboard-closing frames | Keyboard; retain baseline |
| Either | VisualViewport resize/scroll or text focus/blur alone | Keep state; publish visible geometry on VisualViewport events |
| Either | Last consumer disposes | Remove all listeners; a new observer starts in tracking |

Regression tests cover entry, retention through blur, baseline recovery followed
by ordinary resizing, width/orientation reset, capability loss and re-entry,
desktop text focus with and without VisualViewport, and disposal. Touch-capable
hardware remains a heuristic: the web APIs used here cannot distinguish its
software keyboard from every possible same-width window resize.

## Safe-area ownership

`viewport-fit=cover` exposes all four unsafe edges to every application route.
The shell must therefore protect existing views, including the Workbench's
fixed mini controls, before any route adopts `AdaptiveForm`.

Invariant: shell content and fixed controls remain inside the current safe
rectangle. Each outer edge receives its inset exactly once. A compact form is
fixed to the visual viewport and owns its own insets; it does not inherit the
shell's padding. An embedded desktop form stays within the padded shell and
adds no insets. Insets are CSS measurements, independent of keyboard-height
stabilization and without cached orientation or compact-mode values.

| State / event | Owner and transition |
| --- | --- |
| Initial route, including login and Workbench | Root pads all four edges within its border box; fixed Workbench mini controls offset their viewport coordinates by the top/left insets |
| Portrait ↔ landscape, inset change, or standalone/browser change | CSS recomputes every edge for Root, fixed controls, and any compact form |
| Open compact form | Root continues protecting the underlying view; the fixed form measures from the viewport and pads its own four edges once |
| Compact ↔ embedded form, including width/capability changes | The same form/input nodes stay mounted; compact owns insets, embedded relies on Root |
| Keyboard opens/closes, visible viewport moves, or pinch geometry changes | Root retains its safe padding within its visible-height box; compact form follows visual viewport geometry and retains its own padding |
| Close form / navigate to an existing view | Root still protects the route; no form-specific state or inset cleanup is needed |
| Insets become zero | Root, mini controls and compact form return to their original spacing |

Regression coverage must use the repository Playwright configuration's
`data-id` convention.
Simulated geometry does not establish physical iOS/Android keyboard acceptance.

## Overlay and history contract

The same transitions apply to URL routing and state routing. A route is the URL
in a browser and `history.state.location` in a desktop shell. Entry identity and
position are independent of route equality. Application state survives overlay
pushes and replacements.

### States

- **Closed**: no main overlay or owned children.
- **Open(owner, children)**: one main overlay and the displayed, undocked popup
  stack, in display order. Each visible level owns a unique history entry.
- **Checking(owner, intent)**: a main guard is pending. Content and its original
  entry remain active. Confirmation children can open and close; other main
  intents wait in submission order.
- **Closing(owner, intent)**: the guard accepted. Child admission is sealed until
  all required children accept closure and history reaches the intended entry.
- **Traversing(entry)**: one internal traversal awaits its exact destination.
  An unrelated popstate remains a separate user intent, never an acknowledgement.

One transition queue orders main lifecycle, child membership, navigation and
history changes. A pending main guard releases the queue for confirmation-child
transitions; its continuation re-enters that queue. Repeated main close requests
share the same decision. An already closed overlay permits queued navigation.

### Transitions

| Event | Transition |
| --- | --- |
| Startup on application entry | Closed; use the entry's state route before URL or saved-route fallbacks |
| Startup on orphan marker | Closed; traverse to its application base before accepting new work |
| Open main | Capture popup ancestors from the trigger; push a session-unique owner entry; adopt only unrelated undocked popups in display order |
| Replace main | Checking, then Closing; close children and replace the main entry, retaining trigger ancestry |
| Open child | Validate request generation, category, owner and parent lifetime; append one visible level |
| Pin / unpin | Reconcile displayed undocked children and owned entries together |
| Close child or lower level | Check descendants before mutation; veto/error/fixed or category boundary retains the lower level |
| Close main | Checking, then Closing, then traverse to the application base and enter Closed |
| Back / multi-entry traversal | Capture the exact destination, restore the live entry before guards, then accept that destination or retain the live stack |
| Native hash push | Record its forward direction; restore backward before asking the guard |
| Navigate | Wait for earlier opens/closes; close through guards, then execute the destination in submission order |
| Navigate to current route | Close a navigator through its guards; leave other overlay kinds and ordinary popups intact |
| Visit a retired marker | Skip to a live entry or its application base; never publish the retired route |
| Guard rejects or throws | Retain content and restore its live entry; report errors |
| Child replacement closes | Focus the first connected, focusable trigger in its ancestry |

### Invariants

At rest, the current marker belongs to the live session and owner and its depth
is `1 + undockedChildren.length`. The focus frame and close controller use the
same displayed stack. A closed marker never counts as a visible level; visiting
it cannot add an extra Back action or resurrect a route replaced at its base.
Reload never reuses an owner identity. An asynchronous popup cannot outlive its
request instance, category cancellation or parent. A refused descendant prevents
destructive removal below it. Every accepted application destination is published
once, including a desktop destination whose URL is unchanged. Focus returns only
after rendering and never overrides a more recently opened child.

Browser and assistive-technology acceptance should exercise Back/Forward, reload,
keyboard dismissal, focus containment and focus return through nested dialogs.

### Popup ancestry and navigator availability

A main overlay opened from a popup suspends that popup and the popup stack below
it. These ancestors are outside the overlay's child stack. The active focus region
is the top owned undocked child, or the main dialog when there are no children.
Only that region and its backdrop accept input. Ancestors retain their original
inert state when the overlay closes and receive the original trigger focus.

| Event | Transition |
| --- | --- |
| Open from a popup | Capture its stack prefix as ancestors; main owns one history level |
| Open / replace / pin / unpin child | Reconcile only non-ancestor undocked popups; focus follows the top child or main |
| Close child / Back | Remove one child level, return focus to its trigger; ancestors remain suspended |
| Back to the main overlay's base | Consume only the overlay entry; do not publish an unchanged application route or dismiss its popups |
| Close main / Back / select without routing | Close owned children first, consume main level, retain ancestors |
| Select a different route | Close owned children and main; apply the router's ordinary popup dismissal |
| Select the current route | Close either navigator through its main and child guards; retain popup ancestors and the application entry |
| Expand / collapse a tree branch | Keep the navigator and its history level; no destination intent |
| Select while opening / replacing | Queue behind preceding intents; apply current-route dismissal only if the resulting owner is a navigator |
| Replace main from within main | Preserve ancestry; replace the main level without adopting ancestors |
| Open another navigator of the same kind | Transfer instance ownership; only the requested instance renders or closes the overlay |
| Ancestor removed | Keep that popup lifetime excluded; a new popup reusing its ID is a child |
| Model unavailable | Navigator is hidden; toggle does nothing and creates no history entry |
| Model becomes available | Restore desktop preference; compact and floating modes start closed |
| Model removed while open | Close this navigator's overlay and children; leave other overlay kinds alone |
| Layout changes | Close compact overlay when leaving compact mode; preserve desktop preference |
| Child vetoes leaving compact mode | Keep only its owner's overlay; other desktop navigators remain inline |

At rest, navigator visibility implies an available model. Its toggle and rendering
use the same availability condition. Losing availability cannot persist a hidden
desktop preference or leave an invisible overlay entry. Popup ancestry, child
history membership and focus containment always agree; closing a navigator never
consumes its parent popup as a child level.
The overlay kind identifies its purpose; a separate source identity identifies
the mounted owner. Unmounting an inactive instance cannot close the active one.

Destination selection is a routing intent, independent of whether a tree uses a
button or a link. Both changed-route and current-route selections enter the same
guarded transition queue. A current-route selection consumes the navigator's
temporary history levels without adding or publishing an application route,
changing the desktop preference, or dismissing its popup ancestors. Main or child
vetoes retain the live navigator. Branch expansion and unrelated actions do not
submit a routing intent and therefore keep it open.
Route equality is evaluated when an intent reaches the queue front, so an earlier
destination cannot cause a later selection of the original route to be discarded.
