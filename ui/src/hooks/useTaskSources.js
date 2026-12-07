import {useEffect, useMemo, useState} from 'react';
import {createTaskSource} from '../services/mcpTasks.js';

const firstPages = new Map();

export function useTaskSources(configs, enabled, interval, open, scope) {
  const [session, setSession] = useState(0);
  const [pages, setPages] = useState(firstPages);
  const [results, setResults] = useState({});
  const [selected, select] = useState(null);
  const sources = useMemo(() => configs.map(config => createTaskSource(config, config.request)),
    [configs, enabled, session, scope]);

  useEffect(() => {
    if (!configs.length) return;
    const reset = () => setSession(value => value + 1);
    window.addEventListener('agently:session-reset', reset);
    window.addEventListener('agently:logout', reset);
    return () => {
      window.removeEventListener('agently:session-reset', reset);
      window.removeEventListener('agently:logout', reset);
    };
  }, [configs]);

  useEffect(() => {
    if (!configs.length) return;
    setResults({});
    setPages(firstPages);
    select(null);
  }, [sources, configs]);

  useEffect(() => {
    if (!enabled || !interval || !sources.length) return;
    const controller = new AbortController();
    const {signal} = controller;
    const timers = new Map();
    async function poll(source) {
      const {id} = source;
      const cursors = pages.get(source) || [''];
      const cursor = cursors.at(-1);
      let result;
      let count = 0;
      try {
        count = await source.count(signal);
        if (signal.aborted) return;
        const page = open && count ? await source.list(cursor, signal) : null;
        if (signal.aborted) return;
        if (cursor && (!count || (open && !page.items.length))) {
          setPages(previous => new Map(previous).set(source, ['']));
          return;
        }
        result = {source, count, page, cursor};
      } catch (err) {
        if (signal.aborted) return;
        if (err.status === 401 || err.status === 403 || err.code === -32001) {
          count = 0;
          select(current => current?.source === source ? null : current);
        }
        result = {source, count, error: true};
      }
      setResults(previous => ({...previous, [id]: result}));
      timers.set(id, window.setTimeout(() => poll(source), interval));
    }
    sources.forEach(poll);
    return () => {
      controller.abort();
      timers.forEach(timer => window.clearTimeout(timer));
    };
  }, [sources, pages, enabled, interval, open]);

  const groups = enabled ? sources.map(source => {
    const {id} = source;
    const result = results[id]?.source === source ? results[id] : null;
    const cursors = pages.get(source) || [''];
    const page = result?.cursor === cursors.at(-1) ? result.page : null;
    const navigate = next => setPages(previous => new Map(previous).set(source, next));
    return {
      id, label: page?.label || source.label, count: result?.count || 0,
      error: result?.error, loading: !result || (result.count > 0 && !page),
      items: page?.items || [],
      previous: cursors.length > 1 ? () => navigate(cursors.slice(0, -1)) : null,
      next: page?.nextCursor ? () => navigate([...cursors, page.nextCursor]) : null,
      retry: () => navigate(['']),
      choose: item => select({source, item, View: page.View, callTool: page.callTool}),
    };
  }) : [];
  return {
    groups,
    selected: enabled && sources.includes(selected?.source) ? selected : null,
    close: () => select(null),
    complete: () => {
      select(null);
      setPages(previous => new Map(previous).set(selected.source, ['']));
    },
  };
}
