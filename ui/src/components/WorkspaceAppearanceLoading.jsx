import React, {useEffect, useState} from 'react';
import logo from '../viant-logo.svg';
import './workspaceAppearanceLoading.css';

function clampProgress(value) {
  const next = Number(value);
  if (!Number.isFinite(next)) return 0;
  return Math.min(1, Math.max(0, next));
}

/** Quiet brand gate while workspace appearance installs. Follows system light/dark. */
export default function WorkspaceAppearanceLoading({
  statusText = 'Loading your workspace…',
  progress = 0.28,
}) {
  const target = clampProgress(progress);
  const [fill, setFill] = useState(target);

  useEffect(() => {
    let frame = 0;
    let active = true;
    const tick = () => {
      if (!active) return;
      setFill((current) => {
        const delta = target - current;
        if (Math.abs(delta) < 0.002) {
          active = false;
          return target;
        }
        frame = requestAnimationFrame(tick);
        return current + delta * 0.14;
      });
    };
    frame = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, [target]);

  const percent = Math.round(fill * 100);

  return (
    <div
      className="app-workspace-appearance-loading"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={statusText}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      style={{'--eclipse-fill': fill}}
    >
      <div className="app-workspace-appearance-loading__stage">
        <img
          className="app-workspace-appearance-loading__logo"
          src={logo}
          alt=""
          draggable="false"
          aria-hidden="true"
        />
        <div className="app-workspace-appearance-loading__meter" aria-hidden="true">
          <span className="app-workspace-appearance-loading__meter-fill" />
        </div>
        <p className="app-workspace-appearance-loading__status">{statusText}</p>
      </div>
    </div>
  );
}
