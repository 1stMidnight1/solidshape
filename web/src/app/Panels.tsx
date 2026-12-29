import React from 'react';
import { api } from '../api';
import { BillOfMaterials, InsertParts, Interference, JointValues, Relation } from '../components/AssemblyDialogs';
import { rowItem } from '../components/LeftPanel';
import { CutList } from '../components/CutList';
import { UtilityPanel } from '../components/UtilityPanels';
import { Dependencies, MassPanel, MaterialPanel, MeasurePanel, NO_SECTION, SectionPanel, TimesPanel } from '../components/Analysis';
import { bodyItem } from '../viewer/bodyModel';
import { RELATIONS } from './state';
import type { AppParts } from './parts';
import type { useCommands } from './useCommands';

/** The panel at the right that is open: measuring, mass, section, material, tables of an assembly. */
export const Panels: React.FC<{ app: AppParts; act: ReturnType<typeof useCommands>['act'] }> = ({ app, act }) => {
  const {
    assembly, commitMove, drawing, fail, notify, pickedJoints, previewMove, run, section, selection, setSection, setSelection, setState,
    setUtility, state, subject, utility, version, view,
  } = app;
  return (
    <>
      {utility === 'measure' ? (
        <MeasurePanel state={state} selection={selection} onSelection={setSelection} onClose={() => setUtility(null)} />
      ) : utility === 'massProps' ? (
        <MassPanel state={state} selection={selection} onSelection={setSelection} onClose={() => setUtility(null)} onMaterial={act.material} />
      ) : utility === 'sectionView' ? (
        <SectionPanel
          state={state}
          section={section}
          onSection={setSection}
          onClose={() => {
            setUtility(null);
            if (!section.planes.length) setSection(NO_SECTION);
          }}
          onCancel={() => {
            setUtility(null);
            setSection(NO_SECTION);
          }}
        />
      ) : utility === 'material' ? (
        <MaterialPanel
          key={subject.bodies.join()}
          names={subject.bodies}
          onError={fail}
          onEdit={(material, m) => void run('material.edit', { material, name: m.name, density_g_cm3: m.density }).catch(fail)}
          onDone={(material) => {
            setUtility(null);
            void run('material.assign', { bodies: subject.bodies, material }).then(() => notify(`${subject.bodies.join(', ')}: ${material}`)).catch(fail);
          }}
          onClose={() => setUtility(null)}
        />
      ) : utility === 'insertParts' ? (
        <InsertParts
          state={state}
          onError={fail}
          onClose={() => setUtility(null)}
          onInsert={async (studio, configuration, parts) => {
            const first = !state.bodies.length;
            setState((await api.insertInstance({ studio, configuration, parts })).state);
            // Drawn before the view turns to it.
            if (first) setTimeout(() => view.current?.fit(), 60);
          }}
        />
      ) : utility && RELATIONS.includes(utility) ? (
        <Relation key={utility} kind={utility} state={state} run={run} onError={fail} onClose={() => setUtility(null)} />
      ) : utility === 'jointValues' && assembly && pickedJoints()[0] ? (
        <JointValues
          key={pickedJoints()[0].id}
          joint={pickedJoints()[0]}
          onPreview={(params) => previewMove('joint.drive', params)}
          onCommit={(params) => void commitMove('joint.drive', params)}
          onClose={() => setUtility(null)}
        />
      ) : utility === 'bom' ? (
        <BillOfMaterials state={state} onError={fail} onClose={() => setUtility(null)} />
      ) : utility === 'interference' ? (
        <Interference state={state} onError={fail} onClose={() => setUtility(null)} onShow={(names) => setSelection(names.map(bodyItem))} />
      ) : utility === 'cutList' ? (
        <CutList state={state} onShow={(names) => setSelection(names.map(bodyItem))} onClose={() => setUtility(null)} />
      ) : utility === 'times' ? (
        <TimesPanel timeline={state.timeline} revision={version} onSelect={(t) => setSelection([rowItem(t)])} onClose={() => setUtility(null)} />
      ) : utility === 'dependencies' && subject.feature != null ? (
        <Dependencies timeline={state.timeline} id={subject.feature} onSelect={(t) => setSelection([rowItem(t)])} onShow={(t) => act.dependencies(t)} onClose={() => setUtility(null)} />
      ) : utility && !drawing ? (
        <UtilityPanel key={utility} kind={utility} state={state} selection={selection} onState={setState} onNotice={notify} onClose={() => setUtility(null)} />
      ) : null}
      
    </>
  );
};
