import React from 'react';
import { steady } from '../steady';
import { VariableRows, variableMenu } from '../side/VariableTable';
import { ownVariables, type VariableChange } from '../features/variables';
import type { MenuEntry, ParameterItem } from '../types';

interface VariableStudioProps {
  params: ParameterItem[];
  name: string;
  units: string;
  off: boolean;
  onChange: (c: VariableChange) => Promise<unknown>;
  openMenu: (x: number, y: number, entries: MenuEntry[]) => void;
}

const VariableStudioView: React.FC<VariableStudioProps> = ({ params, name, units, off, onChange, openMenu }) => {
  const list = ownVariables(params);
  return (
    <div className="ss-variables" role="region" aria-label={name}>
      <VariableRows list={list} params={params} units={units} off={off} onChange={onChange} onMenu={(p, x, y) => openMenu(x, y, off ? [] : variableMenu(list, p, (c) => void onChange(c).catch(() => {})))} />
      <p className="ss-panel-note">Insert this studio in the variable table of a Part Studio to use these there. Changes follow when that studio is opened.</p>
    </div>
  );
};
export const VariableStudio = steady(VariableStudioView);
