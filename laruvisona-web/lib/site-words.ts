/*
  訳したページ（?lang=en・zh・ko）で、LARU HP の部品が出す言葉。2026-12-27

  多言語翻訳は、公開中の HTML に出ている文だけを差し替えていた（translate-apply.ts）。そのため、
  ・欄の中の見本（placeholder）・読み上げの名前（aria-label）
  ・押したあとに出る言葉（「送信中...」「送信が完了しました。」・断りの文）
  ・あとから読み込むもの（予約の空き・商品・ポップアップ）と、予約・ショップのページ
  が日本語のまま残り、外国のお客さまは、送れたのかどうかも分からなかった。

  ここに、部品の決まった言葉の訳を持つ（AI には頼まない＝お金も時間もかからず、いつも同じ言葉になる）。
  お店が自分で書いた言葉（ボタンの文字・商品の名前・予約のメニュー・ポップアップ）は、保存してある翻訳の対応表から引く。
  日本語のページ（?lang= の無いページ）では、何もしない。
*/
import { htmlTexts, normText, translationFor } from './translate-apply';
import { isWordLang, type SiteWords, type WordLang } from './site-words-run';
export { translateWord, type SiteWords } from './site-words-run';


type Row = [ja: string, en: string, zh: string, ko: string];

/** 決まった言葉。先頭が @ のものは、読み上げの名前・欄の見本（属性）だけに使う（同じ言葉でも、画面の文とは訳が違うとき） */
const WORDS: Row[] = [
  /* どのページにもあるもの */
  ['閉じる', 'Close', '关闭', '닫기'],
  ['@メニュー', 'Menu', '菜单', '메뉴'],
  ['@フッター', 'Footer', '页脚', '푸터'],
  ['@確認', 'Confirmation', '确认', '확인'],
  ['画像ビューア', 'Image viewer', '图片查看器', '이미지 보기'],
  ['前の画像', 'Previous image', '上一张', '이전 이미지'],
  ['次の画像', 'Next image', '下一张', '다음 이미지'],
  ['拡大画像', 'Enlarged image', '放大图片', '확대 이미지'],
  ['停止', 'Pause', '暂停', '일시정지'],
  /* スマホの下に出すボタン（lib/quick-bar.ts）。「お問い合わせ」は、サイトの中の訳とそろえるので、ここには書かない */
  ['@すぐに使えるボタン', 'Quick actions', '快捷按钮', '바로가기 버튼'],
  ['電話する', 'Call', '致电', '전화하기'],
  ['予約する', 'Book', '预约', '예약하기'],
  ['地図', 'Map', '地图', '지도'],
  ['再生', 'Play', '播放', '재생'],
  ['背景の動きを止める', 'Pause the background', '暂停背景动画', '배경 움직임 멈추기'],
  ['背景の動きを再生する', 'Play the background', '播放背景动画', '배경 움직임 재생'],
  ['スライドを止める', 'Pause the slideshow', '暂停轮播', '슬라이드 멈추기'],
  ['スライドを動かす', 'Play the slideshow', '播放轮播', '슬라이드 재생'],
  ['前へ', 'Previous', '上一个', '이전'],
  ['次へ', 'Next', '下一个', '다음'],
  ['動画', 'Video', '视频', '동영상'],
  ['ビフォー', 'Before', '改造前', '전'],
  ['アフター', 'After', '改造后', '후'],
  ['ビフォーとアフターを見比べる', 'Compare before and after', '对比前后', '전후 비교하기'],
  ['のトップへ', ' home', ' 首页', ' 홈으로'],
  ['読み込み中...', 'Loading…', '加载中…', '불러오는 중…'],
  ['通信できませんでした', 'Could not connect. Please try again.', '无法连接，请重试。', '연결할 수 없습니다. 다시 시도해 주세요.'],
  ['通信できませんでした。もう一度お試しください。', 'Could not connect. Please try again.', '无法连接，请重试。', '연결할 수 없습니다. 다시 시도해 주세요.'],
  ['ネットワークエラーが発生しました', 'Could not connect. Please try again.', '无法连接，请重试。', '연결할 수 없습니다. 다시 시도해 주세요.'],

  /* Cookie のお知らせ */
  ['Cookie のお知らせ', 'Cookie notice', 'Cookie 提示', '쿠키 안내'],
  ['拒否', 'Decline', '拒绝', '거부'],
  ['同意する', 'Accept', '同意', '동의'],
  ['Google アナリティクス', 'Google Analytics', 'Google Analytics', 'Google 애널리틱스'],
  ['Google アナリティクス・Microsoft Clarity', 'Google Analytics, Microsoft Clarity', 'Google Analytics、Microsoft Clarity', 'Google 애널리틱스, Microsoft Clarity'],
  ['プライバシーポリシー', 'Privacy policy', '隐私政策', '개인정보 처리방침'],

  /* 問い合わせ・申し込みのフォーム */
  ['お名前', 'Name', '姓名', '이름'],
  ['お名前 *', 'Name *', '姓名 *', '이름 *'],
  ['山田 花子', 'Jane Smith', '王小明', '홍길동'],
  ['会社名', 'Company', '公司名称', '회사명'],
  ['会社名・屋号', 'Company or business name', '公司或店铺名称', '회사명 또는 상호'],
  ['電話番号', 'Phone number', '电话号码', '전화번호'],
  ['メールアドレス', 'Email address', '电子邮箱', '이메일 주소'],
  ['メールアドレス *', 'Email address *', '电子邮箱 *', '이메일 주소 *'],
  ['メッセージ', 'Message', '留言', '메시지'],
  ['メッセージ *', 'Message *', '留言 *', '메시지 *'],
  ['ご相談の内容をお書きください', 'How can we help you?', '请填写咨询内容', '문의 내용을 적어 주세요'],
  ['希望日', 'Preferred date', '希望日期', '희망 날짜'],
  ['希望の時間', 'Preferred time', '希望时间', '희망 시간'],
  ['希望日時', 'Preferred date and time', '希望的日期和时间', '희망 일시'],
  ['例：14時ごろ', 'e.g. around 2 pm', '例：下午2点左右', '예: 오후 2시경'],
  ['フォームステップ', 'Steps', '步骤', '단계'],
  ['送信する', 'Send', '发送', '보내기'],
  ['送信中...', 'Sending…', '正在发送…', '보내는 중…'],
  ['お名前・メールアドレス・お問い合わせ内容をご入力ください。', 'Please enter your name, email address and message.', '请填写姓名、电子邮箱和咨询内容。', '이름, 이메일 주소, 문의 내용을 입력해 주세요.'],
  ['お名前とメールアドレスをご入力ください。', 'Please enter your name and email address.', '请填写姓名和电子邮箱。', '이름과 이메일 주소를 입력해 주세요.'],
  ['お名前とメールアドレスを入力してください', 'Please enter your name and email address.', '请填写姓名和电子邮箱。', '이름과 이메일 주소를 입력해 주세요.'],
  ['送信が完了しました。2営業日以内にご連絡いたします。', 'Your message has been sent. We will reply within 2 business days.', '已发送。我们将在2个工作日内与您联系。', '전송되었습니다. 영업일 기준 2일 이내에 연락드리겠습니다.'],
  ['予約リクエストを受け付けました。折り返しご連絡します。', 'We have received your booking request and will contact you to confirm.', '已收到您的预约申请，我们会与您联系确认。', '예약 요청을 접수했습니다. 확인 후 연락드리겠습니다.'],
  ['内容を読む', 'Read the details', '查看内容', '내용 보기'],
  ['入力してください。', 'Please fill in this field.', '请填写此项。', '입력해 주세요.'],
  ['選んでください', 'Please select', '请选择', '선택해 주세요'],
  ['選んでください。', 'Please select an option.', '请选择。', '선택해 주세요.'],
  ['確かめて、印を付けてください。', 'Please read and tick the box.', '请确认后勾选。', '확인 후 체크해 주세요.'],
  ['メールアドレスの形を確かめてください。', 'Please check the email address.', '请检查电子邮箱格式。', '이메일 주소 형식을 확인해 주세요.'],
  ['入力していない所か、直す所があります。', 'Some fields are missing or need correction.', '有未填写或需要修改的项目。', '입력하지 않았거나 고쳐야 할 항목이 있습니다.'],
  ['送信に失敗しました。', 'Could not send. Please try again.', '发送失败，请重试。', '전송하지 못했습니다. 다시 시도해 주세요.'],
  ['送信に失敗しました。再度お試しください。', 'Could not send. Please try again.', '发送失败，请重试。', '전송하지 못했습니다. 다시 시도해 주세요.'],
  ['送信に失敗しました。時間をおいて、もう一度お試しください。', 'Could not send. Please try again later.', '发送失败，请稍后重试。', '전송하지 못했습니다. 잠시 후 다시 시도해 주세요.'],
  ['送信に失敗しました。通信状況をご確認のうえ、もう一度お試しください。', 'Could not send. Please check your connection and try again.', '发送失败，请检查网络后重试。', '전송하지 못했습니다. 통신 상태를 확인한 뒤 다시 시도해 주세요.'],
  ['送信回数が上限に達しました。時間をおいてお試しください。', 'Too many attempts. Please try again later.', '发送次数过多，请稍后重试。', '전송 횟수가 너무 많습니다. 잠시 후 다시 시도해 주세요.'],
  ['受付を確認できません。時間をおいてお試しください。', 'We could not confirm your message. Please try again later.', '无法确认，请稍后重试。', '접수를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ['受付内容を保存できませんでした。時間をおいてお試しください', 'We could not save your message. Please try again later.', '无法保存，请稍后重试。', '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.'],
  ['入力を確認してください', 'Please check what you entered.', '请检查填写的内容。', '입력 내용을 확인해 주세요.'],
  ['メールアドレスを確認してください', 'Please check your email address.', '请检查电子邮箱。', '이메일 주소를 확인해 주세요.'],
  ['電話番号を確認してください', 'Please check your phone number.', '请检查电话号码。', '전화번호를 확인해 주세요.'],
  ['お名前を入力してください（100文字以内）', 'Please enter your name (up to 100 characters).', '请填写姓名（100字以内）。', '이름을 입력해 주세요(100자 이내).'],
  ['追加項目を確認してください', 'Please check the additional fields.', '请检查附加项目。', '추가 항목을 확인해 주세요.'],
  ['必須項目が不足しています', 'Please fill in the required fields.', '请填写必填项目。', '필수 항목을 입력해 주세요.'],

  /* 2026-12-28：部品の決まった言葉の残り（写真の切り替え・必須の印・段に分けた欄・料金の札・会員・予約）。ここに無いと、AI の訳に頼るか、属性の中なら日本語のまま残る */
  ['必須', 'Required', '必填', '필수'],
  ['任意', 'Optional', '选填', '선택'],
  ['おすすめ', 'Recommended', '推荐', '추천'],
  ['定休日', 'Closed', '休息日', '휴무일'],
  ['「必須」の欄はご入力をお願いします。', 'Please fill in the fields marked “Required”.', '请填写标有“必填”的项目。', '‘필수’ 항목은 꼭 입력해 주세요.'],
  ['ご返信は、いただいたメールアドレスへお送りします。', 'We will reply to your email address.', '我们会回复到您的邮箱。', '답변은 입력하신 이메일 주소로 보내 드립니다.'],
  ['「必須」の欄はご入力をお願いします。ご返信は、いただいたメールアドレスへお送りします。', 'Please fill in the fields marked “Required”. We will reply to your email address.', '请填写标有“必填”的项目。我们会回复到您的邮箱。', '‘필수’ 항목은 꼭 입력해 주세요. 답변은 입력하신 이메일 주소로 보내 드립니다.'],
  ['「必須」の欄はご入力をお願いします。空き状況のご連絡は、いただいたメールアドレスへお送りします。', 'Please fill in the fields marked “Required”. We will let you know about availability by email.', '请填写标有“必填”的项目。我们会通过邮件告知您空位情况。', '‘필수’ 항목은 꼭 입력해 주세요. 예약 가능 여부는 이메일로 알려 드립니다.'],
  ['サービスを選択', 'Choose a service', '选择服务', '서비스 선택'],
  ['ご希望の日程', 'Preferred date', '希望日期', '희망 날짜'],
  ['ご希望の時間', 'Preferred time', '希望时间', '희망 시간'],
  ['メニュー・担当者・空き時間を選んで予約できます。', 'Choose a menu, a staff member and an available time to book.', '可选择项目、负责人和空闲时间进行预约。', '메뉴, 담당자, 빈 시간을 골라 예약할 수 있습니다.'],
  ['日付を選択', 'Choose a date', '选择日期', '날짜 선택'],
  ['時間を選択', 'Choose a time', '选择时间', '시간 선택'],
  ['ご予約を受け付けました。確認メールをお送りします。', 'We have received your booking. A confirmation email is on its way.', '已收到您的预约，稍后会发送确认邮件。', '예약이 접수되었습니다. 확인 메일을 보내 드립니다.'],
  ['Googleカレンダーに追加', 'Add to Google Calendar', '添加到 Google 日历', 'Google 캘린더에 추가'],
  ['確認', 'Review', '确认', '확인'],
  ['STEP 1 — お客様情報', 'STEP 1 — Your details', '第1步 — 您的信息', 'STEP 1 — 고객 정보'],
  ['STEP 2 — お問い合わせ内容', 'STEP 2 — Your message', '第2步 — 咨询内容', 'STEP 2 — 문의 내용'],
  ['STEP 3 — 送信確認', 'STEP 3 — Review and send', '第3步 — 确认并发送', 'STEP 3 — 확인 후 전송'],
  ['次へ →', 'Next →', '下一步 →', '다음 →'],
  ['← 戻る', '← Back', '← 返回', '← 뒤로'],
  ['確認画面へ →', 'Review →', '前往确认 →', '확인 화면으로 →'],
  ['ご予算を選択', 'Choose your budget', '选择预算', '예산 선택'],
  ['〜5万円', 'Up to ¥50,000', '5万日元以下', '5만 엔 이하'],
  ['5〜10万円', '¥50,000–¥100,000', '5万～10万日元', '5만~10만 엔'],
  ['10〜30万円', '¥100,000–¥300,000', '10万～30万日元', '10만~30만 엔'],
  ['30万円以上', '¥300,000 or more', '30万日元以上', '30만 엔 이상'],
  ['ご連絡方法', 'How should we contact you?', '联系方式', '연락 방법'],
  ['メール', 'Email', '邮件', '이메일'],
  ['電話', 'Phone', '电话', '전화'],
  ['届いたメールの中のリンクから、いつでも止められます。', 'You can unsubscribe at any time from the link in the email.', '您可以随时通过邮件中的链接退订。', '받은 메일 안의 링크에서 언제든지 해지할 수 있습니다.'],
  ['会員限定', 'Members only', '会员专享', '회원 전용'],
  ['無料登録', 'Sign up free', '免费注册', '무료 등록'],
  ['パスワードをお忘れですか？', 'Forgot your password?', '忘记密码？', '비밀번호를 잊으셨나요?'],
  ['カルーセル', 'Carousel', '轮播', '캐러셀'],
  ['スライド', 'Slide', '幻灯片', '슬라이드'],
  ['前の写真へ', 'Previous photo', '上一张', '이전 사진'],
  ['次の写真へ', 'Next photo', '下一张', '다음 사진'],
  ['自動の切り替えを止める', 'Stop the automatic slideshow', '停止自动切换', '자동 전환 멈추기'],
  ['自動の切り替えを始める', 'Start the automatic slideshow', '开始自动切换', '자동 전환 시작'],

  /* メールの登録 */
  ['登録する', 'Subscribe', '订阅', '구독하기'],
  ['登録しました。ありがとうございます。', 'You are subscribed. Thank you!', '订阅成功，谢谢！', '구독이 완료되었습니다. 감사합니다.'],
  ['登録できませんでした。時間をおいて、もう一度お試しください。', 'Could not subscribe. Please try again later.', '订阅失败，请稍后重试。', '구독하지 못했습니다. 잠시 후 다시 시도해 주세요.'],
  ['登録に失敗しました。時間をおいて再度お試しください', 'Could not subscribe. Please try again later.', '订阅失败，请稍后重试。', '구독하지 못했습니다. 잠시 후 다시 시도해 주세요.'],
  ['リクエストが多すぎます。しばらくしてから再試行してください', 'Too many attempts. Please try again later.', '操作过于频繁，请稍后重试。', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'],
  ['リクエストが多すぎます。しばらくしてからお試しください。', 'Too many attempts. Please try again later.', '操作过于频繁，请稍后重试。', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'],
  ['少し待ってからお試しください', 'Please wait a moment and try again.', '请稍候再试。', '잠시 후 다시 시도해 주세요.'],

  /* お知らせ・Instagram */
  ['読み込んでいます…', 'Loading…', '加载中…', '불러오는 중…'],
  ['お知らせは、まだありません。', 'No news yet.', '暂无消息。', '아직 소식이 없습니다.'],
  ['お知らせを読み込めませんでした。', 'Could not load the news.', '无法加载消息。', '소식을 불러오지 못했습니다.'],

  /* アフィリエイト（商品カード・「PR」の表示。lib/affiliate/render.ts） */
  ['この記事には、広告（PR）のリンクがあります。', 'This article contains advertising (affiliate) links.', '本文包含广告（PR）链接。', '이 글에는 광고(PR) 링크가 있습니다.'],
  ['このページには、広告（PR）のリンクがあります。', 'This page contains advertising (affiliate) links.', '本页包含广告（PR）链接。', '이 페이지에는 광고(PR) 링크가 있습니다.'],
  ['このサイトは、広告のリンクから商品が売れると、報酬を受け取ることがあります。', 'This site may earn a commission when you buy through its advertising links.', '通过本站的广告链接购买商品时，本站可能会获得佣金。', '이 사이트는 광고 링크를 통해 상품이 판매되면 수수료를 받을 수 있습니다.'],
  ['お店で見る', 'View at the shop', '去店铺查看', '판매처에서 보기'],
  ['楽天で見る', 'View on Rakuten', '在乐天查看', '라쿠텐에서 보기'],
  ['Amazon で見る', 'View on Amazon', '在亚马逊查看', '아마존에서 보기'],
  ['Yahoo! で見る', 'View on Yahoo! Shopping', '在 Yahoo! 购物查看', '야후! 쇼핑에서 보기'],

  /* ショップ */
  ['— ショップ', '— Shop', '— 商店', '— 숍'],
  ['オンラインショップ', 'Online shop', '网上商店', '온라인 숍'],
  ['商品画像', 'Product image', '商品图片', '상품 이미지'],
  ['商品を読み込んでいます…', 'Loading products…', '正在加载商品…', '상품을 불러오는 중…'],
  ['商品を読み込めませんでした', 'Could not load the products.', '无法加载商品。', '상품을 불러오지 못했습니다.'],
  ['商品が見つかりません', 'This product was not found.', '找不到该商品。', '상품을 찾을 수 없습니다.'],
  ['読み込めませんでした', 'Could not load.', '无法加载。', '불러오지 못했습니다.'],
  ['現在販売中の商品はありません', 'No products are on sale right now.', '目前没有在售商品。', '현재 판매 중인 상품이 없습니다.'],
  ['しばらくしてからもう一度お確かめください', 'Please check back later.', '请稍后再来查看。', '나중에 다시 확인해 주세요.'],
  ['売り切れ', 'Sold out', '已售罄', '품절'],
  ['カートに追加', 'Add to cart', '加入购物车', '장바구니에 담기'],
  ['購入する', 'Buy now', '立即购买', '구매하기'],
  ['レジに進む', 'Checkout', '去结算', '결제하기'],
  ['処理中...', 'Processing…', '处理中…', '처리 중…'],
  ['その他', 'Other', '其他', '기타'],
  ['サービス', 'Services', '服务', '서비스'],
  ['コース・講座', 'Courses', '课程', '강좌'],
  ['チケット', 'Tickets', '票券', '티켓'],
  ['デジタルコンテンツ', 'Digital content', '数字内容', '디지털 콘텐츠'],
  ['件の商品・サービス', ' items', ' 件商品·服务', '개 상품·서비스'],
  ['残り', '', '剩余', '남은 수량 '],
  ['件', ' left', '件', '개'],
  ['点）', ')', '件）', '개)'],
  ['🛒 カート（', '🛒 Cart (', '🛒 购物车（', '🛒 장바구니('],
  ['ただいまオンラインでのお支払いを停止しています。ご注文はお問い合わせください。', 'Online payment is paused right now. Please contact us to order.', '目前暂停在线支付，订购请与我们联系。', '현재 온라인 결제를 중단했습니다. 주문은 문의해 주세요.'],
  ['お支払いの画面を開けませんでした。時間をおいて、もう一度お試しください。', 'Could not open the payment page. Please try again later.', '无法打开支付页面，请稍后重试。', '결제 화면을 열 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ['決済の開始に失敗しました', 'Could not open the payment page. Please try again later.', '无法打开支付页面，请稍后重试。', '결제 화면을 열 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ['オンライン決済は現在準備中です', 'Online payment is not available yet.', '在线支付尚未开放。', '온라인 결제는 아직 준비 중입니다.'],
  ['このショップの入金先が準備できていません', 'Online payment is not available yet.', '在线支付尚未开放。', '온라인 결제는 아직 준비 중입니다.'],
  ['販売中でない商品が含まれています', 'Some items are no longer on sale.', '包含已停售的商品。', '판매하지 않는 상품이 포함되어 있습니다.'],
  ['ご購入ありがとうございます。確認メールをお送りしました。', 'Thank you for your purchase! We have sent you a confirmation email.', '感谢您的购买！确认邮件已发送。', '구매해 주셔서 감사합니다. 확인 메일을 보내드렸습니다.'],
  ['Powered by LARU HP · Stripe による安全な決済', 'Powered by LARU HP · Secure payment by Stripe', 'Powered by LARU HP · 由 Stripe 安全支付', 'Powered by LARU HP · Stripe 안전 결제'],
  ['✅ ご購入ありがとうございます！確認メールをお送りしました。', '✅ Thank you for your purchase! We have sent you a confirmation email.', '✅ 感谢您的购买！确认邮件已发送。', '✅ 구매해 주셔서 감사합니다! 확인 메일을 보내드렸습니다.'],

  /* 会員限定 */
  ['@ログインか、登録か', 'Log in or sign up', '登录或注册', '로그인 또는 가입'],
  ['ログイン', 'Log in', '登录', '로그인'],
  ['ログアウト', 'Log out', '退出登录', '로그아웃'],
  ['パスワード', 'Password', '密码', '비밀번호'],
  ['このコンテンツは', 'This content is for ', '此内容仅限', '이 콘텐츠는 '],
  ['有料会員限定', 'paid members only', '付费会员', '유료 회원 전용'],
  ['です。', '.', '观看。', '입니다.'],
  ['有料会員になる', 'Become a paid member', '成为付费会员', '유료 회원 가입'],
  ['お支払い・解約', 'Billing and cancellation', '付款与取消', '결제·해지'],
  ['準備中です', 'Coming soon', '准备中', '준비 중입니다'],
  ['上の欄にメールアドレスを入れてから、もう一度押してください。', 'Enter your email address above, then press again.', '请先在上方填写电子邮箱，然后再按一次。', '위에 이메일 주소를 입력한 뒤 다시 눌러 주세요.'],
  ['パスワードを決め直すためのメールを送りました（登録のある方だけに届きます）。', 'If you have an account, we have sent you an email to reset your password.', '如您已注册，重设密码的邮件已发送。', '가입하신 분께 비밀번호 재설정 메일을 보내드렸습니다.'],
  ['メールアドレスとパスワードを入れてください。', 'Please enter your email address and password.', '请填写电子邮箱和密码。', '이메일 주소와 비밀번호를 입력해 주세요.'],
  ['メールまたはパスワードが正しくありません', 'The email address or password is incorrect.', '电子邮箱或密码不正确。', '이메일 또는 비밀번호가 올바르지 않습니다.'],
  ['このメールは既に登録されています', 'This email address is already registered.', '该电子邮箱已注册。', '이미 등록된 이메일입니다.'],
  ['試行回数が多すぎます。しばらくしてからお試しください。', 'Too many attempts. Please try again later.', '尝试次数过多，请稍后重试。', '시도 횟수가 너무 많습니다. 잠시 후 다시 시도해 주세요.'],
  ['うまくいきませんでした。もう一度お試しください。', 'Something went wrong. Please try again.', '出错了，请重试。', '문제가 발생했습니다. 다시 시도해 주세요.'],
  ['開けませんでした。時間をおいて、もう一度お試しください。', 'Could not open. Please try again later.', '无法打开，请稍后重试。', '열 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ['開始できませんでした', 'Could not start. Please try again.', '无法开始，请重试。', '시작할 수 없습니다. 다시 시도해 주세요.'],

  /* 予約（サイトの中のカレンダー） */
  ['@予約への近道', 'Book now', '快速预约', '예약 바로가기'],
  ['空き時間を見て予約する', 'See available times and book', '查看空余时间并预约', '빈 시간 보고 예약하기'],
  ['空き状況を読み込み中...', 'Loading availability…', '正在加载空余时间…', '예약 가능 시간을 불러오는 중…'],
  ['現在予約可能な枠がありません', 'There are no open slots right now.', '目前没有可预约的时间。', '현재 예약 가능한 시간이 없습니다.'],
  ['予約に失敗しました', 'Could not complete the booking. Please try again.', '预约失败，请重试。', '예약하지 못했습니다. 다시 시도해 주세요.'],
  ['この枠は予約できません', 'This slot cannot be booked.', '该时间无法预约。', '이 시간은 예약할 수 없습니다.'],
  ['この枠は受付を終了しました', 'This slot is closed.', '该时间已停止预约。', '이 시간은 접수가 마감되었습니다.'],
  ['この枠は埋まりました。別の時間をお選びください', 'This slot has just been taken. Please choose another time.', '该时间已被预约，请选择其他时间。', '이 시간은 예약이 찼습니다. 다른 시간을 선택해 주세요.'],
  ['この枠はちょうど埋まりました。別の枠をお選びください。', 'This slot has just been taken. Please choose another time.', '该时间已被预约，请选择其他时间。', '이 시간은 예약이 찼습니다. 다른 시간을 선택해 주세요.'],
  ['この時間は埋まりました。別の時間をお選びください', 'This time has just been taken. Please choose another time.', '该时间已被预约，请选择其他时间。', '이 시간은 예약이 찼습니다. 다른 시간을 선택해 주세요.'],
  ['空き状況を確認できませんでした。時間をおいてお試しください', 'Could not check availability. Please try again later.', '无法确认空余时间，请稍后重试。', '예약 가능 시간을 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ['予約受付を確認できません', 'Could not check availability. Please try again later.', '无法确认空余时间，请稍后重试。', '예약 가능 시간을 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ['オンライン予約はまだ受け付けていません', 'Online booking is not open yet.', '尚未开放在线预约。', '온라인 예약은 아직 받지 않습니다.'],
  ['オンライン予約の受付を休止しています', 'Online booking is paused right now.', '目前暂停在线预约。', '현재 온라인 예약을 중단했습니다.'],
  ['予約機能を準備中です。お店へ直接お問い合わせください', 'Online booking is not ready yet. Please contact us directly.', '在线预约准备中，请直接与店铺联系。', '온라인 예약을 준비 중입니다. 매장으로 직접 문의해 주세요.'],
  ['日時を選び直してください', 'Please choose the date and time again.', '请重新选择日期和时间。', '일시를 다시 선택해 주세요.'],
  ['メニューを選んでください', 'Please choose a service.', '请选择服务项目。', '메뉴를 선택해 주세요.'],
  ['人数を選び直してください', 'Please choose the party size again.', '请重新选择人数。', '인원을 다시 선택해 주세요.'],
  ['この時間は、その人数で入れる席がありません。人数か日時を変えてください', 'There are not enough seats for your party at this time. Please change the party size or the time.', '该时间没有适合该人数的座位，请更改人数或时间。', '이 시간에는 해당 인원이 앉을 자리가 없습니다. 인원이나 일시를 변경해 주세요.'],
  ['お支払いが済んだご予約の人数は、変えられません。お店へお問い合わせください', 'The party size of a paid booking cannot be changed online. Please contact us.', '已支付的预约无法在线更改人数，请与店铺联系。', '결제가 끝난 예약의 인원은 변경할 수 없습니다. 매장으로 문의해 주세요.'],
  ['担当者を選び直してください', 'Please choose the staff member again.', '请重新选择负责人。', '담당자를 다시 선택해 주세요.'],
  ['送信が続いています。時間をおいてお試しください', 'Too many attempts. Please try again later.', '操作过于频繁，请稍后重试。', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'],
  ['オンライン変更の受付期限を過ぎています。お店へお問い合わせください', 'The time limit for online changes has passed. Please contact us.', '已超过在线更改的期限，请与店铺联系。', '온라인 변경 기한이 지났습니다. 매장으로 문의해 주세요.'],
  ['この予約はキャンセル済みです', 'This booking has already been canceled.', '该预约已取消。', '이미 취소된 예약입니다.'],
  ['予約情報が見つかりません', 'We could not find this booking.', '找不到该预约。', '예약 정보를 찾을 수 없습니다.'],
  ['予約ページが見つかりません', 'This booking page was not found.', '找不到预约页面。', '예약 페이지를 찾을 수 없습니다.'],
  ['予約情報を確認できませんでした。時間をおいてお試しください', 'We could not check your booking. Please try again later.', '无法确认预约信息，请稍后重试。', '예약 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ['予約が更新されています。最新の内容を読み直してください', 'This booking has been updated. Please reload the page.', '预约已更新，请重新加载页面。', '예약이 변경되었습니다. 페이지를 새로고침해 주세요.'],
  ['メニューや料金の設定が変わりました。ページを読み直して内容をご確認ください', 'Services or prices have changed. Please reload the page and check again.', '服务项目或价格已更改，请重新加载页面后确认。', '메뉴나 요금이 변경되었습니다. 페이지를 새로고침해 확인해 주세요.'],
  ['送信内容が変更されています。予約状況を確認してください', 'Your entries have changed. Please check your booking.', '提交内容已更改，请确认预约情况。', '전송 내용이 변경되었습니다. 예약 상태를 확인해 주세요.'],
  ['確認リンクを開き直してください', 'Please open your booking link again.', '请重新打开确认链接。', '확인 링크를 다시 열어 주세요.'],
  ['予約確認リンクを開き直してください', 'Please open your booking link again.', '请重新打开确认链接。', '확인 링크를 다시 열어 주세요.'],
  ['お支払い待ちです。決済または支払い待ちの取り消しへ進んでください', 'Payment is pending. Please pay, or cancel this pending booking.', '等待支付中。请完成支付或取消待支付的预约。', '결제 대기 중입니다. 결제하거나 대기를 취소해 주세요.'],
  ['返金状態を確認しています。完了するまで予約枠を保持します', 'We are checking the refund. Your slot is held until then.', '正在确认退款，确认完成前保留该时间。', '환불을 확인하고 있습니다. 확인이 끝날 때까지 시간을 유지합니다.'],
  ['事前決済を利用できません。お店へお問い合わせください', 'Online payment is not available. Please contact us.', '无法使用在线支付，请与店铺联系。', '사전 결제를 이용할 수 없습니다. 매장으로 문의해 주세요.'],
  ['決済を開始できる時間を過ぎました。支払い待ちを取り消して予約し直してください', 'The time to pay has passed. Please cancel this pending booking and book again.', '支付时间已过，请取消后重新预约。', '결제 가능 시간이 지났습니다. 대기를 취소하고 다시 예약해 주세요.'],
  ['事前決済を一時停止しています。お店へお問い合わせください', 'Online payment is paused. Please contact us.', '目前暂停在线支付，请与店铺联系。', '사전 결제를 중단했습니다. 매장으로 문의해 주세요.'],

  /* 予約のページ（/reserve） */
  ['ご予約', 'Booking', '预约', '예약'],
  ['メニューと空き時間を選んで、ご予約いただけます。', 'Choose a service and an available time to book.', '选择服务项目和空余时间即可预约。', '메뉴와 빈 시간을 선택해 예약할 수 있습니다.'],
  ['空き状況を確認しています…', 'Checking availability…', '正在确认空余时间…', '예약 가능 시간을 확인하는 중…'],
  ['1. メニューを選ぶ', '1. Choose a service', '1. 选择服务项目', '1. 메뉴 선택'],
  ['2. 担当者と日時', '2. Staff, date and time', '2. 负责人与日期时间', '2. 담당자와 일시'],
  ['2. 人数と日時', '2. Party size, date and time', '2. 人数与日期时间', '2. 인원과 일시'],
  ['2. 人数・担当者と日時', '2. Party size, staff, date and time', '2. 人数、负责人与日期时间', '2. 인원·담당자와 일시'],
  ['人数', 'Party size', '人数', '인원'],
  ['3. お客様情報', '3. Your details', '3. 您的信息', '3. 고객 정보'],
  ['分', ' min', '分钟', '분'],
  ['無料', 'Free', '免费', '무료'],
  ['お代は当日', 'Pay at the shop', '费用当日支付', '요금은 당일 결제'],
  ['担当者', 'Staff', '负责人', '담당자'],
  ['指名なし（空いている担当者）', 'No preference (anyone available)', '不指定（任意空闲的负责人）', '지명 없음(가능한 담당자)'],
  ['日付（日本時間）', 'Date (Japan time)', '日期（日本时间）', '날짜(일본 시간)'],
  ['空き時間を確認しています…', 'Checking available times…', '正在确认空余时间…', '빈 시간을 확인하는 중…'],
  ['この日の空き枠はありません。', 'No times are available on this day.', '当天没有空余时间。', '이 날은 빈 시간이 없습니다.'],
  ['別の日付・担当者をお選びください。', 'Please choose another date or staff member.', '请选择其他日期或负责人。', '다른 날짜나 담당자를 선택해 주세요.'],
  ['2. 日時', '2. Date and time', '2. 日期时间', '2. 일시'],
  ['この週の空き枠はありません。', 'No times are available this week.', '本周没有空余时间。', '이번 주는 빈 시간이 없습니다.'],
  ['別の日付か人数をお選びください。', 'Please choose another date or party size.', '请选择其他日期或人数。', '다른 날짜나 인원을 선택해 주세요.'],
  ['別の日付をお選びください。', 'Please choose another date.', '请选择其他日期。', '다른 날짜를 선택해 주세요.'],
  ['@前の週', 'Previous week', '上一周', '이전 주'],
  ['@次の週', 'Next week', '下一周', '다음 주'],
  ['@日付', 'Date', '日期', '날짜'],
  ['日付を選ぶ', 'Pick a date', '选择日期', '날짜 선택'],
  ['空きあり', 'Available', '有空位', '예약 가능'],
  ['残りわずか', 'Few left', '余位不多', '마감 임박'],
  ['空きなし', 'Full', '已满', '마감'],
  ['お休み', 'Closed', '休息', '휴무'],
  ['受付の期間外', 'Not open yet', '不在受理期间', '접수 기간 아님'],
  ['休', '–', '休', '휴'],
  ['○ 空きあり', '○ Available', '○ 有空位', '○ 예약 가능'],
  ['△ 残りわずか', '△ Few left', '△ 余位不多', '△ 마감 임박'],
  ['× 空きなし', '× Full', '× 已满', '× 마감'],
  ['午前', 'Morning', '上午', '오전'],
  ['午後', 'Afternoon', '下午', '오후'],
  ['夕方から', 'Evening', '傍晚以后', '저녁'],
  ['@午前', 'Morning', '上午', '오전'],
  ['@午後', 'Afternoon', '下午', '오후'],
  ['@夕方から', 'Evening', '傍晚以后', '저녁'],
  ['もう一度読む', 'Try again', '重新加载', '다시 불러오기'],
  ['時間を選び直す', 'Choose another time', '重新选择时间', '시간 다시 선택'],
  ['メニューを選び直してください', 'Please choose a service again', '请重新选择服务项目', '메뉴를 다시 선택해 주세요'],
  ['次に空いている日：', 'Next available: ', '下一个可预约日期：', '다음 예약 가능일: '],
  ['お名前（必須）', 'Name (required)', '姓名（必填）', '이름(필수)'],
  ['メールアドレス（必須）', 'Email address (required)', '电子邮箱（必填）', '이메일 주소(필수)'],
  ['（必須）', ' (required)', '（必填）', '(필수)'],
  ['（任意）', ' (optional)', '（选填）', '(선택)'],
  ['電話番号（任意）', 'Phone number (optional)', '电话号码（选填）', '전화번호(선택)'],
  ['ご予約内容', 'Your booking', '预约内容', '예약 내용'],
  ['メニュー', 'Service', '服务项目', '메뉴'],
  ['日時', 'Date and time', '日期时间', '일시'],
  ['料金', 'Price', '价格', '요금'],
  ['未選択', 'Not selected', '未选择', '선택 안 함'],
  ['空き時間を選んでください', 'Please choose a time', '请选择空余时间', '빈 시간을 선택해 주세요'],
  ['予約のときに、カードでお支払い', 'Pay by card when booking', '预约时用银行卡支付', '예약 시 카드로 결제'],
  ['来店のときにお支払い', 'Pay at your visit', '到店时支付', '방문 시 결제'],
  ['変更・キャンセルは開始', 'You can change or cancel up to ', '更改或取消截至开始前', '변경·취소는 시작 '],
  ['オンライン変更・キャンセルは開始', 'You can change or cancel online up to ', '在线更改或取消截至开始前', '온라인 변경·취소는 시작 '],
  ['時間前まで。', ' hours before the start.', '小时。', '시간 전까지 가능합니다.'],
  ['時間前まで。期限後はお店へ直接ご連絡ください。', ' hours before the start. After that, please contact us directly.', '小时。超过期限请直接与店铺联系。', '시간 전까지 가능합니다. 이후에는 매장으로 직접 연락해 주세요.'],
  ['この内容で予約を確定', 'Confirm the booking', '确认预约', '이 내용으로 예약하기'],
  ['この時間を確保して支払いへ', 'Hold this time and pay', '保留该时间并前往支付', '이 시간을 확보하고 결제하기'],
  ['この日時に変更する', 'Change to this time', '更改为该时间', '이 일시로 변경'],
  ['変更せず戻る', 'Go back without changing', '不更改并返回', '변경하지 않고 돌아가기'],
  ['予約を確認しています…', 'Confirming your booking…', '正在确认预约…', '예약을 확인하는 중…'],
  ['同じ内容で予約結果を確認', 'Check the result again', '以相同内容确认预约结果', '같은 내용으로 예약 결과 확인'],
  ['予約結果を確認できません。入力を変えずに、同じ内容で再確認してください。二重には作成しません。', 'We could not confirm the result. Please check again without changing your entries. You will not be booked twice.', '无法确认预约结果。请不要更改内容并再次确认，不会重复预约。', '예약 결과를 확인할 수 없습니다. 입력을 바꾸지 말고 다시 확인해 주세요. 중복 예약되지 않습니다.'],
  ['予約結果を保護するため、ブラウザのサイトデータ保存を許可してからお試しください', 'Please allow this site to store data in your browser, then try again.', '请允许浏览器保存网站数据后重试。', '브라우저의 사이트 데이터 저장을 허용한 뒤 다시 시도해 주세요.'],
  ['ご予約が確定しています', 'Your booking is confirmed', '预约已确认', '예약이 확정되었습니다'],
  ['キャンセルしました', 'Your booking has been canceled', '已取消预约', '예약이 취소되었습니다'],
  ['お支払いを完了してください', 'Please complete the payment', '请完成支付', '결제를 완료해 주세요'],
  ['支払い期限が切れました', 'The payment deadline has passed', '支付期限已过', '결제 기한이 지났습니다'],
  ['決済状況をお店で確認しています', 'We are checking your payment', '店铺正在确认支付情况', '매장에서 결제 상태를 확인하고 있습니다'],
  ['様', '', '', '님'],
  ['お支払い済みです。', 'Paid.', '已支付。', '결제되었습니다.'],
  ['返金を確認しています。予約枠は確認完了まで保持します。', 'We are checking the refund. Your slot is held until then.', '正在确认退款，确认完成前保留该时间。', '환불을 확인하고 있습니다. 확인이 끝날 때까지 시간을 유지합니다.'],
  ['返金が完了しました。', 'Refunded.', '退款已完成。', '환불이 완료되었습니다.'],
  ['返金状況をお店で確認しています。', 'We are checking the refund.', '店铺正在确认退款情况。', '매장에서 환불 상태를 확인하고 있습니다.'],
  ['お支払い完了後に予約が確定します。', 'Your booking will be confirmed after payment.', '支付完成后预约即确认。', '결제가 끝나면 예약이 확정됩니다.'],
  ['お支払いはご来店時です。', 'Pay at your visit.', '到店时支付。', '방문 시 결제해 주세요.'],
  ['カードで支払う', 'Pay by card', '用银行卡支付', '카드로 결제'],
  ['支払い待ちを取り消す', 'Cancel this pending booking', '取消待支付的预约', '결제 대기 취소'],
  ['支払い待ちを取り消して、この時間を空き枠に戻しますか？', 'Cancel this pending booking and release the time?', '要取消待支付的预约并释放该时间吗？', '결제 대기를 취소하고 이 시간을 되돌리시겠습니까?'],
  ['支払い画面を閉じた場合も、ここから同じ決済を再開できます。二重には作成しません。', 'If you closed the payment page, you can resume it here. You will not be charged twice.', '如果关闭了支付页面，可从此处继续，不会重复收费。', '결제 화면을 닫았어도 여기에서 다시 시작할 수 있습니다. 중복 결제되지 않습니다.'],
  ['予約は確定しましたが、確認メールの送信は確認できていません。この確認リンクを必ず保存してください。', 'Your booking is confirmed, but we could not confirm that the email was sent. Please save this link.', '预约已确认，但未能确认邮件是否发出，请务必保存此链接。', '예약은 확정되었지만 확인 메일 발송을 확인하지 못했습니다. 이 링크를 꼭 저장해 주세요.'],
  ['別の日時で予約する', 'Book another time', '预约其他时间', '다른 일시로 예약하기'],
  ['予約の確認・日時の変更・キャンセルは、このページと、お送りするメールのリンクからできます。リンクを知っている方は予約を変更できるため、他の方へ共有しないでください。', 'You can check, change or cancel your booking on this page or from the link in the email. Anyone with the link can change it, so please do not share it.', '您可以在本页面或邮件中的链接确认、更改或取消预约。知道链接的人都可以更改预约，请勿分享给他人。', '이 페이지나 메일의 링크에서 예약을 확인·변경·취소할 수 있습니다. 링크를 아는 사람은 예약을 바꿀 수 있으니 공유하지 마세요.'],
  ['予約の確認・日時の変更・キャンセルは、このページからできます。リンクを知っている方は予約を変更できるため、他の方へ共有しないでください。', 'You can check, change or cancel your booking on this page. Anyone with the link can change it, so please do not share it.', '您可以在本页面查看、更改或取消预约。知道链接的人都可以更改预约，请勿转发给他人。', '이 페이지에서 예약 확인·일시 변경·취소를 할 수 있습니다. 링크를 아는 사람은 예약을 변경할 수 있으니 다른 분과 공유하지 마세요.'],
  ['ブラウザの共有機能で、このページのURLを保存してください', 'Please save the address of this page from your browser.', '请用浏览器的分享功能保存本页面的网址。', '브라우저의 공유 기능으로 이 페이지의 주소를 저장해 주세요.'],
  ['確認リンクをコピー', 'Copy the link', '复制确认链接', '확인 링크 복사'],
  ['コピーしました', 'Copied', '已复制', '복사했습니다'],
  ['日時・人数を変更する', 'Change the date, time or party size', '更改日期时间或人数', '일시·인원 변경'],
  ['日時を変更する', 'Change the date or time', '更改日期时间', '일시 변경'],
  ['キャンセルする', 'Cancel the booking', '取消预约', '예약 취소'],
  ['この予約をキャンセルしますか？', 'Cancel this booking?', '要取消此预约吗？', '이 예약을 취소하시겠습니까?'],
  ['やめる', 'Go back', '返回', '그만두기'],
];

/** 数や名前が入る言葉。$1＝その部分・{1:d}＝曜日・{1:m}＝月・{1:w}＝その部分も訳す */
const PATTERNS: Row[] = [
  ['^(\\d+)\\/(\\d+)\\((.)\\)$', '{1:m} $2 ({3:d})', '$1月$2日（{3:d}）', '$1월 $2일 ({3:d})'],
  ['^(\\d+)月(\\d+)日\\((.)\\)$', '{1:m} $2 ({3:d})', '$1月$2日（{3:d}）', '$1월 $2일 ({3:d})'],
  ['^(\\d+)月(\\d+)日\\((.)\\) (\\d+:\\d+)$', '{1:m} $2 ({3:d}), $4', '$1月$2日（{3:d}）$4', '$1월 $2일 ({3:d}) $4'],
  ['^(\\d+)\\/(\\d+)\\((.)\\) (\\d+:\\d+) で予約します$', 'Your booking: {1:m} $2 ({3:d}), $4', '预约：$1月$2日（{3:d}）$4', '예약: $1월 $2일 ({3:d}) $4'],
  ['^(\\d+)\\/(\\d+)\\((.)\\) (\\d+:\\d+) — (.+) で予約します$', 'Your booking: {1:m} $2 ({3:d}), $4 — {5:w}', '预约：$1月$2日（{3:d}）$4 — {5:w}', '예약: $1월 $2일 ({3:d}) $4 — {5:w}'],
  ['^残(\\d+)$', '$1 left', '余$1', '$1자리'],
  ['^残り ?(\\d+) ?件$', '$1 left', '剩余$1件', '$1개 남음'],
  ['^カート (\\d+)点$', 'Cart ($1)', '购物车（$1件）', '장바구니($1개)'],
  ['^([\\d,]+)円$', '¥$1', '¥$1', '¥$1'],
  ['^([\\d,]+)円（1 名）$', '¥$1 per person', '¥$1（每人）', '¥$1(1인)'],
  ['^([\\d,]+)円（([\\d,]+)円 × (\\d+) 名）$', '¥$1 (¥$2 × $3)', '¥$1（¥$2 × $3人）', '¥$1(¥$2 × $3명)'],
  ['^(\\d+) 名$', '$1', '$1人', '$1명'],
  ['^人数は、1〜(\\d+) 名で選んでください$', 'Please choose a party size from 1 to $1.', '请选择1至$1人。', '인원은 1~$1명 중에서 선택해 주세요.'],
  ['^「(.+)」に答えてください$', 'Please answer: $1', '请回答：$1', '「$1」에 답해 주세요.'],
  ['^「(.+)」の答えを、選び直してください$', 'Please choose your answer again: $1', '请重新选择答案：$1', '「$1」의 답을 다시 선택해 주세요.'],
  ['^「(.+)」の答えは、500 字までで入れてください$', 'Please keep your answer under 500 characters: $1', '答案请控制在500字以内：$1', '「$1」의 답은 500자 이내로 입력해 주세요.'],
  ['^※ ご予約時に予約金 (¥[\\d,]+) のお支払いが必要です$', 'A deposit of $1 is required when booking.', '预约时需支付定金 $1。', '예약 시 예약금 $1을 결제해야 합니다.'],
  ['^ステップ(\\d+)$', 'Step $1', '第$1步', '$1단계'],
  ['^ギャラリー画像 (\\d+)$', 'Gallery image $1', '图库图片 $1', '갤러리 이미지 $1'],
  ['^5 段階中 (.+)$', '$1 out of 5', '满分5分，$1分', '5점 만점에 $1점'],
  ['^(\\d+)月(\\d+)日の ?Instagram の投稿$', 'Instagram post, {1:m} $2', '$1月$2日的 Instagram 帖子', '$1월 $2일 Instagram 게시물'],
  ['^Instagram の投稿$', 'Instagram post', 'Instagram 帖子', 'Instagram 게시물'],
  ['^(\\S+) ?をフォロー$', 'Follow $1', '关注 $1', '$1 팔로우'],
  ['^アクセスの様子を知るために、Cookie を使っています（(.+)）。「拒否」を押すと、使いません。$', 'We use cookies to see how this site is used ({1:w}). If you choose “Decline”, we will not use them.', '为了解网站的访问情况，我们使用 Cookie（{1:w}）。选择“拒绝”则不会使用。', '사이트 이용 현황을 파악하기 위해 쿠키를 사용합니다({1:w}). ‘거부’를 누르면 사용하지 않습니다.'],
  ['^「(.+)」の在庫が不足しています（残り(\\d+)件）$', '“{1:w}” does not have enough stock ($2 left).', '“{1:w}”库存不足（剩余$2件）。', '‘{1:w}’의 재고가 부족합니다($2개 남음).'],
  ['^「(.+)」の(.+)を選択してください$', 'Please choose {2:w} for “{1:w}”.', '请选择“{1:w}”的{2:w}。', '‘{1:w}’의 {2:w}을(를) 선택해 주세요.'],
  ['^(\\d+) 枚目を見る$', 'Show photo $1', '查看第$1张', '$1번째 사진 보기'],
  ['^Instagram の写真 (\\d+)$', 'Instagram photo $1', 'Instagram 照片 $1', 'Instagram 사진 $1'],
  ['^(.+)と(.+)を見比べる$', 'Compare {1:w} and {2:w}', '对比{1:w}和{2:w}', '{1:w} 및 {2:w} 비교하기'],
  ['^（(.+)）$', ' ({1:w})', '（{1:w}）', ' ({1:w})'],
  ['^Amazonのアソシエイトとして、(.+)は適格販売により収入を得ています。$', 'As an Amazon Associate, {1:w} earns from qualifying purchases.', '作为亚马逊联盟成员，{1:w}可通过符合条件的购买获得收入。', '아마존 어소시에이트로서, {1:w}은(는) 적격 구매를 통해 수익을 얻습니다.'],
  ['^(.+)（([+-]?¥[\\d,]+)）$', '{1:w} ($2)', '{1:w}（$2）', '{1:w} ($2)'],
  ['^(.+)を確認してください$', 'Please check: {1:w}', '请检查：{1:w}', '확인해 주세요: {1:w}'],
  ['^ご予約 \\| (.+)$', 'Booking | {1:w}', '预约 | {1:w}', '예약 | {1:w}'],
  ['^(.+) — ショップ$', '{1:w} — Shop', '{1:w} — 商店', '{1:w} — 숍'],
];

const AT: Record<WordLang, 1 | 2 | 3> = { en: 1, zh: 2, ko: 3 };
const HTML_LANG: Record<WordLang, string> = { en: 'en', zh: 'zh-Hans', ko: 'ko' };
/** 対応表から渡す量の上限（部品が使う、お店の言葉だけなので、ふつうは数十件） */
const OWN_MAX = 300;

/**
 * 訳したページに渡す言葉。
 * map：保存してある翻訳の対応表。html を渡すと、本文でもう差し替えた文は渡さない（押したあとに出る言葉・欄の見本に使われているものは渡す）
 */
export function siteWords(lang: WordLang, map: Record<string, string> | null | undefined, html?: { published: string; texts: string[] }): SiteWords {
  const at = AT[lang];
  const words: Record<string, string> = {};
  if (map) {
    const used = html ? new Set(html.texts.map(normText)) : null;
    // タグの外の文を抜いた残り（属性とスクリプト）に出てくるか
    const rest = html ? (html.published.match(/<script[\s\S]*?<\/script>|<[^>]*>/gi) ?? []).join('\n') : '';
    let n = 0;
    for (const [ja, tr] of Object.entries(map)) {
      const key = normText(ja);
      if (!key || typeof tr !== 'string' || !tr || n >= OWN_MAX) continue;
      if (used?.has(key) && !rest.includes(ja)) continue;
      words[key] = tr; n++;
    }
  }
  // 決まった言葉は、AI の訳より先（いつも同じ言葉になるように）。ただし、お店が書いた文と同じなら、どちらでも意味は同じ
  for (const r of WORDS) words[r[0]] = r[at];
  return { lang, html: HTML_LANG[lang], words, patterns: PATTERNS.map((r) => [r[0], r[at]]) };
}

/**
 * 公開ページ（サイト・予約・ショップ）に渡す分。words：いま開いている言葉（訳していない言葉・日本語なら null）・langs：このサイトで訳してある言葉
 * published：サイトのページだけ渡す（本文でもう差し替えた文を、二重に渡さないため）
 */
export function pageWords(settings: unknown, lang: unknown, published?: string | null): { words: SiteWords | null; langs: string[] } {
  const s = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>;
  const code = Array.isArray(lang) ? lang[0] : lang;
  const langs = (['en', 'zh', 'ko'] as const).filter((l) => translationFor(s, l));
  if (!isWordLang(code) || !langs.includes(code)) return { words: null, langs };
  return { words: siteWords(code, translationFor(s, code)!.map, published ? { published, texts: htmlTexts(published) } : undefined), langs };
}

const FIXED = new Set(WORDS.filter((r) => !r[0].startsWith('@')).map((r) => normText(r[0])));
/** 部品の決まった言葉か（AI に訳してもらわない） */
export const isFixedWord = (text: string): boolean => FIXED.has(normText(text));
/** 本文を差し替えるときの対応表：部品の決まった言葉は、いつもの訳を先に（AI の訳や、あとから動くスクリプトを待たない） */
export function bodyWords(lang: string | null | undefined, map: Record<string, string>): Record<string, string> {
  if (!isWordLang(lang)) return map;
  const own = Object.fromEntries(Object.entries(map).filter(([k]) => !FIXED.has(normText(k))));
  return { ...own, ...Object.fromEntries(WORDS.filter((r) => !r[0].startsWith('@')).map((r) => [r[0], r[AT[lang]]])) };
}

/** 翻訳のもとに足す、お店の言葉：ポップアップ・商品（公開中の HTML には出ていないもの） */
export function extraTexts(settings: unknown): string[] {
  const s = (settings && typeof settings === 'object' ? settings : {}) as { popups?: unknown; products?: unknown };
  const list = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  const out: unknown[] = [];
  for (const p of list(s.popups)) if (p.enabled === true) out.push(p.title, p.body, p.buttonText);
  for (const p of list(s.products).filter((x) => x.active !== false).slice(0, 60)) {
    out.push(p.name, p.description, p.category, p.variantLabel, ...list(p.variants).map((v) => v.name));
  }
  return out.filter((x): x is string => typeof x === 'string' && !!x.trim());
}
