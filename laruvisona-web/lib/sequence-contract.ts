/** いつ送り始めるか。visit＝予約表の予約が終わった次の日（来店のお礼・次のご案内） */
export type SequenceTrigger = 'contact_form' | 'booking' | 'visit' | 'manual';
export const SEQUENCE_TRIGGERS: Record<SequenceTrigger, string> = {
  contact_form: '問い合わせが届いたとき', booking: '予約が入ったとき', visit: '来店の次の日（朝 10 時ごろ）', manual: '自分で選んだ人に送る',
};
export const isSequenceTrigger = (v: unknown): v is SequenceTrigger => typeof v === 'string' && Object.hasOwn(SEQUENCE_TRIGGERS, v);
export type SequenceStep = { delay: number; subject: string; body: string };
/*
  表（hp_sequences）の trigger には、contact_form・booking・manual しか入らない（DB の決まり）。
  「来店の次の日」は、booking として持ち、最初のメールに after:'visit' の印を付ける
*/
export type StoredStep = SequenceStep & { after?: string };
export const toStored = (trigger: SequenceTrigger, steps: SequenceStep[]): { trigger: string; steps: StoredStep[] } =>
  ({ trigger: trigger === 'visit' ? 'booking' : trigger, steps: steps.map((x, i) => ({ delay: x.delay, subject: x.subject, body: x.body, ...(trigger === 'visit' && i === 0 ? { after: 'visit' } : {}) })) });
export function fromStored<T extends { trigger: string; steps: StoredStep[] | null }>(row: T): Omit<T, 'trigger' | 'steps'> & { trigger: SequenceTrigger; steps: SequenceStep[] } {
  const steps = Array.isArray(row.steps) ? row.steps : [];
  return { ...row, trigger: row.trigger === 'booking' && steps[0]?.after === 'visit' ? 'visit' : row.trigger as SequenceTrigger, steps: steps.map((x) => ({ delay: x.delay, subject: x.subject, body: x.body })) };
}
export type SequenceRecord = {
  id: string;
  name: string;
  trigger: SequenceTrigger;
  steps: SequenceStep[];
  active: boolean;
  enrolledCount: number;
  /** 送信済みの通数と、最後に送った時刻。配信されているかを画面で確かめられるようにする。 */
  sentCount: number;
  lastSentAt: string | null;
  createdAt: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function stringValue(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw Error(`${label}を確認してください`);
  const result = value.trim();
  if (!result || result.length > max) throw Error(`${label}を確認してください`);
  return result;
}

export function sequenceSiteId(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw Error('サイトを確認してください');
  return value;
}

export function sequenceId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) throw Error('自動メールを確認してください');
  return value;
}

export function parseSequenceSteps(value: unknown): SequenceStep[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) throw Error('送るメールを確認してください');
  return value.map((step, index) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) throw Error('送るメールを確認してください');
    const item = step as Record<string, unknown>;
    const delay = Number(item.delay);
    if (!Number.isInteger(delay) || delay < 0 || delay > 24 * 365 || (index === 0 && delay !== 0)) {
      throw Error(index === 0 ? '1 通めは、すぐに送る形にしてください' : '送信間隔を確認してください');
    }
    return {
      delay,
      subject: stringValue(item.subject, `メール${index + 1}の件名`, 200),
      body: stringValue(item.body, `メール${index + 1}の本文`, 50_000),
    };
  });
}

export function parseSequenceCreate(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('入力を確認してください');
  const item = value as Record<string, unknown>;
  const trigger = item.trigger ?? 'contact_form';
  if (!isSequenceTrigger(trigger)) throw Error('いつ送り始めるかを確認してください');
  return {
    siteId: sequenceSiteId(item.siteId),
    id: globalThis.crypto.randomUUID(),
    name: stringValue(item.name, '名前', 100),
    trigger,
    steps: parseSequenceSteps(item.steps),
  };
}

