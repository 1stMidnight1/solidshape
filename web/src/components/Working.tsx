import React from 'react';
import { useWorking } from '../work';

/** A bar that moves back and forth while one of these features is being worked on. */
export const Working: React.FC<{ of: number[] }> = ({ of }) => (useWorking(of) == null ? null : <i className="ss-working" role="progressbar" aria-label="Updating" />);
