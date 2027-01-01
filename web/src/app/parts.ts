import type React from 'react';
import type { Present } from '../present';
import type { VersionForm } from '../components/HistoryPanel';
import type { ConstraintTool } from '../toolbars';
import type { Section } from '../components/Analysis';
import type { SettingsTab } from '../components/Settings';
import type { Session } from '../features/dialog';
import type { useFeature } from '../features/useFeature';
import type { AppState, BodySnapshot, DialogKind, InstanceItem, JointItem, MenuEntry, SelectionItem, SketchTool, TimelineItem, Look, AssemblyState, DrawingState } from '../types';
import type { ViewportHandle } from '../viewer/Viewport';
import type { CameraRig } from '../viewer/rig';
import type { SketchTools } from '../viewer/SketchTools';
import type { SceneTheme } from '../viewer/scene';
import type { SideKind } from '../side/SideDock';
import type { Coloring } from '../side/Appearances';

export type Setter<T> = React.Dispatch<React.SetStateAction<T>>;
export interface Notice {
  text: string;
  error: boolean;
  action?: { label: string; run: () => void };
  at?: string;
}
export interface Popup {
  kind: 'tools' | 'settings' | 'tabs';
  x: number;
  y: number;
  tab?: SettingsTab;
}
export interface Menu {
  x: number;
  y: number;
  entries: MenuEntry[];
}

/** What the parts of the window share: the state of the document and of the window, and what changes them. */
export interface AppParts {
  feature: ReturnType<typeof useFeature>;
  state: AppState;
  setSelection: Setter<SelectionItem[]>;
  version: string;
  sketch: SketchTools;
  waiting: string | null;
  moving: boolean;
  createSketch: (on: SelectionItem) => Promise<void>;
  session: Session | null;
  utility: DialogKind | null;
  setSection: Setter<Section>;
  /** The panel that stands at the right. */
  side: SideKind | null;
  setSide: Setter<SideKind | null>;
  /** Sizes are being chosen for the configurations, of this feature once one was clicked. */
  configuring: { feature: number | null } | null;
  setConfiguring: Setter<{ feature: number | null } | null>;
  /** The appearance editor is open. */
  coloring: Coloring | null;
  setColoring: Setter<Coloring | null>;
  /** Opens it once what else is open is finished. */
  startColoring: (c: Coloring) => Promise<void>;
  keepColoring: () => void;
  /** The variable under the cursor. */
  lit: string | null;
  inSketch: boolean;
  tool: SketchTool;
  /** The feature that is being worked on while the feature list, which shows it, is closed. */
  updating: string | null;
  instanceOf: (body: string | undefined) => InstanceItem | undefined;
  selection: SelectionItem[];
  constraint: ConstraintTool | null;
  assembly: AssemblyState | null;
  setTool: Setter<SketchTool>;
  setConstraint: Setter<ConstraintTool | null>;
  section: Section;
  place: 'part-studio' | 'assembly' | 'variable-studio' | 'drawing';
  rig: CameraRig;
  resetDialogs: () => void;
  setState: (next: AppState) => void;
  fail: (e: unknown) => void;
  notify: (text: string, error?: boolean, ms?: number) => void;
  setNotice: Setter<Notice | null>;
  view: React.RefObject<ViewportHandle | null>;
  setPopup: Setter<Popup | null>;
  opening: boolean;
  drawing: DrawingState | null;
  menu: Menu | null;
  popup: Popup | null;
  searching: boolean;
  inDrawing: React.RefObject<((id: string) => boolean) | null>;
  open: (kind: DialogKind, chosen?: SelectionItem[], preset?: Record<string, unknown>) => Promise<void>;
  chooseTool: (t: SketchTool) => void;
  pickedInstances: () => InstanceItem[];
  pickedJoints: () => JointItem[];
  setRenaming: Setter<string | null>;
  editJoint: (j: JointItem) => void;
  setUtility: Setter<DialogKind | null>;
  setMenu: Setter<Menu | null>;
  setSearching: Setter<boolean>;
  others: SelectionItem[] | null;
  setOthers: Setter<SelectionItem[] | null>;
  setWaiting: Setter<string | null>;
  sectionWas: React.RefObject<Section>;
  run: (command: string, params?: Record<string, unknown>, gesture?: string) => Promise<{ result: Record<string, any>; state: AppState }>;
  chooseFile: (kind: 'drawing' | 'image') => void;
  setShowConstraints: Setter<boolean>;
  setShowExpressions: Setter<boolean>;
  setEndAt: Setter<number>;
  setInspector: Setter<'profile' | 'constraints' | null>;
  setMaking: Setter<boolean>;
  setPast: Setter<boolean>;
  viewing: { id: number; name: string; t: number } | null | undefined;
  setVersionForm: Setter<VersionForm | null>;
  setExporting: Setter<string[] | null>;
  selected: React.RefObject<SelectionItem[]>;
  setLeftClosed: Setter<boolean>;
  edit: (t: TimelineItem) => Promise<void>;
  setLook: Setter<Look>;
  setPerspective: Setter<boolean>;
  keys: React.RefObject<(e: KeyboardEvent) => void>;
  held: React.RefObject<Array<KeyboardEvent | MouseEvent> | null>;
  holdKeys: <T>(job: () => Promise<T>) => Promise<T>;
  setConstruction: Setter<boolean>;
  meta: (payload: Record<string, unknown>) => Promise<void>;
  theme: SceneTheme;
  setSubject: Setter<{ bodies: string[]; feature: number | null }>;
  setDrawingOf: Setter<{ key: string | null; part?: string } | null>;
  setDescribing: Setter<string | null>;
  finishSketch: () => Promise<AppState>;
  setFinal: Setter<boolean>;
  inspector: 'profile' | 'constraints' | null;
  final: boolean;
  setFinished: Setter<BodySnapshot[] | null>;
  moved: BodySnapshot[] | null;
  finished: BodySnapshot[] | null;
  past: boolean;
  openMenu: (x: number, y: number, entries: MenuEntry[]) => void;
  watched: TimelineItem | null;
  who: string;
  isMe: (list: Present[]) => boolean;
  drawers: Present[];
  join: () => void;
  notice: Notice | null;
  subject: { bodies: string[]; feature: number | null };
  previewMove: (command: string, params: Record<string, unknown>) => void;
  commitMove: (command: string, params: Record<string, unknown>) => Promise<void>;
  drawingOf: { key: string | null; part?: string } | null;
  exporting: string[] | null;
  describing: string | null;
  versionForm: VersionForm | null;
  sharing: boolean;
  setSharing: Setter<boolean>;
  making: boolean;
}
