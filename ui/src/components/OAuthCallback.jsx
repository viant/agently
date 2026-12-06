import React, { useEffect, useState } from 'react';
import { AgentlyClient } from 'agently-core-ui-sdk';
import WorkspaceAccessPage from './WorkspaceAccessPage.jsx';

export function completeOAuthReturn(targetWindow, returnTo) {
  const win = targetWindow || window;
  const opener = win?.opener;
  const hasPopupOpener = !!opener && opener !== win && !opener.closed;

  if (hasPopupOpener) {
    try {
      opener.postMessage({ type: 'oauth', status: 'ok', returnTo }, win.location.origin);
      win.close();
      return;
    } catch (_) {
      // Fall through to same-tab redirect if opener messaging is unavailable.
    }
  }

  win.location.replace(returnTo);
}

export async function exchangeOAuthCallback(targetWindow, code, state) {
  const win = targetWindow || window;
  const response = await win.fetch('/v1/api/auth/oauth/callback?format=json', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ code, state }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(String(text || `OAuth callback failed (${response.status})`));
  }
  return response.json().catch(() => ({}));
}

/**
 * SPA route handler for /v1/api/auth/oauth/callback.
 *
 * After the IDP redirects back with ?code=...&state=..., this component
 * sends them to the backend via the SDK to complete the token exchange,
 * then redirects to the saved returnURL.
 */
export default function OAuthCallback() {
  const [status, setStatus] = useState('processing');
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code') || '';
    const state = params.get('state') || '';

    if (!code || !state) {
      setStatus('error');
      setError('Missing OAuth code or state parameter.');
      return;
    }

    exchangeOAuthCallback(window, code, state)
      .then(() => {
        setStatus('success');
        const returnTo = AgentlyClient.getLoginReturnURL();
        completeOAuthReturn(window, returnTo);
      })
      .catch((err) => {
        setStatus('error');
        setError(String(err?.message || err || 'OAuth callback failed'));
      });
  }, []);

  if (status === 'error') {
    return <WorkspaceAccessPage
      title="Sign-in couldn’t be completed"
      description="Return to the app and try signing in again."
      error={error}
      actionLabel="Return to app"
      onAction={() => window.location.replace('/')}
    />;
  }

  return <WorkspaceAccessPage
    title="Completing sign-in…"
    description="Please wait while we finish signing you in."
    note="Completing authentication…"
    busy
  />;
}
