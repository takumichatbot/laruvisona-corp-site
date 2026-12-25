// 通知を押して開いたときの行き先を、1 回だけ開くための小さな門。2026-12-25
//
// 行き先が来る時機は 3 つある：
//   1. ログインの前（アプリが止まっていて、通知を押して起動した）→ 控えておき、ログインのあとの流れ（afterLogin）が開く
//   2. ログインのあとの流れが走っている途中 → その流れが終わるのを待つ。そこが開いていれば、何もしない。開いていなければ、開く
//   3. ふつうに使っている途中 → すぐ開く
// 2 を分けていなかったとき：通知の知らせが、ログインのあとの流れを「もう 1 本」走らせていた。1 本目が行き先を開いた直後に、
// 2 本目が「行き先は無い」としてホームを開き、ホームが上に出た（Android のエミュレーターで、止まっているアプリを通知から開いたときに出た）
export interface EntryGate<R> {
  /** 行き先を控える（起動のときの ?open= など。いつ開くかは、ログインのあとの流れに任せる） */
  put(route: R): void;
  /** 控えた行き先を取り出す（1 回だけ。無ければ null） */
  take(): R | null;
  /** ログインのあとの流れを走らせる。走っている間に来た行き先は、この流れが終わるのを待つ */
  enter(run: () => Promise<void>): Promise<void>;
  /**
   * 通知から行き先が来た。
   * ready：ログインしているか（していなければ、控えるだけ）。open：ログインのあとの流れを、はじめから走らせる（そこが take で開く）
   */
  arrive(route: R, ready: () => boolean, open: () => Promise<void>): Promise<void>;
  /** 何が起きたかの控え（新しい 40 件。行き先は種類だけ）。手元の確かめで、順番を見るためのもの。画面には出さない・どこへも送らない */
  trace(): string[];
}

export function entryGate<R>(label: (route: R) => string = () => 'route'): EntryGate<R> {
  let pending: R | null = null;
  let running: Promise<void> | null = null;
  let arrivals = 0;
  const log: string[] = [];
  const note = (what: string) => { log.push(what); if (log.length > 40) log.shift(); };
  const settle = async () => { while (running) { const p = running; await p.catch(() => undefined); if (running === p) running = null; } };
  return {
    put(route) { pending = route; note(`put ${label(route)}`); },
    take() { const r = pending; pending = null; note(`take ${r === null ? 'none' : label(r)}`); return r; },
    enter(run) {
      note('enter');
      const p = (async () => { await run(); })();
      running = p;
      const clear = () => { if (running === p) running = null; };
      p.then(() => { note('enter done'); clear(); }, () => { note('enter failed'); clear(); });
      return p;
    },
    async arrive(route, ready, open) {
      pending = route;
      const mine = ++arrivals;
      note(`arrive ${label(route)}${running ? ' (waiting)' : ''}`);
      await settle();                    // 走っている流れがあれば、終わるまで待つ（そこが開くかもしれない）
      if (mine !== arrivals) return note('arrive: newer one came');     // 待っている間に、次の通知が押された：そちらに任せる
      if (pending === null) return note('arrive: already opened');      // 走っていた流れが、もう開いた
      if (!ready()) return note('arrive: not logged in yet');           // まだログインしていない：ログインのあとの流れが開く
      note('arrive: open');
      await open();
    },
    trace: () => [...log],
  };
}
