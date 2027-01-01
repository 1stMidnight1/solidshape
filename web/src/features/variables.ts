import { readable } from '../wording';
import type { ParameterItem } from '../types';

/** Sizes the engine names itself (d1, d2…) belong to sketches and features, not to a table. */
export const ownVariables = (params: ParameterItem[]) => params.filter((p) => !p.source || p.source === 'user');

/** What an expression comes to, in its own unit. */
export function resultOf(p: ParameterItem): string {
  if (p.error) return readable(p.error);
  if (p.unit === 'text') return p.expression;
  const v = p.display_value ?? p.value;
  return v == null ? '' : `${Number(v.toFixed(4))}${p.unit ? ` ${p.unit}` : ''}`;
}

export interface VariableChange {
  action: 'add' | 'change' | 'delete' | 'move';
  name: string;
  expression?: string;
  new_name?: string;
  comment?: string;
  /** '' is a plain number, 'text' a text. */
  unit?: string;
  before?: string;
  after?: string;
}
