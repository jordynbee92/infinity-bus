// Fetches a newer version of the game, if there is one. Create it as the page starts, so that a
// version which arrives by itself in the background is noticed too.
export function createUpdater(sw, patience = 20000) {
  let arrived = false, had = !!sw?.controller;
  sw?.addEventListener('controllerchange', () => { arrived = had; had = true; });

  const ready = worker => new Promise((ok, no) => {
    const look = () => { if (worker.state === 'activated') ok(); else if (worker.state === 'redundant') no(new Error('download failed')); };
    worker.addEventListener('statechange', look); look();
  });

  async function look() {
    const reg = await sw?.getRegistration();
    if (!reg) return 'new';                       // nothing is kept on this device: a reload gets the latest
    await reg.update();
    const worker = reg.installing || reg.waiting;
    if (worker) { await ready(worker); return 'new'; }
    return arrived ? 'new' : 'same';
  }

  return {
    // 'new': reload to use it. 'same': already the latest. 'offline': could not find out.
    async check() {
      let timer;
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('too slow')), patience); });
      try { return await Promise.race([look(), late]); } catch { return 'offline'; } finally { clearTimeout(timer); }
    },
  };
}
