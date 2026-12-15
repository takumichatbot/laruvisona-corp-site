// 会社の取り違えを止める（larubot.tokyo 側の 6 回目の返事の 2-6）。
// 書き込みのたびに、画面を描いたときの会社（cid）を一緒に送り、サーバーはトークンの cid と違えば 409 で断る。
// 別のタブで会社を切り替えたあとに、前の会社の画面から書き込むのを止めるため。送る名前は COMPANY_HEADER。
export const COMPANY_HEADER = 'x-laru-cid';

export function companyMismatch(renderedCid: string | null | undefined, tokenCid: string | null | undefined): boolean {
  return !renderedCid || !tokenCid || renderedCid !== tokenCid;
}
