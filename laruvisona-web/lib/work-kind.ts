/**
 * 作ったものの区分。会社のトップ・/services・/works のどこでも、同じ言い方にする（2026-12-30。オーナーの希望）。
 *   own    自社プロダクト：企画から運用まで当社。サービスの権利も当社
 *   client 受託開発：クライアントが運営するサービス。当社は、頼まれた範囲の開発と運用
 */
export type WorkKind = 'own' | 'client';
export const WORK_KIND: Record<WorkKind, { label: string; role: string; lead: string }> = {
  own: { label: '自社プロダクト', role: '自社プロダクト（企画・開発・運用）', lead: '企画から開発、公開後の運用まで、すべて当社が行っているサービスです。' },
  client: { label: '受託開発', role: '受託開発（クライアントのサービス）', lead: 'クライアントが運営しているサービスです。当社は、開発と公開後の運用を担当しています。' },
};
/** FLASTAL の運営者（flastal.com の表示のとおり）。運営する会社が替わったら、ここを直す */
export const FLASTAL_OPERATOR = 'FLASTAL運営事務局';
