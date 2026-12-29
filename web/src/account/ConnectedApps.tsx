import React, { useState } from 'react';
import { Line } from '../components/Line';
import { account, type SignIn } from '../session';
import { LinkBox } from './LinkBox';
import { when } from './when';

/** Apps that work in one's documents through the MCP server, such as Claude Code. */
export const ConnectedApps: React.FC<{ apps: SignIn[]; onChange: () => void; onError: (e: unknown) => void }> = ({ apps, onChange, onError }) => {
  const [name, setName] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const url = `${window.location.origin}/mcp`;
  const connect = (e: React.FormEvent) => {
    e.preventDefault();
    if (name?.trim()) account.connect(name.trim()).then((t) => (setToken(t), setName(null), onChange()), onError);
  };
  return (
    <>
      <h3>Connected apps</h3>
      <Line label="AI assistants" note="Let Claude Code and other MCP apps work in your documents.">
        <button type="button" className="ss-secondary-btn" onClick={() => (setToken(null), setName(name == null && !token ? '' : null))}>
          {token ? 'Done' : name == null ? 'Connect app…' : 'Cancel'}
        </button>
      </Line>
      {name != null ? (
        <form className="ss-password" onSubmit={connect}>
          <label>
            App name
            <input type="text" className="ss-input" autoFocus maxLength={40} placeholder="Claude Code" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div>
            <button type="submit" className="ss-primary-btn" disabled={!name.trim()}>
              Connect
            </button>
          </div>
        </form>
      ) : null}
      {token ? (
        <>
          <LinkBox what="command" link={`claude mcp add --transport http --scope user solidshape ${url} --header "Authorization: Bearer ${token}"`} note="Claude Code: run this command in a terminal." />
          <LinkBox what="address" link={url} note="Other apps: add a remote MCP server with this address." />
          <LinkBox what="token" link={token} note="Bearer token for this app. It’s shown only once. Anyone who has it can edit your documents." />
        </>
      ) : null}
      {apps.map((a) => (
        <Line key={a.id} label={a.device} note={`Last active: ${when(a.seen)}`}>
          <button type="button" className="ss-secondary-btn" onClick={() => account.signOutDevice(a.id).then(onChange, onError)}>
            Disconnect
          </button>
        </Line>
      ))}
    </>
  );
};
