import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describeTriedProviders, readLabeledSourceHealth, sourceHealthLabel, useSourceHealth } from '../useSourceHealth';
import { markFailure, markSuccess, resetSourceHealth } from '@/cache/source/sourceHealth';
import type { SourceHealthSummary } from '@/cache/source/sourceHealthView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const timeout = () => Object.assign(new Error('timeout'), { code: 'ECONNABORTED' });

function mount() {
  const probe: { current: SourceHealthSummary | null; renders: number } = { current: null, renders: 0 };
  function Harness() {
    probe.current = useSourceHealth();
    probe.renders++;
    return null;
  }
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Harness />);
  });
  return { probe, unmount: () => act(() => r.unmount()) };
}

const statusOf = (s: SourceHealthSummary | null, source: string) => s?.rows.find((r) => r.source === source)?.status;

describe('useSourceHealth', () => {
  beforeEach(() => resetSourceHealth());

  it('updates when the circuit opens and closes, without extra renders for no-op successes', () => {
    const { probe, unmount } = mount();
    expect(statusOf(probe.current, 'anilist')).toBe('ok');
    expect(probe.current?.metadata.degraded).toBe(false);

    act(() => {
      markFailure('anilist', timeout());
      markFailure('anilist', timeout());
    });
    expect(statusOf(probe.current, 'anilist')).toBe('down');
    expect(probe.current?.metadata.message).toMatch(/AniList is unavailable/);

    act(() => markSuccess('anilist'));
    expect(statusOf(probe.current, 'anilist')).toBe('ok');

    const renders = probe.renders;
    act(() => markSuccess('anilist'));
    expect(probe.renders).toBe(renders);
    unmount();
  });

  it('lists provider hosts by provider name once seen', () => {
    const { probe, unmount } = mount();
    act(() => markSuccess('provider:anizone.to'));
    expect(probe.current?.rows.find((r) => r.source === 'provider:anizone.to')?.label).toBe('AniZone');
    unmount();
  });
});

describe('describeTriedProviders', () => {
  beforeEach(() => resetSourceHealth());

  it('joins tried providers with their host circuit state', () => {
    markFailure('provider:anizone.to', timeout());
    markFailure('provider:anizone.to', timeout());
    markSuccess('provider:anineko.to');
    expect(describeTriedProviders(['anineko', 'anizone'])).toBe('Tried AniNeko and AniZone. Currently down: AniZone.');
    expect(describeTriedProviders([])).toBeNull();
  });

  it('labels unknown hosts by hostname', () => {
    expect(sourceHealthLabel('provider:cdn.example')).toBe('cdn.example');
    expect(sourceHealthLabel('anilist')).toBe('AniList');
  });

  it('never lists hosts that are not a known provider (CDNs, vault adapters)', () => {
    markFailure('provider:private.example', timeout());
    markSuccess('provider:anineko.to');
    const sources = readLabeledSourceHealth().rows.map((r) => r.source);
    expect(sources).toContain('provider:anineko.to');
    expect(sources).not.toContain('provider:private.example');
  });
});