export function parseSequencePatch(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('入力を確認してください');
  const item = value as Record<string, unknown>;
  const allowed = new Set(['name', 'trigger', 'steps', 'active']);
  if (Object.keys(item).some(key => !allowed.has(key)) || Object.keys(item).length === 0) throw Error('変更内容を確認してください');
  const result: { name?: string; trigger?: SequenceTrigger; steps?: SequenceStep[]; active?: boolean } = {};
  if ('name' in item) result.name = stringValue(item.name, '名前', 100);
  if ('trigger' in item) {
    if (!isSequenceTrigger(item.trigger)) throw Error('いつ送り始めるかを確認してください');
    result.trigger = item.trigger;
  }
  if ('steps' in item) result.steps = parseSequenceSteps(item.steps);
  if ('active' in item) {
    if (typeof item.active !== 'boolean') throw Error('有効状態を確認してください');
    result.active = item.active;
  }
  return result;
}

/** 文の中の {{name}} を、お客さまのお名前に（お名前の無い方には「お客様」。前は「お客様様」になっていた） */
export const fillSequence = (template: string, name: string | null | undefined): string => {
  const who = (name ?? '').replace(/\s+/g, ' ').trim();
  return template.replace(/\{\{\s*name\s*\}\}(\s?様)?/g, (_, sama?: string) => (who ? `${who}${sama ?? ''}` : 'お客様'));
};

/* ── よく使う形（新しく作るときの、はじめの文）── */
export type SequenceTemplate = { trigger: SequenceTrigger; name: string; hint: string; steps: SequenceStep[] };
/** reserve：予約のページ・review：Google の口コミを書くページ（どちらも、無ければ文に入れない） */
export function sequenceTemplates(o: { shop: string; reserve?: string; review?: string }): SequenceTemplate[] {
  const p = (...lines: Array<string | false | undefined>) => lines.filter((x): x is string => typeof x === 'string').join('\n');
  return [
    { trigger: 'visit', name: '来店のお礼と、次のご案内', hint: '予約した方へ、来店の次の日にお礼を送ります。45 日たっても次の予約が無い方には、ご案内も送ります', steps: [
      { delay: 0, subject: 'ご来店ありがとうございました', body: p('{{name}}様', '', `昨日は、${o.shop}へお越しいただき、ありがとうございました。`, 'その後、気になる所はございませんか。何かありましたら、お店までご連絡ください。', !!o.review && '', !!o.review && 'よろしければ、感想をお聞かせください。', !!o.review && o.review) },
      { delay: 45 * 24, subject: 'その後、いかがですか', body: p('{{name}}様', '', `${o.shop}です。先日は、お越しいただきありがとうございました。`, 'そろそろ、次のご予約はいかがでしょうか。', !!o.reserve && '', !!o.reserve && '空いている時間は、こちらからご覧いただけます。', !!o.reserve && o.reserve) },
    ] },
    { trigger: 'booking', name: '予約した方へのご案内', hint: '予約が入ったら、すぐに送ります。確認のメールは別に届くので、行き方や持ち物など、来る前に知っておいてほしいことを書きます', steps: [
      { delay: 0, subject: 'ご来店の前に', body: p('{{name}}様', '', 'ご予約、ありがとうございます。', '当日は、ご予約の時間の 5 分ほど前にお越しください。', '遅れそうなときや、道に迷われたときは、お店までご連絡ください。', '', 'お会いできるのを、楽しみにしております。') },
    ] },
    { trigger: 'contact_form', name: '問い合わせのお礼', hint: '問い合わせが届いたら、すぐにお礼を送ります。3 日後に、その後の様子もうかがいます', steps: [
      { delay: 0, subject: 'お問い合わせありがとうございます', body: p('{{name}}様', '', 'この度はお問い合わせいただき、ありがとうございます。', '内容を確認の上、担当者よりご連絡いたします。') },
      { delay: 72, subject: 'その後いかがでしょうか', body: p('{{name}}様', '', '先日はお問い合わせいただき、ありがとうございました。', 'ご不明な点やご希望がございましたら、お気軽にご連絡ください。') },
    ] },
  ];
}

export async function readSequenceBody(req: Request, maxBytes = 1_100_000): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length')) > maxBytes) throw Error('入力が長すぎます');
  const text = await req.text();
  if (Buffer.byteLength(text) > maxBytes) throw Error('入力が長すぎます');
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('入力を確認してください');
  return value as Record<string, unknown>;
}
