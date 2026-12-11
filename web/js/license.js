// VRoid Hub の「モデルデータ利用条件」を表にする（VRoid Hub の表示ガイドラインの項目）
const yn = { allow: '許可', disallow: '許可しない', default: '未設定' };
const ROWS = [
  ['アバターとしての利用', 'characterization_allowed_user', { author: '作者のみ', everyone: '誰でも', default: '未設定' }],
  ['暴力表現', 'violent_expression', yn],
  ['性的表現', 'sexual_expression', yn],
  ['法人の商用利用', 'corporate_commercial_use', yn],
  ['個人の商用利用', 'personal_commercial_use', { profit: '許可', nonprofit: '非営利のみ', disallow: '許可しない', default: '未設定' }],
  ['再配布', 'redistribution', yn],
  ['改変', 'modification', yn],
  ['クレジット表記', 'credit', { necessary: '必要', unnecessary: '不要', default: '未設定' }],
];
export function renderLicense(table, license) {
  if (!license) return false;
  table.replaceChildren(...ROWS.map(([label, key, map]) => {
    const tr = document.createElement('tr');
    const a = document.createElement('td'); a.textContent = label;
    const b = document.createElement('td'); b.textContent = map[license[key]] || '未設定';
    tr.append(a, b);
    return tr;
  }));
  return true;
}
