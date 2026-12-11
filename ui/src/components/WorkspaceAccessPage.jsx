import React from 'react';
import {AccessPage} from 'forge/components';
import logo from '../viant-logo.svg';
import './workspaceAccessPage.css';

export default function WorkspaceAccessPage(props) {
  return <AccessPage {...props} className="app-workspace-access" brand={<img src={logo} alt="Viant"/>}/>;
}
