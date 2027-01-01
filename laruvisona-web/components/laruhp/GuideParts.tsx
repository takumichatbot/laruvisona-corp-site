import PublicFooter from './PublicFooter';
import PublicHeader from './PublicHeader';
import { LARUHP_APP_ORIGIN } from '@/lib/laruhp-host';
import './guide.css';

/*
  案内のページ（laruhp.com/affiliate・/partner）と、使い方（/help）の入れもの。上の帯と下の一覧は、ほかの公開ページと同じ（2027-01-02）。
  はじめの段は、帯の下まで濃い色を敷く（帯は、その上に重なる）
*/
export const appUrl = (path: string) => `${LARUHP_APP_ORIGIN}${path}`;
/** 登録してから、その画面へ（もう登録している人は、登録の画面からログインへ行ける） */
export const signupTo = (path: string) => appUrl(`/laruHP/auth/signup?redirectTo=${encodeURIComponent(path)}`);

export function GuideShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="gd hv-page">
      <div className="lv-experience hv-top hv-over"><PublicHeader /></div>
      <main>{children}</main>
      <PublicFooter />
    </div>
  );
}

/** よくある質問。答えは、文か、リンクの入った文 */
export type GuideQa = { q: string; a: React.ReactNode; /** 構造化データに入れる文（リンクの無い形） */ text: string };
export const GuideFaq = ({ title, items }: { title: React.ReactNode; items: readonly GuideQa[] }) => (
  <section className="gd-faq gd-wrap" aria-labelledby="gd-faq">
    <h2 id="gd-faq">{title}</h2>
    <div>{items.map((x) => <details key={x.q}><summary>{x.q}</summary><div className="gd-answer">{x.a}</div></details>)}</div>
  </section>
);
export const guideFaqLd = (items: readonly GuideQa[]) => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.text } })) });
