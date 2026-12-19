// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

// Happy DOM 18 held the delivery callback only through a WeakRef. A collection
// between game-ready and a mode change could silently drop the host update.
// Force that boundary in a child so the suite needs no global GC flags.
it('delivers a host mode change after garbage collection', () => {
  const script = `
    import { Window } from 'happy-dom';
    const window = new Window();
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const changes = [];
    const observer = new window.MutationObserver(records => {
      for (const record of records) changes.push(host.getAttribute(record.attributeName));
    });
    observer.observe(host, { attributes: true });
    // WeakRef targets survive the job in which they were created.
    await new Promise(resolve => setImmediate(resolve));
    global.gc();
    host.setAttribute('mode', 'midnight');
    await new Promise(resolve => setTimeout(resolve, 20));
    observer.disconnect();
    await window.happyDOM.close();
    console.log(JSON.stringify(changes));
  `;
  const output = execFileSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
  expect(JSON.parse(output)).toEqual(['midnight']);
});
