import { MORE_INDUSTRIES } from './industry-more';

/**
 * 業種 → schema.org の型。
 *
 * 「業種別の構造化データが自動で入る」と売っているのに、実際に業種別に
 * なっていたのは5業種だけで、残り10業種は汎用の LocalBusiness に落ちていた。
 * 業種の一覧（lib/laruhp-facts.ts の INDUSTRIES）と、この表は必ず揃える。
 *
 * 迷ったら、より広い型にする。存在しない型名を書くと、構造化データ全体が
 * 読まれなくなる（誤った型 > 汎用型 ではない）。
 */
export const INDUSTRY_SCHEMA_TYPE: Record<string, string> = {
  restaurant: 'Restaurant',
  beauty: 'BeautySalon',
  clinic: 'MedicalClinic',
  construction: 'HomeAndConstructionBusiness',
  retail: 'Store',
  dental: 'Dentist',
  legal: 'LegalService',
  education: 'EducationalOrganization',
  fitness: 'ExerciseGym',
  photo: 'ProfessionalService',
  pet: 'HealthAndBeautyBusiness',
  realestate: 'RealEstateAgent',
  hotel: 'Hotel',
  wedding: 'EventVenue',
  accounting: 'AccountingService',
  // 2026-12-30 に足した業種（lib/industry-more.ts）。合う型が無い業種は、いちばん広い LocalBusiness
  ...Object.fromEntries(Object.entries(MORE_INDUSTRIES).map(([id, m]) => [id, m.schema])),
};

export function schemaTypeFor(industry?: string | null): string {
  if (!industry) return 'LocalBusiness';
  return INDUSTRY_SCHEMA_TYPE[industry] || 'LocalBusiness';
}

/**
 * SEO設定の「業種」の選び先（Web とアプリで同じ）。値は、schema.org にある型だけ。
 *
 * 2026-12-23まで、選び先に schema.org に無い名前（FitnessCenter・SpaOrBeautyBusiness・WeddingVenue・PhotographyBusiness）が
 * 混ざっていた。選んだ店の構造化データは、Google が型を読めない状態だった。保存してある分は、出すときに正しい型へ読み替える（schemaTypeOf）。
 * 型の一覧：https://schema.org/LocalBusiness
 */
export const SCHEMA_TYPE_GROUPS: Array<{ label: string; types: Array<{ value: string; label: string }> }> = [
  { label: '飲食・宿泊・旅行', types: [
    { value: 'Restaurant', label: '飲食店' }, { value: 'CafeOrCoffeeShop', label: 'カフェ・喫茶店' }, { value: 'Bakery', label: 'パン・お菓子の店' }, { value: 'BarOrPub', label: '居酒屋・バー' },
    { value: 'Hotel', label: 'ホテル・旅館' }, { value: 'LodgingBusiness', label: '民宿・貸別荘などの宿' }, { value: 'TravelAgency', label: '旅行・観光・体験' },
  ] },
  { label: '美容・健康', types: [
    { value: 'HairSalon', label: '美容室・理容室' }, { value: 'BeautySalon', label: 'エステ・まつげなどのサロン' }, { value: 'NailSalon', label: 'ネイルサロン' }, { value: 'DaySpa', label: 'スパ・マッサージ' },
    { value: 'ExerciseGym', label: 'ジム・フィットネス' }, { value: 'HealthAndBeautyBusiness', label: 'そのほかの美容・健康' },
  ] },
  { label: '医療', types: [
    { value: 'MedicalClinic', label: 'クリニック・医院' }, { value: 'Dentist', label: '歯科' }, { value: 'MedicalBusiness', label: 'そのほかの医療・治療院' },
  ] },
  { label: '専門の仕事', types: [
    { value: 'LegalService', label: '法律・行政の手続き' }, { value: 'AccountingService', label: '税理士・会計' }, { value: 'RealEstateAgent', label: '不動産' },
    { value: 'HomeAndConstructionBusiness', label: '建設・工務店・リフォーム' }, { value: 'ProfessionalService', label: 'IT・デザイン・写真館などの専門の仕事' }, { value: 'InsuranceAgency', label: '保険・お金の相談' }, { value: 'EmploymentAgency', label: '人材・採用' }, { value: 'MovingCompany', label: '運送・引越し' },
  ] },
  { label: 'お店', types: [
    { value: 'Store', label: '小売店' }, { value: 'ClothingStore', label: '洋服・身につける物の店' }, { value: 'PetStore', label: 'ペットの店・ペットサロン' }, { value: 'Florist', label: '花屋' },
  ] },
  { label: 'そのほか', types: [
    { value: 'EducationalOrganization', label: 'スクール・教室' }, { value: 'ChildCare', label: '保育園・こどもの預かり' }, { value: 'AutoRepair', label: '車の整備・修理' }, { value: 'EventVenue', label: '結婚式場・催しの会場' }, { value: 'LocalBusiness', label: 'そのほかのお店・会社' },
  ] },
];
export const SCHEMA_TYPES: Array<{ value: string; label: string }> = SCHEMA_TYPE_GROUPS.flatMap((g) => g.types);
/** schema.org に無い名前で保存してあるもの → 正しい型 */
const WRONG_NAME: Record<string, string> = { FitnessCenter: 'ExerciseGym', SpaOrBeautyBusiness: 'DaySpa', WeddingVenue: 'EventVenue', PhotographyBusiness: 'ProfessionalService' };
/** 保存してある型を、使える型にする。無い・知らない型のときは、サイトの業種から決める */
export function schemaTypeOf(type: unknown, industry?: string | null): string {
  const t = typeof type === 'string' ? WRONG_NAME[type] ?? type : '';
  return SCHEMA_TYPES.some((x) => x.value === t) ? t : schemaTypeFor(industry);
}
