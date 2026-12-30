// @vitest-environment jsdom
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const reads=vi.hoisted(()=>({metadata:vi.fn(),me:vi.fn(),resource:vi.fn()}));
vi.mock('../services/agentlyClient',()=>({refreshWorkspaceMetadata:(...a)=>reads.metadata(...a),getAuthMeSilently:(...a)=>reads.me(...a),fetchWorkspaceStyleAsset:vi.fn()}));
vi.mock('../services/httpClient',()=>({request:(...a)=>reads.resource(...a)}));
vi.mock('forge/components',async importOriginal=>({
 ...await importOriginal(),
 ForgeThemeProvider:({children})=>children,
 Typography:({as:Tag='span',typeRole,...props})=><Tag {...props}/>,
 Button:({variant,...props})=><button {...props}/>,
 SoftSkeleton:({lines=3})=><div data-testid="soft-skeleton" data-lines={lines}/>,
 SoftBlock:({height})=><div data-testid="soft-block" data-height={height}/>,
}));
import AppWorkspaceStyles from './AppWorkspaceStyles.jsx';
import {useWorkspaceStyle} from './WorkspaceStyleProvider.jsx';
import {publishWorkspaceMetadataSnapshot} from '../services/workspaceMetadata';
import {getWorkspaceStyleManager,workspaceStyleAccountKey} from '../services/workspaceStyles';
import {sdkBaseURL} from '../endpoint';
const catalog=JSON.parse(fs.readFileSync(path.resolve(process.env.AGENTLY_CORE_SOURCE_ROOT || '../../agently-core','protocol/ui/theme/testdata/baseline.json')));
catalog.defaultTheme='design-system-2';catalog.defaultMode='light';catalog.themes[0].id='design-system-2';
const globalStyle={resourceUri:'style://global/workspace',resourceConnection:'public',providerIdentity:'publisher',styleRevision:'one'};
const metadata={workspaceRoot:'workspace',uiStyleSource:'managed',globalStyle};
const principal={subject:'alice'};
const definition={schemaVersion:1,css:'.startup-proof{color:red}',themeCatalog:catalog};
const response=()=>({contents:[{uri:globalStyle.resourceUri,text:JSON.stringify(definition)}]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
beforeEach(()=>{
 vi.clearAllMocks();window.history.replaceState(null,'','/');localStorage.clear();
 reads.me.mockResolvedValue(principal);reads.metadata.mockResolvedValue(metadata);reads.resource.mockResolvedValue(response());
});
afterEach(()=>{cleanup();getWorkspaceStyleManager().dispose();localStorage.clear();});
it('keeps app chrome inaccessible until metadata, Global CSS and the saved mode are ready',async()=>{
 const m=deferred(),r=deferred();reads.metadata.mockReturnValue(m.promise);reads.resource.mockReturnValue(r.promise);
 const account=workspaceStyleAccountKey(principal,sdkBaseURL);
 localStorage.setItem(`agently.theme.v1:${JSON.stringify([account,'workspace'])}`,JSON.stringify({themeId:'design-system-2',modePreference:'dark'}));
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 expect(screen.queryByRole('button',{name:'App action'})).toBeNull();
 expect(screen.getByRole('status',{name:/Loading your workspace/i})).toBeTruthy();
 expect(screen.queryByText('Eclipse')).toBeNull();
 expect(screen.getByText(/Loading your workspace/i)).toBeTruthy();
 await act(async()=>m.resolve(metadata));await waitFor(()=>expect(reads.resource).toHaveBeenCalled());
 expect(screen.queryByRole('button',{name:'App action'})).toBeNull();
 expect(screen.getByText(/Loading your workspace/i)).toBeTruthy();
 await act(async()=>r.resolve(response()));
 expect(await screen.findByRole('button',{name:'App action'})).toBeTruthy();
 expect(screen.queryByRole('status',{name:/Loading your workspace/i})).toBeNull();
 expect(document.documentElement.getAttribute('data-agently-theme')).toBe('design-system-2');
 expect(document.documentElement.getAttribute('data-agently-color-mode')).toBe('dark');
 expect(document.querySelector('style[data-application-resource-style]').textContent).toContain('.startup-proof');
});
it('hides chrome during sign-in recovery without remounting or losing its draft',async()=>{
 render(<AppWorkspaceStyles><input aria-label="Draft" defaultValue="Unsaved draft"/></AppWorkspaceStyles>);
 const input=await screen.findByRole('textbox',{name:'Draft'});fireEvent.change(input,{target:{value:'Keep this draft'}});
 const m=deferred();reads.metadata.mockReturnValue(m.promise);
 await act(async()=>window.dispatchEvent(new Event('agently:authorized')));
 expect(screen.queryByRole('textbox',{name:'Draft'})).toBeNull();
 await act(async()=>m.resolve({...metadata}));
 expect(await screen.findByRole('textbox',{name:'Draft'})).toBe(input);expect(input.value).toBe('Keep this draft');
});
it('keeps the workspace brand, active theme and draft during a same-account credential renewal', async () => {
 const accountKey = workspaceStyleAccountKey(principal, sdkBaseURL);
 const brandedMetadata = {...metadata, defaults: {appName: 'Example', appIconRef: '/workspace-logo.svg'}};
 reads.metadata.mockResolvedValue(brandedMetadata);
 function Brand() {
   const {branding} = useWorkspaceStyle();
   return <img alt={branding.appName} src={branding.appIconRef}/>;
 }
 render(<AppWorkspaceStyles><Brand/><input aria-label="Draft" /></AppWorkspaceStyles>);
 const draft = await screen.findByRole('textbox', {name: 'Draft'});
 const brand = screen.getByRole('img', {name: 'Example'});
 expect(brand.getAttribute('src')).toBe('/workspace-logo.svg');
 fireEvent.change(draft, {target: {value: 'Keep this draft'}});
 draft.focus();
 const activeStyle = document.querySelector('style[data-application-resource-style]');
 const nextMetadata = deferred();
 const nextStyle = deferred();
 reads.metadata.mockReturnValue(nextMetadata.promise);
 reads.resource.mockReturnValue(nextStyle.promise);

 await act(async () => {
   publishWorkspaceMetadataSnapshot(null);
   window.dispatchEvent(new CustomEvent('agently:authorized', {detail: {accountKey}}));
 });
 expect(screen.getByRole('img', {name: 'Example'})).toBe(brand);
 expect(brand.getAttribute('src')).toBe('/workspace-logo.svg');
 expect(screen.getByRole('textbox', {name: 'Draft'})).toBe(draft);
 expect(activeStyle.isConnected).toBe(true);
 await act(async () => nextMetadata.resolve({...brandedMetadata, appIconRef: '/updated-logo.svg', globalStyle: {...globalStyle, styleRevision: 'two'}}));
 await waitFor(() => expect(reads.resource).toHaveBeenCalledTimes(2));
 expect(brand.getAttribute('src')).toBe('/updated-logo.svg');
 expect(screen.getByRole('textbox', {name: 'Draft'})).toBe(draft);
 expect(screen.queryByRole('status', {name: /loading the platform|applying appearance/i})).toBeNull();
 expect(activeStyle.isConnected).toBe(true);
 expect(document.activeElement).toBe(draft);

 await act(async () => nextStyle.resolve(response()));
 await waitFor(() => expect(document.querySelector('style[data-application-resource-style]').dataset.applicationStyleRevision).toBe('two'));
 expect(draft.value).toBe('Keep this draft');
});
it('keeps the applied appearance visible when a background metadata read fails', async () => {
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 const action = await screen.findByRole('button', {name: 'App action'});
 reads.metadata.mockRejectedValue(new Error('Metadata unavailable'));
 await act(async () => publishWorkspaceMetadataSnapshot(metadata));
 expect(reads.metadata).toHaveBeenCalledTimes(2);
 expect(screen.getByRole('button', {name: 'App action'})).toBe(action);
 expect(screen.queryByRole('alert')).toBeNull();
});
it('hides the previous appearance when the renewed credential belongs to another account', async () => {
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 const action = await screen.findByRole('button', {name: 'App action'});
 const other = {subject: 'bob'};
 const accountKey = workspaceStyleAccountKey(other, sdkBaseURL);
 const pending = deferred();
 reads.me.mockResolvedValue(other);
 reads.metadata.mockReturnValue(pending.promise);
 await act(async () => window.dispatchEvent(new CustomEvent('agently:authorized', {detail: {accountKey}})));
 expect(screen.queryByRole('button', {name: 'App action'})).toBeNull();
 expect(document.querySelector('style[data-application-resource-style]')).toBeNull();
 await act(async () => pending.resolve(metadata));
 expect(await screen.findByRole('button', {name: 'App action'})).toBe(action);
});
it('honors another user-selected theme instead of forcing Design System 2.0',async()=>{
 const alternative=structuredClone(catalog.themes[0]);alternative.id='another-theme';alternative.label='Another theme';
 const available={...catalog,themes:[...catalog.themes,alternative]};
 const account=workspaceStyleAccountKey(principal,sdkBaseURL);
 localStorage.setItem(`agently.theme.v1:${JSON.stringify([account,'workspace'])}`,JSON.stringify({themeId:'another-theme',modePreference:'light'}));
 reads.resource.mockResolvedValue({contents:[{uri:globalStyle.resourceUri,text:JSON.stringify({...definition,themeCatalog:available})}]});
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 expect(await screen.findByRole('button',{name:'App action'})).toBeTruthy();
 expect(document.documentElement.getAttribute('data-agently-theme')).toBe('another-theme');
 expect(document.documentElement.getAttribute('data-agently-color-mode')).toBe('light');
});
it('does not reveal legacy chrome when Global CSS fails',async()=>{
 reads.resource.mockRejectedValue(new Error('Network unavailable'));
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 expect(await screen.findByRole('alert')).toBeTruthy();
 expect(screen.getByRole('button',{name:'Reload app'})).toBeTruthy();expect(screen.queryByRole('button',{name:'App action'})).toBeNull();
});
it('hides app chrome if its active theme catalog is withdrawn',async()=>{
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 expect(await screen.findByRole('button',{name:'App action'})).toBeTruthy();
 await act(async()=>getWorkspaceStyleManager().clearApplicationStyles());
 expect(screen.queryByRole('button',{name:'App action'})).toBeNull();
 expect(screen.getByRole('status',{name:/Loading your workspace/i})).toBeTruthy();
 expect(screen.queryByText('Eclipse')).toBeNull();
});
it('offers metadata failure recovery rather than an endless loading screen',async()=>{
 reads.metadata.mockRejectedValue(new Error('Metadata unavailable'));
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByRole('button',{name:'App action'})).toBeNull();
});
it('does not substitute the workspace default when account identity temporarily fails',async()=>{
 reads.me.mockRejectedValue(new Error('Identity request timed out'));
 render(<AppWorkspaceStyles><button>App action</button></AppWorkspaceStyles>);
 expect(await screen.findByRole('alert')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'App action'})).toBeNull();expect(reads.resource).not.toHaveBeenCalled();
});
it('shows the local workspace when auth discovery has no principal', async () => {
 reads.me.mockResolvedValue(null);
 reads.metadata.mockResolvedValue({workspaceRoot:'legacy', uiStyleSource:'local'});
 render(<AppWorkspaceStyles><button>Start chat</button></AppWorkspaceStyles>);
 expect(await screen.findByRole('button',{name:'Start chat'})).toBeTruthy();
 expect(screen.queryByRole('alert')).toBeNull();
 expect(reads.resource).not.toHaveBeenCalled();
});
it('allows intentional unthemed workspaces after metadata resolves',async()=>{
 reads.metadata.mockResolvedValue({workspaceRoot:'plain'});
 render(<AppWorkspaceStyles><button>Baseline action</button></AppWorkspaceStyles>);
 expect(await screen.findByRole('button',{name:'Baseline action'})).toBeTruthy();expect(reads.resource).not.toHaveBeenCalled();
});
it('lets native sign-in run after an authoritative unauthorized event',async()=>{
 const pending=deferred();reads.metadata.mockReturnValue(pending.promise);
 render(<AppWorkspaceStyles><button>Native sign in</button></AppWorkspaceStyles>);
 await act(async()=>window.dispatchEvent(new Event('agently:unauthorized')));
 expect(screen.getByRole('button',{name:'Native sign in'})).toBeTruthy();
 await act(async()=>pending.resolve(metadata));expect(reads.resource).not.toHaveBeenCalled();
});
it('never holds the OAuth callback behind workspace metadata',()=>{
 window.history.replaceState(null,'','/v1/api/auth/oauth/callback');reads.metadata.mockReturnValue(new Promise(()=>{}));
 render(<AppWorkspaceStyles><button>OAuth callback</button></AppWorkspaceStyles>);
 expect(screen.getByRole('button',{name:'OAuth callback'})).toBeTruthy();
});
