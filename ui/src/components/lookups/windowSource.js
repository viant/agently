import {getActiveUIBridgeTransportContext, waitForUIBridgeReady} from 'forge/core';
import {isAdmittedPublishedWindowResponse, verifyPublishedPickerRoot} from 'forge/window';
import {prepareAgentlyDataConnectorRequest} from '../../services/datasourceRequestContext.js';
import {fetchSelectedWindow} from '../../services/windowDelivery.js';
import {fetchDatasource} from './client.js';

export async function admitLookupWindow(source, pickerRoot, windowId, target, signal) {
  await waitForUIBridgeReady(10000);
  signal.throwIfAborted();
  const transport = getActiveUIBridgeTransportContext();
  if (!transport?.clientId || !transport?.sessionId) throw new Error('Workspace UI transport is unavailable');
  const {picker, dataSource} = source.windowSource;
  const {payload, headers} = await fetchSelectedWindow(picker.uri, {}, target, {
    resourceRef: picker, providerIdentity: source.providerIdentity, windowId, clientId: transport.clientId, signal,
  });
  const responseInfo = {
    artifactHash: headers.get('X-Artifact-Hash'),
    artifactVersion: headers.get('X-Artifact-Version'),
    etag: headers.get('ETag'),
  };
  verifyPublishedPickerRoot(pickerRoot, responseInfo);
  const definition = payload.data;
  const service = definition?.dataSource?.[dataSource]?.service;
  if (!isAdmittedPublishedWindowResponse(responseInfo, {resourceRef: picker, providerIdentity: source.providerIdentity}, definition)
    || service?.endpoint !== 'agentlyAPI'
    || service.uri !== `/v1/api/datasources/${encodeURIComponent(dataSource)}/fetch?cohort=1`) {
    throw new Error('The picker search is unavailable.');
  }
  const windowState = {windowId};
  return (inputs, requestSignal) => {
    if (getActiveUIBridgeTransportContext()?.sessionId !== transport.sessionId) {
      throw new Error('Workspace UI transport changed');
    }
    return fetchDatasource(dataSource, inputs, {
      signal: requestSignal,
      prepareRequest(request) {
        // A lost binding must fail closed. The standalone reader is outside
        // the authorized window and is never used for this search.
        request.queryParams.set('cohort', '1');
        return prepareAgentlyDataConnectorRequest({...request, windowState});
      },
    });
  };
}
