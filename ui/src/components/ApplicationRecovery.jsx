import React from 'react';
import {useRouteError} from 'react-router-dom';
import {ForgeThemeBoundary, RuntimeErrorPage} from 'forge/components';
import './applicationRecovery.css';

export function isAssetLoadError(error) {
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading (?:CSS )?chunk .* failed|Unable to preload CSS/i.test(String(error?.message || ''));
}

export function ApplicationRecovery({error,onReload=()=>window.location.reload()}) {
  const asset=isAssetLoadError(error);
  return <ForgeThemeBoundary>
    <div role="alert" className="app-application-recovery">
      <RuntimeErrorPage
        kind="unexpected"
        statusCode={asset ? 503 : 500}
        title={asset ? 'Reload the app' : 'Unable to display this page'}
        description={asset
          ? 'Some application files could not load. The app may have been updated. Reload to retry.'
          : 'This page could not be displayed. Reload the app to try again.'}
        actionLabel="Reload app"
        actionVariant="secondary"
        onAction={onReload}
      />
    </div>
  </ForgeThemeBoundary>;
}

// Keep an expired lazy chunk from unmounting the conversation and its draft.
// Other render failures continue to the route's ordinary recovery boundary.
export class AssetLoadBoundary extends React.Component {
  state={error:null};
  static getDerivedStateFromError(error){return {error};}
  render(){
    if(this.state.error){
      if(!isAssetLoadError(this.state.error))throw this.state.error;
      return <ApplicationRecovery error={this.state.error} onReload={this.props.onReload}/>;
    }
    return this.props.children;
  }
}

export function ApplicationRouteError(){return <ApplicationRecovery error={useRouteError()}/>;}
