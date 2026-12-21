// SPDX-License-Identifier: EPL-2.0
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

/** Render shell and meeting lifecycles with controlled services and secondary views. */
export async function buildNavigationHarnessBundle (shell = false): Promise<string> {
  const overrideBundle = shell
    ? process.env.MOBILE_NAVIGATION_SHELL_HARNESS_BUNDLE
    : process.env.MOBILE_NAVIGATION_HARNESS_BUNDLE
  if (overrideBundle !== undefined) return await readFile(overrideBundle, 'utf8')
  const root = path.resolve(__dirname, '../../../..')
  const ui = path.join(root, 'packages/ui/src')
  const workbench = path.join(root, 'plugins/workbench-resources/src')
  const modules: Record<string, string> = {
    state: `import {writable} from 'svelte/store';
      export const deviceOptionsStore=writable({docWidth:innerWidth,docHeight:innerHeight,isMobile:false,isPortrait:true,
        minWidth:innerWidth<=680,navigator:{visible:true,float:false,direction:'vertical'}});
      export const sidebarStore=writable({variant:'mini',float:false,widgetsState:new Map(),widget:undefined});
      export const SidebarVariant={MINI:'mini',EXPANDED:'expanded'};
      export const tabsStore=writable([]);export const tabIdStore=writable('tab');export const prevTabIdStore=writable('tab');
      export const workspacesStore=writable([{url:'workspace',name:'Workspace'}]);
      export const applications=['tracker','documents','inbox','notifications'].map(alias=>({_id:alias,alias,label:alias,hidden:false,component:'content'}));
      export const hierarchy={hasMixin:()=>false,getClass:()=>({}),as:()=>({view:{}})};
      export let client={id:'A',getHierarchy:()=>hierarchy,getModel:()=>({findAllSync:cls=>cls==='Application'?applications:[]}),
        findOne:async(cls,query)=>cls==='Application'?applications.find(app=>app.alias===query.alias):undefined};
      window.navigationHarness={mountedClients:[],widget:()=>sidebarStore.update(s=>({...s,variant:'expanded',widget:'calendar'}))};`,
    ui: `export {deviceOptionsStore} from 'fixture:state';
      export {default} from 'fixture:plugin';
      export * from '${ui}/location'; export * from '${ui}/overlay'; export * from '${ui}/viewport';
      export {closePopup,showPopup,popupstore} from '${ui}/popups';
      export {default as AdaptiveOverlay} from '${ui}/components/AdaptiveOverlay.svelte';
      export {default as NavItem} from '${ui}/components/NavItem.svelte';
      export {default as IconDown} from 'fixture:empty';export {default as Icon} from 'fixture:empty';
      export {default as Menu} from 'fixture:empty';
      export const IconFolderExpanded='expanded';export const IconFolderCollapsed='collapsed';export const tooltip=()=>({});
      export {default as Button} from 'fixture:button';export {default as ButtonIcon} from 'fixture:button';
      export {default as Label} from 'fixture:label'; export {default as Component} from 'fixture:component';
      export {default as Breadcrumb} from 'fixture:label';export {default as Header} from 'fixture:header';
      export {default as Dialog} from 'fixture:dialog';
      export {default as PanelInstance} from 'fixture:instance';export {default as Popup} from 'fixture:instance';
      export {default as Separator} from 'fixture:empty';export {default as Dock} from 'fixture:empty';
      export {default as TooltipInstance} from 'fixture:empty';export {default as ScrollerBar} from 'fixture:empty';
      export const IconMenuOpen='menu';export const IconMenuClose='close';export const IconAdd='add';export const IconMoreH='more';
      export const IconSettings='settings'; export const languageStore={subscribe:run=>{run('en');return()=>{}}};
      export const IconSearch='search';
      export const printModeStore={subscribe:run=>{run(false);return()=>{}}};
      export const defineSeparators=()=>{};export const twoPanelsSeparators={};export const mainSeparators={};
      export const workbenchSeparators={};export const closeTooltip=()=>{};export const closePanel=()=>{};
      export const areLocationsEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);export const isSameSegments=()=>true;
      export const showPanel=()=>{};export const pushRootBarComponent=()=>{};export const checkAdaptiveMatching=(size,limit)=>['xs','sm','md','lg','xl','xxl'].indexOf(size)<=['xs','sm','md','lg','xl','xxl'].indexOf(limit);
      export const testing=true;
      export function resizeObserver(element,callback){const observer=new ResizeObserver(()=>callback(element));observer.observe(element);return{destroy:()=>observer.disconnect()}};`,
    core: `export const AccountRole={ReadOnlyGuest:'guest'};export const SortingOrder={Ascending:1,Descending:-1};
      export const getCurrentAccount=()=>({uuid:'account',role:'guest'});export const hasAccountRole=()=>true;
      export const mergeQueries=(a,b)=>({...a,...b});export default {class:{Space:'Space'},space:{Workspace:'workspace'}};`,
    presentation: `import {client} from 'fixture:state';export const getClient=()=>client;export const isAdminUser=()=>false;
      export const createQuery=()=>({query:(_cls,_query,callback)=>callback([])});
      export const reduceCalls=fn=>fn;export const createNotificationsQuery=()=>({query:()=>{}});
      export {default as ActionContext} from 'fixture:empty';export {default as ComponentExtensions} from 'fixture:empty';`,
    utils: `export {workspacesStore} from 'fixture:state';import {writable} from 'svelte/store';
      export const hasCrossWorkspaceUnread=writable(false);export const isAllowedToRole=()=>true;
      export const migrateViewOpttions=()=>{};export const buildNavModel=async(_client,app)=>
        ['inbox','notifications'].includes(app?.alias)?undefined:{spaces:[],specials:[]};
      export const logOut=async()=>{};export const reportWorkspaceRead=async()=>{};export const refreshWorkspaces=async()=>{};`,
    plugin: `import {getEmbeddedLabel} from '@hcengineering/platform';
      const group=name=>new Proxy({},{get:(_,key)=>name==='string'?(
        key==='ShowMenu'||key==='HideMenu'?'workbench:string:'+key:getEmbeddedLabel({
        Navigator:'Navigator',CloseNavigator:'Close navigator',SwitchWorkspace:'Switch workspace',Tabs:'Tabs',Tab:'Tab',Widget:'Widget',Navigation:'Navigation',Issues:'Issues',Search:'Search',MobileMore:'More',HelpAndSupport:'Help & Support',
        TestSuites:'Test suites',SelectTestCases:'Select test cases',Cancel:'Cancel'}[key]??key)):key});
      export const loginId='login';export const inboxId='inbox';export const supportLink='';
      export default new Proxy({},{get:(_,name)=>group(name)});`,
    platform: `export {translate,translateCB,getEmbeddedLabel} from '@hcengineering/platform';
      export const broadcastEvent=()=>{};export const getMetadata=()=>undefined;
      export const getResource=async key=>key==='GetSupport'?async()=>({destroy:()=>{}}):key==='GetWorkspaces'?async()=>[{url:'workspace',name:'Workspace'}]:async()=>false;`,
    notification: `import {writable} from 'svelte/store';import plugin from 'fixture:plugin';export const notificationId='notifications';
      export const InboxNotificationsClientImpl={createClient:()=>({unreadCount:writable(3),inboxNotificationsByContext:writable(new Map())})};
      export {default as BrowserNotificatator} from 'fixture:empty';export {default as NotifyMarker} from 'fixture:empty';
      export default plugin;`,
    'view-resources': `import {writable} from 'svelte/store';export const accessDeniedStore=writable(false);
      export const selectionStore=writable({docs:[]});
      export const migrateViewOpttions=()=>{};export const ListSelectionProvider={Find:()=>undefined};
      export const setFilters=()=>{};export const selectedFilterStore=writable(undefined);export const showMenu=()=>{window.navigationHarness.menuOpened=true};export const updateFocus=()=>{};export const parseLinkId=async()=>'';
      export {default as NavLink} from 'fixture:slot';export {default as ActionHandler} from 'fixture:empty';`,
    'contact-resources': `import {writable} from 'svelte/store';export const myEmployeeStore=writable({_id:'employee'});`,
    sidebar: `import {sidebarStore,SidebarVariant} from 'fixture:state';export {sidebarStore,SidebarVariant};
      export const syncSidebarState=()=>{};export const getSidebarOwner=()=>undefined;
      export const minimizeSidebar=()=>sidebarStore.update(state=>({...state,variant:SidebarVariant.MINI,widget:undefined}));`,
    workbench: `import {tabsStore,tabIdStore} from 'fixture:state';export {tabsStore,tabIdStore,prevTabIdStore} from 'fixture:state';export const getTabDataByLocation=async loc=>({name:loc.path.at(-1)});
      export const syncWorkbenchTab=()=>{};export const selectTab=id=>tabIdStore.set(id);export const getTabLocation=tab=>({path:['workbench','workspace','tracker',tab._id]});export const closeTab=async tab=>tabsStore.update(t=>t.filter(i=>i._id!==tab._id));export const createTab=()=>{};`,
    mobile: 'export const subscribeMobile=()=>{};',
    'test-navigation': 'export const getProjectFromLocation=()=>undefined;',
    'document-utils': `export const getDocumentLink=doc=>({path:['workbench','workspace','documents',doc._id]});`,
    'workbench-resources': `export {default as ComponentNavigator} from '${workbench}/components/ComponentNavigator.svelte';`,
    index: "export {default as WorkbenchTabs} from 'fixture:empty';"
  }
  const components: Record<string, string> = {
    empty: '',
    slot: '<slot />',
    label: `<script>import Label from '${ui}/components/Label.svelte';export let label;</script><Label {label} />`,
    header: '<header><slot name="beforeTitle" /><slot /><slot name="actions" /></header>',
    dialog:
      '<div role="dialog" aria-label="Select test cases"><slot name="title" /><slot /><slot name="footerRight" /></div>',
    instance: '<script>export const fitPopupInstance=()=>{};</script>',
    button: `<script>import Label from '${ui}/components/Label.svelte';
      import {getEmbeddedLabel} from '@hcengineering/platform';
      export let label='Toggle folders';export let id;export let input;export let element;
      const menuLabels={'workbench:string:ShowMenu':'Show menu','workbench:string:HideMenu':'Hide menu'};
      $: display=label in menuLabels?getEmbeddedLabel(menuLabels[label]):label;</script>
      <button {id} bind:this={input} on:click><Label label={display} /></button>`,
    appitem: `<script>import Button from 'fixture:button';export let label;</script><Button {label} on:click />`,
    component: `<script>import {createEventDispatcher} from 'svelte';import {navigate,location} from '${ui}/location';
      import {deviceOptionsStore} from 'fixture:state';
      import {showPopup,closePopup} from '${ui}/popups';import Child from 'fixture:child';
      export let is;export let props={};const dispatch=createEventDispatcher();let expanded=false;
      function openChild(){showPopup(Child,{onReplace:()=>{closePopup();openChild()}})}</script>
      {#if is==='tree'||is==='FoldersBrowser'}<button aria-expanded={expanded} on:click={()=>expanded=!expanded}>Expand folder</button>
        <button on:click={openChild}>Open child selection</button>
        {#if expanded}<button on:click={()=>dispatch('select','folder')}>Select folder</button>{/if}
      {:else}<article aria-label="Content"><h1>Issue</h1><label>Draft<textarea /></label>
        {#if $location.path[2]==='notifications' && $deviceOptionsStore.navigator.visible}
          <nav aria-label="Module navigation">Folders</nav>
        {/if}
        <button on:click={()=>navigate({path:['workbench','workspace','inbox']})}>Inbox</button>
        <button on:click={()=>navigate({path:['workbench','workspace','notifications']})}>Notifications</button>
        <button on:click={()=>navigate({path:['workbench','workspace','tracker','issue']})}>Tracker</button></article>{/if}`,
    child: `<script>import {createEventDispatcher} from 'svelte';export let onReplace;
      const dispatch=createEventDispatcher();</script><div role="dialog" aria-label="Child selection">
      <label>Selection<input /></label><button on:click={onReplace}>Replace selection</button>
      <button on:click={()=>dispatch('close')}>Confirm selection</button></div>`,
    navigator: `<script>import {navigate,location} from '${ui}/location';import {getEmbeddedLabel} from '@hcengineering/platform';
      import DocTreeElement from '${root}/plugins/document-resources/src/components/navigator/DocTreeElement.svelte';
      let expanded=false;</script>
      {#if $location.path[2]==='documents'}
        <DocTreeElement doc={{_id:'parent'}} title="Document branch" isFold selected={$location.path[3]==='parent'}>
          <DocTreeElement doc={{_id:'leaf'}} title="Document leaf" isFold empty selected={$location.path[3]==='leaf'} />
        </DocTreeElement>
      {:else}
      <button aria-expanded={expanded} on:click={()=>expanded=!expanded}>Expand project</button>
      {#if expanded}<button on:click={()=>navigate({path:['workbench','workspace','tracker','project']})}>Open project</button>{/if}
      {/if}`,
    'sidebar-view': `<script>import {sidebarStore} from 'fixture:state';</script>
      <aside>{#if $sidebarStore.variant==='expanded'}<h2>Calendar</h2>{:else}<button on:click={()=>window.navigationHarness.widget()}>Calendar</button>{/if}</aside>`,
    app: `<script>import {setContext,onMount} from 'svelte';import Workbench from '${workbench}/components/Workbench.svelte';
      import ComponentNavigator from '${workbench}/components/ComponentNavigator.svelte';
      import Popup from '${ui}/components/Popup.svelte';import {showPopup,closePopup} from '${ui}/popups';
      import Selection from '${root}/plugins/test-management-resources/src/components/test-case/SelectTestCasesModal.svelte';
      import {observeViewport} from '${ui}/viewport';import {getEmbeddedLabel} from '@hcengineering/platform';
      import {ThemeOptions,themeStore} from '@hcengineering/theme';themeStore.set(new ThemeOptions(16,false,'en','emoji-system'));
      setContext('theme',{setTheme:()=>{}});onMount(()=>observeViewport(window));
      window.navigationHarness.removeSelection=()=>closePopup();</script>
      <Workbench />
      <button on:click={()=>showPopup(Selection,{testCases:[]})}>Select test cases</button><Popup />
      <ComponentNavigator navigationComponent="tree" navigationComponentLabel={getEmbeddedLabel('Folders')}
        mainComponent="content" mainComponentLabel={getEmbeddedLabel('Documents')} syncWithLocationQuery={false} />
      <style>:global(body){margin:0;font-family:sans-serif}:global(button){min-width:44px;min-height:44px}
        :global(.antiPanel-navigator){display:flex;width:280px;flex-direction:column}
        :global(.antiPanel-navigator.fly),:global(.antiPanel-navigator.float){position:fixed;inset:0 auto 0 0;z-index:450;background:white}
        :global(.workbench-container.inner){width:100%}:global(.hulyNavPanel-container){display:flex;flex-direction:column}
        :global(.hulyComponent-content__container){display:flex;min-height:200px}</style>`
  }
  if (shell) {
    components.button = components.button.replace("label='Toggle folders'", "label=getEmbeddedLabel('Action')")
    modules.state += `export const panelstore=writable({});`
    modules.utils += `export const rootBarIdentity=writable({client:{id:'A'},workspace:'workspace',account:'account'});export const rootBarExtensions=writable([['left',{id:'calls',component:'calls',order:20}],['left',{id:'tabs',component:'WorkbenchTabs',order:30}],['right',{id:'search',component:'SearchSelector',order:40}]]);`
    modules.ui = modules.ui.replace(
      "export {default as PanelInstance} from 'fixture:instance'",
      `export {default as PanelInstance} from '${ui}/components/PanelInstance.svelte'`
    )
    modules.ui = modules.ui.replace(
      'export const showPanel=()=>{}',
      "export const showPanel=kind=>panelstore.set({panel:{component:'panel',element:'content',_id:kind}})"
    )
    modules.state += `client.apply=()=>({commit:async()=>{}});client.diffUpdate=async()=>{};`
    modules.ui += `export const panelSeparators={};export {default as Scroller} from 'fixture:slot';export {default as ButtonGroup} from 'fixture:empty';`
    modules.panelup = `import {panelstore} from 'fixture:state';export {panelstore};export const closePanel=()=>panelstore.set({});`
    modules.platform += `import PanelView from 'fixture:panel-view';export const getResourceC=(_key,callback)=>callback(PanelView);`
    components['panel-view'] =
      `<script>import Panel from '${ui}/components/Panel.svelte';import {closePanel} from 'fixture:panelup';
      import DocumentEditor from 'fixture:document-editor';import ChatComposer from 'fixture:chat-composer';
      export let _id;export let popupOptions;</script>
      <Panel on:close={closePanel}><span slot="title">{_id}</span>
        <label slot="header">Panel title<input /></label>
        {#if _id==='document'}<DocumentEditor />{:else}<ChatComposer />{/if}
      </Panel>`
    components['document-editor'] = `<script>let draft='';let revisions=0;</script>
      <section aria-label="Document editor"><button on:click={()=>revisions++}>Revise document</button>
        <output aria-label="Local revisions">{revisions}</output>
        <label>Document text<textarea bind:value={draft} /></label>
        <div style="height:1200px;flex-shrink:0">Document body</div><p>End of document</p></section>`
    components['chat-composer'] = `<script>let draft='';let replying=false;</script>
      <section aria-label="Chat composer"><button on:click={()=>replying=!replying}>Reply to message</button>
        {#if replying}<p>Replying to message</p>{/if}
        <label>Message<textarea bind:value={draft} /></label>
        <div style="height:1200px;flex-shrink:0">Message history</div><p>End of chat</p></section>`
    components.component = components.component
      .replace(
        '<script>',
        `<script>import MeetingControl from '${root}/plugins/love-resources/src/components/meeting/ControlExt.svelte';`
      )
      .replace('{:else}<article', "{:else if is==='calls'}<MeetingControl />{:else}<article")
      .replace('{:else}<article', "{:else if is==='content'}<article")
      .replace(
        '<h1>Issue</h1>',
        `<h1>Issue</h1><button on:click={()=>showPanel('document')}>Open document panel</button><button on:click={()=>showPanel('chat')}>Open chat panel</button>`
      )
      .replace('import {showPopup,closePopup}', "import {showPanel} from 'fixture:ui';import {showPopup,closePopup}")
    modules.contact = `export {default} from 'fixture:plugin';export const formatName=name=>name??'';`
    modules['root-theme'] =
      `export {themeStore} from '@hcengineering/theme';export {default as Theme} from 'fixture:slot';`
    modules.ui += `import {panelstore} from 'fixture:state';export {panelstore};export const checkMobile=()=>navigator.maxTouchPoints>0;export const getLocalWeekStart=()=>0;
      export {default as IconArrowLeft} from 'fixture:empty';export {default as IconArrowRight} from 'fixture:empty';`
    modules.platform += `export default {status:{MaintenanceWarning:'maintenance',MaintenanceWarningTime:'time',ReadOnlyAccount:'readonly',SystemAccount:'system'}};export const OK={severity:0};export const Severity={OK:0};export const PlatformEvent='event';export const addEventListener=(_event,callback)=>{window.navigationHarness.status=callback};`
    modules.platform = modules.platform.replace(
      'getMetadata=()=>undefined',
      "getMetadata=key=>key==='Routes'?new Map([['workbench','workbench']]):undefined"
    )
    modules.stores = `import {writable} from 'svelte/store';export const isAppFocusedStore=writable(false);`
    modules.state = modules.state.replace(
      "['tracker','documents','inbox','notifications']",
      "['tracker','documents','chat','inbox','notifications','disabled','hidden','excluded']"
    )
    modules.state = modules.state.replace(
      'export const applications=',
      "import {getEmbeddedLabel} from '@hcengineering/platform';export const applications="
    )
    modules.state = modules.state.replace(
      'label:alias,hidden:false',
      "label:getEmbeddedLabel(['inbox','notifications'].includes(alias)?'Inbox':alias),hidden:['inbox','notifications'].includes(alias)"
    )
    modules.state = modules.state.replace(
      "findAllSync:cls=>cls==='Application'?applications:[]",
      "findAllSync:(cls,query)=>cls==='Application'?applications.filter(app=>query.hidden!==false||!app.hidden):cls==='Widget'?widgets:[]"
    )
    modules.state = modules.state.replace(
      'export const hierarchy=',
      `export const widgets=[{_id:'calendar',label:getEmbeddedLabel('Calendar'),type:'fixed',component:'calendar'},
      {_id:'meeting',label:getEmbeddedLabel('Meeting'),type:'flexible',component:'meeting'},
      {_id:'office',label:getEmbeddedLabel('Office'),type:'fixed',component:'office'},
      ...['files','chat','settings'].map(id=>({_id:id,label:getEmbeddedLabel(id),type:'flexible',component:id,closeIfNoTabs:id!=='settings'})),
      {_id:'restricted',label:getEmbeddedLabel('Restricted'),type:'fixed',component:'restricted',accessLevel:'admin'},
      {_id:'optional',label:getEmbeddedLabel('Optional'),type:'configurable ',component:'optional'}];export const hierarchy=`
    )
    modules.presentation = modules.presentation.replace(
      'createNotificationsQuery=()=>({query:()=>{}})',
      'createNotificationsQuery=()=>({query:(_query,callback)=>callback({getResult:()=>[{}],getTotal:()=>2})})'
    )
    modules.presentation = modules.presentation.replace(
      'callback([])',
      "callback(_cls==='ModulePermissionGroup'?[{enabled:false,role:'guest',application:'disabled'}]:_cls==='HiddenApplication'?[{attachedTo:'hidden'}]:[])"
    )
    modules.core = modules.core.replace(
      "class:{Space:'Space'}",
      "class:{Space:'Space',ModulePermissionGroup:'ModulePermissionGroup'}"
    )
    modules.platform = modules.platform.replace(
      "key==='Routes'?",
      "key==='Enabled'?location.search.includes('communication'):key==='ExcludedApplicationsForAnonymous'?['excluded']:key==='Routes'?"
    )
    modules.utils += `import {workspaceId} from '${ui}/location';export const locationWorkspaceStore=workspaceId;export const currentWorkspaceHasInboxUnread=writable(false);`
    modules.utils = modules.utils.replace('isAllowedToRole=()=>true', "isAllowedToRole=role=>role!=='admin'")
    modules.workbench += `export const watchTabDocuments=()=>()=>{};export const WorkbenchEvents={};export const WidgetType={Fixed:'fixed',Flexible:'flexible',Configurable:'configurable '};`
    modules.state += `export const widgetPreferences=writable([]);`
    modules.presentation = modules.presentation
      .replace('import {client}', 'import {widgetPreferences,client}')
      .replace(
        'query:(_cls,_query,callback)=>callback(',
        "query:(_cls,_query,callback)=>_cls==='WidgetPreference'?widgetPreferences.subscribe(callback):callback("
      )
    modules.notification = modules.notification.replace(
      'writable(new Map())',
      "writable(new Map([['context',Array.from({length:3},()=>({isViewed:false,archived:false}))]]))"
    )
    components['root-route'] =
      `<script>import Workbench from '${workbench}/components/Workbench.svelte';</script><Workbench />`
    components.app = components.app
      .replace(
        `import Workbench from '${workbench}/components/Workbench.svelte';`,
        `import Root from '${ui}/components/internal/Root.svelte';`
      )
      .replace('<Workbench />', '<Root />')
      .replace(
        '<button on:click={()=>showPopup(Selection,{testCases:[]})}>Select test cases</button><Popup />',
        '<Popup />'
      )
      .replace(/<ComponentNavigator navigationComponent=[\s\S]*?syncWithLocationQuery=\{false\} \/>/, '')
    components.app = components.app.replace(
      '</style>',
      `:global(*){box-sizing:border-box}:global(html),:global(body){height:100%;--status-bar-height:36px}
      :global(.flex-row-center){display:flex;align-items:center}:global(.w-full){width:100%}:global(.h-full){height:100%}
      :global(.clear-mins){min-width:0;min-height:0}:global(.hulyComponent){flex:1;min-width:0}
      :global(.antiPanel-application.vertical){width:68px;min-width:68px;display:flex;flex-direction:column}
      :global(.content-actions){height:44px}</style>`
    )
    components.app = components.app.replace(
      'import {observeViewport}',
      "import {addStringsLoader} from '@hcengineering/platform';addStringsLoader('ui',async()=>({Close:'Close',OverlayCloseFailed:'Unable to close'}));import {observeViewport}"
    )
    components['sidebar-expanded'] =
      `<script>import SidebarTabs from '${workbench}/components/sidebar/SidebarTabs.svelte';import {widgets} from 'fixture:state';
      import {sidebarStore,closeWidget,closeWidgetTab,openWidgetTab} from '${workbench}/sidebar';
      $: state=$sidebarStore.widgetsState.get($sidebarStore.widget);</script>
      <div class="sidebar-wrap__content"><h2>{$sidebarStore.widget}</h2>
        <output aria-label="Widget context">{JSON.stringify(state)}</output>
        <button on:click={()=>closeWidget($sidebarStore.widget)}>Close widget</button>
        {#if state?.tabs.length}<SidebarTabs tabs={state.tabs} widget={widgets.find(w=>w._id===$sidebarStore.widget)} selected={state.tab}
          on:open={event=>openWidgetTab($sidebarStore.widget,event.detail)} on:close={event=>closeWidgetTab(widgets.find(w=>w._id===$sidebarStore.widget),event.detail)} />{/if}
        {#each state?.tabs??[] as tab}<button on:click={()=>closeWidgetTab(widgets.find(w=>w._id===$sidebarStore.widget),tab.id)}>Close {tab.id}</button>{/each}
      </div>`
    components.app = components.app.replace(
      '</script>',
      `import {widgets,widgetPreferences} from 'fixture:state';
      import {createWidgetTab,openWidget,minimizeSidebar,closeWidget,updateWidgetState} from '${workbench}/sidebar';
      window.navigationHarness.addContext=id=>{
        const widget=widgets.find(w=>w._id===id);
        if(id==='settings')openWidget(widget,{component:'preferences',value:'initial'});
        else {createWidgetTab(widget,{id:id+'-first',name:'First'});createWidgetTab(widget,{id:id+'-second',name:'Second'},true)}
        minimizeSidebar();
      };
      window.navigationHarness.updateContext=id=>updateWidgetState(id,{data:{component:'preferences',value:'updated'}});
      window.navigationHarness.removeContext=id=>closeWidget(id);
      window.navigationHarness.configure=enabled=>widgetPreferences.set([{attachedTo:'optional',enabled}]);
      </script>`
    )
    components['guarded-child'] =
      `<script>export function canClose(){window.navigationHarness.childCloseAttempts++;return window.navigationHarness.allowChild}</script><div role="dialog" aria-label="Guarded child">Guarded child</div>`
    components['status-view'] = '<script>export let status;</script><span>{status.message}</span>'
    components['sidebar-mini'] = '<button>Calendar</button>'
    modules.presentation += `export {default} from 'fixture:plugin';`
    modules.workbench += `export {default} from 'fixture:plugin';`
    modules['meeting-presentation'] =
      `export {default} from 'fixture:presentation';import {getClient as currentClient} from 'fixture:presentation';export const getClient=()=>{const client=currentClient();window.navigationHarness.mountedClients.push(client.id);return client};`
    modules.state += `export const confirmConnection=()=>{client={...client,id:'B'};return client};`
    modules['meeting-stores'] = `import {writable} from 'svelte/store';
      export const rooms=writable([{_id:'room'}]);export const infos=writable([{room:'room',meeting:'meeting-session',person:'person'}]);
      export const meetings=writable([{_id:'meeting-session',attachedTo:'room'}]);export const myInfo=writable(undefined);
      export const currentRoom=writable({_id:'room'});export const myConnectingSessionId=writable('session');
      export const lkIsConnecting=writable(false);export const lkSessionConnected=writable(true);`
    modules['meeting-utils'] =
      `export const getRoomName=async()=> 'Meetings';export const createMeetingWidget=()=>{};export const liveKitClient={};`
    modules['meeting-api'] =
      `export const isOffice=()=>false;export const getMeetingRoomId=meeting=>meeting?.attachedTo;`
    modules['meeting-plugin'] = `export default {ids:{MeetingWidget:'meeting',Reception:'reception'}};`
    modules['meeting-state'] = `export const currentMeeting=undefined;export const leaveMeeting=async()=>{};`
    modules.core += `export const toIdMap=items=>new Map(items.map(item=>[item._id,item]));`
    modules.platform = modules.platform.replace('getMetadata=key=>', "getMetadata=key=>key==='SessionId'?'session':")
    modules['workbench-resources'] +=
      `export {closeWidget,sidebarStore} from '${workbench}/sidebar';${(await readFile(path.join(workbench, 'sidebar.ts'), 'utf8')).includes('getSidebarOwner') ? `export {getSidebarOwner} from '${workbench}/sidebar';` : 'export const getSidebarOwner=()=>undefined;'}`
    modules.ui += `export {rootBarIdentity} from 'fixture:utils';export const eventToHTMLElement=event=>event.currentTarget;export {default as ModernTab} from '${ui}/components/ModernTab.svelte';export const IconClose='close';`
    components['room-button'] = `<script>export let label;</script><button on:click>{label}</button>`
    components.app = components.app
      .replace(
        '</script>',
        `
      import GuardedChild from 'fixture:guarded-child';import {rootBarExtensions,rootBarIdentity} from 'fixture:utils';import {get} from 'svelte/store';import {popupstore} from '${ui}/popups';import {overlayStore,openOverlay} from '${ui}/overlay';import {tabsStore,tabIdStore,confirmConnection} from 'fixture:state';import {navigate} from '${ui}/location';
      window.navigationHarness.branch=()=>showPopup(GuardedChild,{});
      window.navigationHarness.allowChild=false;
      window.navigationHarness.childCloseAttempts=0;
      window.navigationHarness.configurationWidgets=()=>get(popupstore).at(-1).props.widgets.map(widget=>widget._id);
      window.navigationHarness.requestWidget=()=>openWidget(widgets.find(w=>w._id==='calendar'));
      window.navigationHarness.overlay=()=>get(overlayStore);
      window.navigationHarness.confirmClient=()=>rootBarIdentity.set({client:confirmConnection(),workspace:'another-workspace',account:'account'});
      window.navigationHarness.seedTarget=()=>localStorage.setItem('workbench.another-workspace.account.sidebar.state.',JSON.stringify({variant:'mini',widgetsState:{meeting:{_id:'meeting',tabs:[],data:{draft:'Target draft'}}}}));
      window.navigationHarness.tabs=()=>{tabsStore.set([{_id:'current',name:'Current',location:'/workbench/workspace/tracker/current'},{_id:'other',name:'Other',isPinned:true,location:'/workbench/workspace/tracker/other'}]);tabIdStore.set('current')};
      window.navigationHarness.openNavigator=()=>openOverlay('navigator');
      window.navigationHarness.endMeetingControl=()=>rootBarExtensions.update(items=>items.filter(item=>item[1].id!=='calls'));
      window.navigationHarness.switchWorkspace=()=>navigate({path:['workbench','another-workspace','tracker']});
      window.navigationHarness.seedMeeting=()=>{openWidget(widgets.find(w=>w._id==='meeting'),{room:'room',draft:'Meeting draft'},{active:true,openedByUser:true},[{id:'chat',name:'Chat'}]);minimizeSidebar()};
      window.navigationHarness.meetingState=()=>JSON.stringify($sidebarStore.widgetsState.get('meeting'));
      </script>`
      )
      .replace(
        'import {createWidgetTab,openWidget,minimizeSidebar,closeWidget,updateWidgetState}',
        'import {sidebarStore,createWidgetTab,openWidget,minimizeSidebar,closeWidget,updateWidgetState}'
      )
  }
  const controlled = new Set([
    'Workbench.svelte',
    'ComponentNavigator.svelte',
    'WorkbenchTabs.svelte',
    'WorkbenchTabPresenter.svelte',
    'ModernTab.svelte',
    'SidebarTab.svelte',
    'SidebarTabs.svelte',
    'NavigationPanel.svelte',
    'SelectTestCasesModal.svelte',
    'PopupInstance.svelte',
    'DocTreeElement.svelte',
    'NavItem.svelte',
    ...(shell
      ? [
          'Root.svelte',
          'RootBarExtension.svelte',
          'RootBarExtensionTarget.svelte',
          'ControlExt.svelte',
          'PanelInstance.svelte',
          'Panel.svelte',
          'MobileNavigation.svelte',
          'MobileMore.svelte',
          'Sidebar.svelte',
          'sidebar.ts'
        ]
      : [])
  ])
  const bundle = (
    await build({
      stdin: { contents: "import App from 'fixture:app';new App({target:document.body});", resolveDir: __dirname },
      bundle: true,
      write: false,
      format: 'iife',
      mainFields: ['svelte', 'browser', 'module', 'main'],
      alias: { '@hcengineering/core': path.join(root, 'foundations/core/packages/core/src/index.ts') },
      plugins: [
        {
          name: 'navigation-fixture',
          setup (builder) {
            builder.onResolve({ filter: /^@hcengineering\/platform-rig\/profiles\/ui\/svelte$/ }, () => ({
              path: 'empty',
              namespace: 'fixture'
            }))
            builder.onResolve({ filter: /^fixture:/ }, ({ path: name }) => ({
              path: name.slice(8),
              namespace: 'fixture'
            }))
            builder.onResolve({ filter: /.*/ }, (args) => {
              if (shell && args.importer.endsWith('/meeting/ControlExt.svelte')) {
                const name =
                  args.path === '@hcengineering/presentation'
                    ? 'meeting-presentation'
                    : args.path.endsWith('/stores') || args.path.endsWith('/liveKitClient')
                      ? 'meeting-stores'
                      : args.path.endsWith('/utils')
                        ? 'meeting-utils'
                        : args.path.endsWith('/plugin')
                          ? 'meeting-plugin'
                          : args.path.endsWith('/meetings')
                            ? 'meeting-state'
                            : args.path === '@hcengineering/love'
                              ? 'meeting-api'
                              : args.path.endsWith('RoomButton.svelte')
                                ? 'room-button'
                                : args.path.endsWith('.svelte')
                                  ? 'empty'
                                  : undefined
                if (name !== undefined) return { path: name, namespace: 'fixture' }
              }
              if (shell && args.importer.endsWith('/internal/Root.svelte')) {
                if (/RootBarExtension(Target)?\.svelte$/.test(args.path)) return
                if (args.path === '@hcengineering/theme') return { path: 'root-theme', namespace: 'fixture' }
                if (args.path.endsWith('Component.svelte')) return { path: 'root-route', namespace: 'fixture' }
                if (args.path.endsWith('Status.svelte')) return { path: 'status-view', namespace: 'fixture' }
                if (args.path.endsWith('.svelte')) return { path: 'empty', namespace: 'fixture' }
                if (args.path.endsWith('/stores')) return { path: 'stores', namespace: 'fixture' }
              }
              if (
                args.importer !== path.join(workbench, 'mobile-navigation.ts') &&
                args.importer !== path.join(workbench, 'navigation.ts') &&
                !controlled.has(path.basename(args.importer))
              ) {
                return
              }
              if (
                args.path === '@hcengineering/theme' ||
                args.path === '@hcengineering/analytics' ||
                args.path.endsWith('/NavigationPanel.svelte')
              ) {
                return
              }
              let name = args.path.replace('@hcengineering/', '')
              if (args.importer.endsWith('/ModernTab.svelte') && args.path.endsWith('/index')) {
                return { path: 'ui', namespace: 'fixture' }
              }
              if (shell && args.path.endsWith('/root-bar-identity')) return { path: 'utils', namespace: 'fixture' }
              if (
                shell &&
                /WorkbenchTabs\.svelte$|WorkbenchTabPresenter\.svelte$|SidebarTabs?\.svelte$/.test(args.path)
              ) {
                return
              }
              if (shell && /RootBarExtension(Target)?\.svelte$/.test(args.path)) return
              if (
                shell &&
                args.importer.endsWith('RootBarExtension.svelte') &&
                args.path.endsWith('Component.svelte')
              ) {
                return { path: 'component', namespace: 'fixture' }
              }
              if (shell && args.path.endsWith('/sidebar')) return { path: path.join(workbench, 'sidebar.ts') }
              if (shell && args.path.endsWith('/panelup')) return { path: 'panelup', namespace: 'fixture' }
              if (shell && args.path.endsWith('/mobile-navigation')) return
              if (shell && /Mobile(Navigation|More)\.svelte$/.test(args.path)) return
              if (shell && args.path.endsWith('sidebar/Sidebar.svelte')) return
              if (shell && args.path.endsWith('SidebarExpanded.svelte')) {
                return { path: 'sidebar-expanded', namespace: 'fixture' }
              }
              if (shell && args.path.endsWith('SidebarMini.svelte')) {
                return { path: 'sidebar-mini', namespace: 'fixture' }
              }
              if (args.path === '..' || args.path === '../../') name = 'ui'
              if (args.path === path.join(root, 'foundations/core/packages/core/src/index.ts')) name = 'core'
              if (args.path.endsWith('/plugin')) name = 'plugin'
              if (args.path.endsWith('/sidebar')) name = 'sidebar'
              if (args.path.endsWith('/utils')) name = 'utils'
              if (path.basename(args.importer) === 'DocTreeElement.svelte' && args.path.endsWith('/utils')) {
                name = 'document-utils'
              }
              if (args.path.endsWith('/workbench')) name = 'workbench'
              if (args.path.endsWith('/mobile')) name = 'mobile'
              if (path.basename(args.importer) === 'SelectTestCasesModal.svelte' && args.path.endsWith('/navigation')) {
                name = 'test-navigation'
              }
              if (args.path.endsWith('/index')) name = 'index'
              if (args.path.endsWith('Navigator.svelte')) name = 'navigator'
              else if (args.path.endsWith('AppItem.svelte')) name = 'appitem'
              else if (args.path.endsWith('sidebar/Sidebar.svelte')) name = 'sidebar-view'
              else if (args.path.endsWith('.svelte')) name = 'empty'
              if (name === 'notification-resources') name = 'notification'
              if (modules[name] !== undefined || components[name] !== undefined) {
                return { path: name, namespace: 'fixture' }
              }
              if (args.path.startsWith('@hcengineering/')) return { path: 'plugin', namespace: 'fixture' }
            })
            builder.onLoad({ filter: /.*/, namespace: 'fixture' }, async ({ path: name }) => {
              if (modules[name] !== undefined) return { contents: modules[name], resolveDir: __dirname }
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
  if (!shell) return bundle
  const styles = ['_vars.scss', '_layouts.scss', 'common.scss', 'components.scss', 'panel.scss']
    .map((file, index) => `@use '${path.join(root, 'packages/theme/styles', file)}' as layout${index};`)
    .join('\n')
  const compiled = await preprocess(`<style lang="scss">${styles}</style>`, sveltePreprocess(), {
    filename: path.join(__dirname, 'shell-theme.svelte')
  })
  const css = compiled.code.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
  if (css === undefined) throw new Error('Missing shell layout styles')
  return `(()=>{const style=document.createElement('style');style.textContent=${JSON.stringify(css)};document.head.append(style)})();\n${bundle}`
}
