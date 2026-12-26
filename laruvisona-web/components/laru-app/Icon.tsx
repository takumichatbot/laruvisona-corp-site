import type { ReactNode } from 'react';

/** 電話・チャット・HP・SEO の絵（アプリの下のタブと同じ形） */
const D: Record<'call' | 'chat' | 'hp' | 'seo', ReactNode> = {
  call: <path d="M6.6 3.8 9 3.300l1.600 3.900-1.900 1.500a11 11 0 0 0 5.600 5.600l1.500-1.900 3.900 1.600-.5 2.400a2.400 2.400 0 0 1-2.500 1.900A14.400 14.400 0 0 1 4.700 6.300 2.400 2.400 0 0 1 6.600 3.800Z" />,
  chat: <path d="M12 4.200c4.700 0 8.300 3.100 8.300 7.100s-3.600 7.100-8.300 7.100c-1 0-1.900-.1-2.800-.4L4.900 19.800l.9-3.600a6.700 6.700 0 0 1-2.100-4.900c0-4 3.600-7.100 8.300-7.100Z" />,
  hp: <><rect x="3.800" y="5" width="16.400" height="14" rx="2.600" /><path d="M3.800 9.400h16.400" /></>,
  seo: <path d="m4 16.600 5.200-5.400 3.700 3.500L20 7.400M15 7.200h5.200v5.200" />,
};
export default function Icon({ name }: { name: keyof typeof D }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{D[name]}</svg>;
}

/** 白い地の上の、ガラスのしずく（サービスの印）。色は、置く所の --c・--s・--g */
export function Bead({ name }: { name: keyof typeof D }) {
  return <span className="la-bead" aria-hidden="true"><Icon name={name} /></span>;
}
