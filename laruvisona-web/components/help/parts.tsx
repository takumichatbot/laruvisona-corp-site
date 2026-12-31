/*
  「使い方」の部品（laruhp.com/help）。2026-12-31
  見た目は、案内のページ（components/laruhp/guide.css）と同じ色・字。写真は tools/guide/shots.mjs が撮る
*/
import Link from 'next/link';
import { ArrowUpRight, CalendarCheck, ChartColumn, CreditCard, FileText, Globe, LayoutTemplate, LifeBuoy, Mail, MessageSquare, MessagesSquare, Pencil, Search, ShoppingBag, Smartphone, Upload, Users, type LucideIcon } from 'lucide-react';
import { appUrl, GuideShell } from '@/components/laruhp/GuideParts';
import { HELP_URL } from '@/lib/help/live';
import SHOTS from '@/lib/help/shots.json';
import { plainStep, type HelpIconName, type HelpTask, type HelpTopic } from '@/lib/help/topics';
import './help.css';

export const HelpShell = ({ children }: { children: React.ReactNode }) => (
  <GuideShell nav={[[HELP_URL, '使い方'], ['https://laruhp.com/plans', '料金'], ['https://laruhp.com/faq', 'よくある質問'], ['https://laruhp.com/contact', 'お問い合わせ']]} cta={{ href: appUrl('/laruHP/dashboard'), name: '管理画面を開く' }}>{children}</GuideShell>
);

/** [[…]] を、画面のボタンの形で出す */
export function HelpText({ text }: { text: string }) {
  return <>{text.split(/(\[\[[^\]]+\]\])/g).map((x, i) => (x.startsWith('[[') ? <b key={i} className="hh-key">{x.slice(2, -2)}</b> : x))}</>;
}
const ICONS: Record<HelpIconName, LucideIcon> = {
  make: LayoutTemplate, edit: Pencil, publish: Upload, domain: Globe, contacts: MessageSquare, booking: CalendarCheck, chat: MessagesSquare, blog: FileText,
  seo: Search, mail: Mail, improve: ChartColumn, shop: ShoppingBag, plan: CreditCard, team: Users, app: Smartphone, trouble: LifeBuoy,
};
export function HelpIcon({ name }: { name: HelpIconName }) { const Icon = ICONS[name]; return <Icon size={21} strokeWidth={1.75} aria-hidden="true" />; }

/** 画面の写真。スマートフォンでは、押す所のまわりだけを大きく写したもの（-s）を出す。押すと、全体を大きく見られる */
function Shot({ name, alt }: { name: string; alt: string }) {
  const size = (SHOTS as Record<string, number[]>)[name] ?? [], [w, h, sw, sh] = size, src = `/images/help/${name}`;
  return (
    <figure>
      <a href={`${src}.webp`} target="_blank" rel="noopener" title="大きく見る">
        <picture>
          {sw && <source media="(max-width:760px)" srcSet={`${src}-s.webp`} width={sw} height={sh} />}
          <img src={`${src}.webp`} width={w} height={h} alt={alt} loading="lazy" decoding="async" />
        </picture>
      </a>
    </figure>
  );
}

export function HelpTaskView({ topic, task }: { topic: HelpTopic; task: HelpTask }) {
  const open = task.open, href = open ? (open.href.startsWith('/') ? appUrl(open.href) : open.href) : '';
  return (
    <section id={task.id} className="hh-task" aria-labelledby={`hh-${task.id}`}>
      <h2 id={`hh-${task.id}`}>{task.title}</h2>
      {task.lead && <p className="hh-lead">{task.lead}</p>}
      <ol>
        {task.steps.map((x, i) => (
          <li key={i} data-one={task.steps.length === 1 ? 1 : 0}>
            <p><HelpText text={x.text} /></p>
            {x.shot && <Shot name={`${topic.slug}/${x.shot}`} alt={`画面の写真：${plainStep(x.text, true)}`} />}
          </li>
        ))}
      </ol>
      {task.notes && <ul className="hh-notes">{task.notes.map((x) => <li key={x}><HelpText text={x} /></li>)}</ul>}
      {(task.app || open) && (
        <div className="hh-go">
          {task.app && <p><Smartphone size={16} aria-hidden="true" /><span><b>アプリでは</b>{task.app.path}</span></p>}
          {open && <Link className="gd-button gd-button-small" href={href}>{open.label}<ArrowUpRight size={15} aria-hidden="true" /></Link>}
        </div>
      )}
    </section>
  );
}

/** 下の締め：分からないときの行き先（電話・チャットの使い方は、larubot.tokyo にあるものへつなぐだけ） */
export const HelpAsk = () => (
  <section className="hh-ask gd-wrap" aria-labelledby="hh-ask">
    <h2 id="hh-ask">見つからないとき</h2>
    <ul>
      <li><a href="https://laruhp.com/contact"><b>お問い合わせ</b><span>どの画面で、何をしたら、どうなったかを送ってください。2 営業日以内にお返事します。</span></a></li>
      <li><a href="https://larubot.tokyo/guide"><b>チャット（LARUbot）の使い方</b><span>Q&A の書き方・人が代わりに答える・LINE とつなぐ</span></a></li>
      <li><a href="https://larubot.tokyo/laru-call/keep-number"><b>電話（LARU CALL）の始め方</b><span>いまの番号のまま、AI が出るようにする</span></a></li>
    </ul>
  </section>
);
