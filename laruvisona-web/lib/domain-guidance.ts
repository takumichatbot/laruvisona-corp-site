const HTTPS_URL = /^https:\/\/[^\s]+$/i;

function externalUrl(value: string | undefined, fallback: string): string {
  const candidate = value?.trim();
  return candidate && HTTPS_URL.test(candidate) ? candidate : fallback;
}

function registrar(
  id: string,
  name: string,
  configuredUrl: string | undefined,
  standardUrl: string,
) {
  const url = externalUrl(configuredUrl, standardUrl);
  return { id, name, url, sponsored: url !== standardUrl };
}

/**
 * 明日の提携申請までは各社の通常URLを使う。
 * 提携後は環境変数だけを差し替えれば、画面や手順を変えずに紹介URLへ移行できる。
 */
export const DOMAIN_REGISTRARS = [
  registrar('muumuu', 'ムームードメイン', process.env.NEXT_PUBLIC_MUUMUU_DOMAIN_URL, 'https://muumuu-domain.com/'),
  registrar('onamae', 'お名前.com', process.env.NEXT_PUBLIC_ONAMAE_DOMAIN_URL, 'https://www.onamae.com/'),
] as const;

export const HAS_SPONSORED_DOMAIN_LINK = DOMAIN_REGISTRARS.some(item => item.sponsored);

export const DOMAIN_BILLING_NOTE =
  'ドメインを買う費用と、毎年の更新の費用は、LARU HPの月額料金に含まれません。ドメインの会社へ、別にお支払いください。';

export const DOMAIN_OWNERSHIP_NOTE =
  'ドメインは、ご自分かお店の名義で買ってください。更新のお知らせが届くメールアドレスを登録しておくと、切れる前に気づけます。';
