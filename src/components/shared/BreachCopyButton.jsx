// The copy button on an Alerts row: the alert as a policy-breach report to
// paste into WhatsApp (lib/breachCopy). The place and how long the overspeed
// lasted take a moment to find, so they are asked for as soon as the pointer
// reaches the button; by the click they are usually there.
//
// A browser lets a page copy only straight after a click. When finding the
// details took too long for that, the button says so and the next click
// copies at once.

import { useEffect, useRef, useState } from 'react';
import { breachText, gatherBreach } from '../../lib/breachCopy';
import { copyText } from '../../lib/copyText';

const WORDS = {
  idle: 'Copy as a policy breach report',
  busy: 'Preparing the report…',
  copied: 'Copied',
  again: 'Ready: click again to copy',
  failed: 'Could not copy',
};
const ICON = { idle: 'ti-copy', busy: 'ti-loader-2', copied: 'ti-check', again: 'ti-clipboard', failed: 'ti-alert-triangle' };

export default function BreachCopyButton({ alert }) {
  const [state, setState] = useState('idle');
  const extra = useRef(null);   // Promise of gatherBreach's answer
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const prepare = () => {
    extra.current ??= gatherBreach(alert);
    return extra.current;
  };
  const settle = (next, ms) => {
    setState(next);
    clearTimeout(timer.current);
    if (ms) timer.current = setTimeout(() => setState('idle'), ms);
  };

  const onClick = async (e) => {
    e.stopPropagation();
    if (state === 'busy') return;
    const started = Date.now();
    setState('busy');
    const text = breachText(alert, await prepare());
    const ok = await copyText(text);
    if (ok) settle('copied', 1800);
    // Refused after a long wait: the click no longer counts. The next one will.
    else if (Date.now() - started > 1000) settle('again', 8000);
    else settle('failed', 2600);
  };

  return (
    <button type="button" className={`sp4-ghost-btn alr-copy alr-copy--${state}`}
            onClick={onClick} onPointerEnter={prepare} onFocus={prepare}
            title={WORDS[state]} aria-label={WORDS[state]}>
      <i className={`ti ${ICON[state]}`} aria-hidden="true" />
      {state === 'copied' && <span>Copied</span>}
      {state === 'again' && <span>Copy</span>}
    </button>
  );
}
