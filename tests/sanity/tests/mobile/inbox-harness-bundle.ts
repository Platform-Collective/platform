// SPDX-License-Identifier: EPL-2.0
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

/** Exercise the actual Inbox containers with controlled services and child views. */
export async function buildInboxHarnessBundle (): Promise<string> {
  const root = path.resolve(__dirname, '../../../..')
  const modules: Record<string, string> = {
    state: `import {writable,get} from 'svelte/store';
      export const context={_id:'context',objectId:'issue',objectClass:'Issue'};
      export const doc={_id:'issue',_class:'Issue'};
      export const entries=writable(true);
      export const contexts=writable([context]);
      export const byId=writable(new Map([['context',context]]));
      export const byDoc=writable(new Map([['issue',context]]));
      export const notifications=writable(new Map([['context',[{_id:'notice',isViewed:false}]]]));
      export const deviceOptionsStore=writable({navigator:{visible:false,float:true,direction:'horizontal'}});
      export const location=writable({path:['workbench','workspace','notifications']});
      export const resolvedLocationStore=location;
      export const getCurrentLocation=()=>structuredClone(get(location));
      export function route(detail){
        const loc=getCurrentLocation(); loc.path.length=3;
        if(detail) loc.path.push('issue');
        history.pushState({},'',detail?'?detail':'?list'); location.set(loc);
      }
      window.addEventListener('popstate',()=>{
        const loc=getCurrentLocation(); loc.path.length=3;
        if(window.location.search.includes('detail')) loc.path.push('issue');
        location.set(loc);
      });
      window.inboxHarness={navigator:visible=>deviceOptionsStore.update(d=>({...d,navigator:{...d.navigator,visible}})),
        entries:value=>{entries.set(value);notifications.set(value?new Map([['context',[{_id:'notice',isViewed:false}]]]):new Map())},route,
        readCount:0,restores:0};
      export const hierarchy={isDerived:()=>false,getClass:()=>({label:'Issues'}),classHierarchyMixin:()=>({component:'panel'})};
      export const client={getHierarchy:()=>hierarchy,getModel:()=>({findAllSync:()=>[]}),
        findOne:async()=>doc,apply:()=>({commit:async()=>{}})};
      export const inboxClient={inboxNotificationsByContext:notifications,contextById:byId,contextByDoc:byDoc,
        contexts,activityInboxNotifications:writable([]),readNotifications:async()=>{window.inboxHarness.readCount++},
        loadMoreInboxNotifications:()=>{}};`,
    ui: `export {deviceOptionsStore,location,resolvedLocationStore,getCurrentLocation} from 'fixture:state';
      export {viewportStore} from '${path.join(root, 'packages/ui/src/viewport').replace(/\\/g, '/')}';
      export {default as Label} from 'fixture:label'; export {default as Scroller} from 'fixture:scroller';
      export {default as Component} from 'fixture:panel'; export {default as Separator} from 'fixture:separator';
      export {default as TabList} from 'fixture:tabs';
      export const defineSeparators=()=>{}; export const closePanel=()=>{};
      export const restoreLocation=()=>{window.inboxHarness.restores++};`,
    core: `export const getCurrentAccount=()=>({uuid:'account'}); export const SortingOrder={Descending:-1};
      export const groupByArray=values=>new Map(values.map(v=>[v.docNotifyContext,[v]]));`,
    presentation: `import {client} from 'fixture:state'; export const getClient=()=>client;
      export const createQuery=()=>({query:(_class,_query,callback)=>callback([])});
      export {default as ActionContext} from 'fixture:empty';`,
    notification: `export const notificationId='notifications';
      export default {class:{ActivityInboxNotification:'activity',CommonInboxNotification:'common',DocNotifyContext:'context'},
        string:{All:'All',Inbox:'Inbox',Unreads:'Unread',NoNotifications:'No notifications'}};`,
    view: `export const decodeObjectURI=id=>[id,'Issue'];
      export default {mixin:{LinkIdProvider:'links',ObjectPanel:'panel'},component:{EditDoc:'panel'},string:{Archived:'Archived'}};`,
    activity: `export default {class:{ActivityMessage:'message'},string:{Messages:'Messages'}};`,
    chunter: `export default {class:{ChunterSpace:'channel'},function:{OpenThreadInSidebar:'thread'}};`,
    platform: 'export const getResource=async()=>()=>{};',
    'view-resources': 'export const parseLinkId=async(_providers,id)=>id;',
    inbox: "export const inboxId='inbox';",
    'notification-client': `import {inboxClient} from 'fixture:state';
      export const InboxNotificationsClientImpl={getClient:()=>inboxClient};`,
    utils: `import {route} from 'fixture:state';
      export const getDisplayInboxData=data=>data; export const resolveLocation=async loc=>({loc});
      export const resetInboxContext=()=>route(false); export const selectInboxContext=()=>route(true);`,
    limits: `export const getInitialInboxNotificationsLimits=()=>({activity:20,other:20});
      export const getNextInboxNotificationsLimits=value=>value;`,
    location: `import {route} from 'fixture:state';
      export const getDocInfoFromLocation=loc=>loc.path[3]?{_id:'issue',_class:'Issue'}:undefined;
      export const getMessageInfoFromLocation=()=>undefined;
      export const navigateToDoc=()=>route(true); export const closeDoc=()=>route(false);`
  }
  const components: Record<string, string> = {
    empty: '',
    separator: '<div data-id="inbox-separator" />',
    label: '<script>export let label;</script>{label}',
    tabs: '<script>export let items; export let selected;</script><span>All</span>',
    scroller: `<script>export let divScroll; export let onScroll=()=>{};</script>
      <div class="fixture-scroll" bind:this={divScroll} on:scroll={onScroll}><slot /></div>
      <style>.fixture-scroll{overflow:auto;flex:1;min-height:0}</style>`,
    panel: `<script>import {createEventDispatcher} from 'svelte';const dispatch=createEventDispatcher();</script>
      <article aria-label="Issue detail"><h1>Issue detail</h1><button on:click={()=>dispatch('close')}>Close detail</button></article>`,
    settings: `<script>export let items;</script>{#each items as item}<button aria-pressed={item.on} on:click={item.onToggle}>{item.label}</button>{/each}`,
    header: '<h1>Inbox</h1><button>Settings</button><button>Inbox actions</button>',
    menu: '<button>Inbox actions</button>',
    list: `<script>
      import {createEventDispatcher} from 'svelte';import {entries,context,doc} from 'fixture:state';
      export let data;export let selectedContext;export let archived;export let legacyContext;
      const dispatch=createEventDispatcher();let filter='All';
      const select=()=>{dispatch('click',{context});dispatch('select',{navItem:{type:'legacy',_id:'issue',context},doc})};
      </script>
      <div class="fixture-list"><label>List filter<select bind:value={filter}><option>All</option><option>Unread</option></select></label>
      {#if $entries}
        {#each Array(40) as _,i}<div><button on:click={select}>Open issue {i+1}</button><button>Mark unread</button><button>Archive</button></div>{/each}
      {:else}<p>No notifications</p>{/if}</div>
      <style>.fixture-list>div{height:80px}button{min-height:44px;min-width:44px}</style>`,
    app: `<script>
      import Inbox from '${path.join(root, 'plugins/notification-resources/src/components/inbox/Inbox.svelte')}';
      import InboxApplication from '${path.join(root, 'plugins/inbox-resources/src/components/InboxApplication.svelte')}';
      import {observeViewport} from '${path.join(root, 'packages/ui/src/viewport')}';
      import {location} from 'fixture:state';import {onMount} from 'svelte';
      const modern=new URLSearchParams(window.location.search).get('variant')==='inbox';
      location.set({path:['workbench','workspace',modern?'inbox':'notifications',...(window.location.search.includes('detail')?['issue']:[])]});
      onMount(()=>observeViewport(window));
      </script>
      <main>{#if modern}<InboxApplication />{:else}<Inbox />{/if}</main>
      <style>
        :global(body){margin:0;font-family:sans-serif}
        main{height:100dvh}
        :global(.hulyPanels-container){display:flex;height:100%;min-width:0}
        :global(.hulyComponent){display:flex;flex:1;min-width:0;height:100%;flex-direction:column}
        :global(.antiPanel-navigator){display:flex;width:280px;min-width:200px;flex-direction:column}
        :global(.antiPanel-navigator.fly){position:fixed;inset:0 auto 0 0;z-index:450}
        :global(.antiPanel-wrap__content){display:flex;flex:1;min-height:0;flex-direction:column}
      </style>`
  }
  return (
    await build({
      stdin: { contents: "import App from 'fixture:app';new App({target:document.body});", resolveDir: __dirname },
      bundle: true,
      write: false,
      format: 'iife',
      mainFields: ['svelte', 'browser', 'module', 'main'],
      plugins: [
        {
          name: 'inbox-fixture',
          setup (builder) {
            builder.onResolve({ filter: /^fixture:/ }, ({ path }) => ({ path: path.slice(8), namespace: 'fixture' }))
            builder.onResolve({ filter: /.*/ }, (args) => {
              if (!args.importer.endsWith('/Inbox.svelte') && !args.importer.endsWith('/InboxApplication.svelte')) {
                return
              }
              const component = args.path.endsWith('.svelte')
              const name = component
                ? args.path.includes('GroupedList') || args.path.includes('Navigation')
                  ? 'list'
                  : args.path.includes('Header')
                    ? 'header'
                    : args.path.includes('Settings')
                      ? 'settings'
                      : 'menu'
                : args.path.includes('inboxNotificationsClient') ||
                    args.path === '@hcengineering/notification-resources'
                  ? 'notification-client'
                  : args.path.endsWith('/plugin')
                    ? 'notification'
                    : args.path.endsWith('/utils')
                      ? 'utils'
                      : args.path.endsWith('/location')
                        ? 'location'
                        : args.path.endsWith('/inbox-notifications-limits')
                          ? 'limits'
                          : args.path.replace('@hcengineering/', '')
              if (component || modules[name] !== undefined) return { path: name, namespace: 'fixture' }
            })
            builder.onLoad({ filter: /.*/, namespace: 'fixture' }, async ({ path: name }) => {
              if (modules[name] !== undefined) return { contents: modules[name], resolveDir: __dirname }
              if (components[name] === undefined) throw new Error(`Unknown fixture: ${name}`)
              const filename = path.join(__dirname, `${name}.svelte`)
              const transformed = await preprocess(components[name], sveltePreprocess(), { filename })
              return {
                contents: compile(transformed.code, { filename, css: 'injected' }).js.code,
                resolveDir: __dirname
              }
            })
            builder.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => {
              const source = await preprocess(await readFile(filename, 'utf8'), sveltePreprocess(), { filename })
              return {
                contents: compile(source.code, { filename, css: 'injected' }).js.code,
                resolveDir: path.dirname(filename)
              }
            })
          }
        }
      ]
    })
  ).outputFiles[0].text
}
