import { api } from '../api';
import { HistoryPanel, when } from '../components/HistoryPanel';
import type { AppParts } from './parts';
import type { usePicking } from './usePicking';

/** What stands beside or over the model and over a drawing alike. */
export function banners(app: AppParts, toTab: ReturnType<typeof usePicking>['toTab']) {
  const {
    drawers, fail, isMe, join, notice, notify, openMenu, opening, past, setNotice, setPast, setState, setVersionForm, state, updating, viewing, watched,
    who,
  } = app;

  const pastPanel = past ? <HistoryPanel viewing={viewing} onVersion={setVersionForm} onMenu={openMenu} onState={setState} onNotice={notify} onError={fail} onClose={() => setPast(false)} /> : null;
  const viewingBanner = viewing ? (
    <div className="ss-viewing" role="status">
      <span className="state">
        <b title={viewing.name}>{viewing.name}</b>
        <span>{when(viewing.t)} · View only</span>
      </span>
      <button type="button" className="ss-secondary-btn" onClick={() => void api.showHistory(null).then((r) => setState(r.state)).catch(fail)}>
        Return to Main
      </button>
    </div>
  ) : null;
  const { outside } = state.doc;
  const settleFile = (keep: boolean) => void api.settleFile(keep).then((r) => setState(r.state)).catch(fail);
  const fileBanner = opening ? (
    <div className="ss-viewing ss-opening" role="status">
      <i className="ss-spin" />
      Opening…
    </div>
  ) : outside ? (
    <div className="ss-viewing" role="alert">
      <span>{outside === 'damaged' ? 'This document’s file is damaged. You’re seeing the last version that was saved here.' : 'This document’s file was changed in another program.'}</span>
      {outside === 'changed' ? (
        <button type="button" className="ss-secondary-btn" onClick={() => settleFile(false)}>
          Load the changes
        </button>
      ) : null}
      <button type="button" className="ss-secondary-btn" onClick={() => settleFile(true)}>
        {outside === 'damaged' ? 'Repair file' : 'Keep this version'}
      </button>
    </div>
  ) : null;
  const sketchBanner = watched ? (
    <div className="ss-viewing" role="status">
      <span>
        {who} editing <b>{watched.name}</b>
        {isMe(drawers) ? ' in another window' : ''}.{state.timeline.some((t) => t.rolled_back) ? ' Later features are hidden until it’s finished.' : ''}
      </span>
      <button type="button" className="ss-secondary-btn" onClick={join}>
        Join
      </button>
    </div>
  ) : null;
  // A tab that was changed on two hosts while they were apart.
  const twin = state.tabs.find((t) => t.id === state.activeTabId && t.twin) ?? state.tabs.find((t) => t.twin);
  const other = twin && state.tabs.find((t) => t.key === twin.twin!.of);
  const goTab = (id: string) => void toTab(id);
  const keepTab = (both: boolean) => void api.keepTab(twin!.id, both).then((r) => setState(r.state)).catch(fail);
  const twinBanner =
    !twin || !other ? null : twin.id === state.activeTabId ? (
      <div className="ss-viewing" role="status">
        <span>
          Changed on two hosts. This is the <b>{twin.twin!.on}</b> version from {when(twin.twin!.t)}.
        </span>
        <button type="button" className="ss-secondary-btn" onClick={() => goTab(other.id)}>
          Show other version
        </button>
        <button type="button" className="ss-secondary-btn" onClick={() => keepTab(true)}>
          Keep both
        </button>
        <button type="button" className="ss-primary-btn" onClick={() => keepTab(false)}>
          Keep this version
        </button>
      </div>
    ) : (
      <div className="ss-viewing" role="status">
        <span>
          <b>{twin.name}</b> was changed on two hosts.
        </span>
        <button type="button" className="ss-secondary-btn" onClick={() => goTab(twin.id)}>
          Review
        </button>
      </div>
    );
  const banner = viewingBanner ?? fileBanner ?? sketchBanner ?? (state.activeSketch == null ? twinBanner : null);
  const bubble = notice ? (
    <div className={`ss-bubble ${notice.error ? 'error' : ''}`} role="status">
      <b>{notice.error ? '!' : 'i'}</b> {notice.text}
      {notice.action ? (
        <button type="button" className="act" onClick={notice.action.run}>
          {notice.action.label}
        </button>
      ) : null}
      <button type="button" title="Dismiss" onClick={() => setNotice(null)}>
        ×
      </button>
    </div>
  ) : updating ? (
    <div className="ss-bubble" role="status">
      <b>i</b> Updating {updating}…
    </div>
  ) : null;

  return { pastPanel, banner, bubble };
}
