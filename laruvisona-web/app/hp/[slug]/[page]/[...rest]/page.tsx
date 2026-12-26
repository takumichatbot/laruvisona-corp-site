import { notFound } from 'next/navigation';

// お客さまのサイトの、奥の無いページ（/a/b/c など）。会社の「見つかりません」ではなく、そのサイトのもの（app/hp/[slug]/not-found.tsx）を出す
export default function MissingPage() { notFound(); }
