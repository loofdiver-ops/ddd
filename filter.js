'use strict';
// 비속어 거르기: 띄어쓰기·숫자·기호를 끼워 넣어도 잡고, 뜻이 멀쩡한 낱말(시발점, 새끼손가락…)은 살린다
const BAD = [
  '시발', '씨발', '씨바', '시바', '씨빨', '시빨', '씨팔', '시팔', '쓰발', '쓰바', '씨부랄', '시부랄', 'ㅅㅂ', 'ㅆㅂ', 'ㅅㅃ',
  '병신', '븅신', '빙신', '병쉰', 'ㅂㅅ', '개새끼', '개새', '개색', '개세끼', '개쉐', '개쌔', '새끼', '섀끼', '쌔끼', '새키', 'ㅅㄲ',
  '좆', '존나', '졸라', '존니', '조낸', 'ㅈㄴ', 'ㅈ같', '지랄', 'ㅈㄹ', '염병', '옘병', '미친놈', '미친년', '미친새', '미친개', 'ㅁㅊ',
  '닥쳐', '닥치', '꺼져', '썅', '쌍년', '쌍놈', '엠창', '니애미', '느금', '니미', '애미', '애비', '느그애', '등신', '찐따', '애자',
  '엿먹', '호로', '후레', '섹스', '야동', 'fuck', 'fck', 'shit', 'bitch', 'sex',
];
const OK = ['시발점', '시발역', '시발택시', '새끼손가락', '새끼발가락', '새끼손톱', '새끼발톱', '새끼줄', '새끼꼬기', '등신불', '호로병', '후레쉬', '애자일'];

function norm(text) {
  const keep = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i].toLowerCase();
    if (/[가-힣ㄱ-ㅣa-z]/.test(c)) keep.push([c, i]);
  }
  return { s: keep.map(k => k[0]).join(''), idx: keep.map(k => k[1]) };
}
function spans(text) {
  const { s, idx } = norm(text);
  const safe = new Array(s.length).fill(false);
  for (const w of OK) { let p = s.indexOf(w); while (p >= 0) { for (let i = p; i < p + w.length; i++) safe[i] = true; p = s.indexOf(w, p + 1); } }
  const out = [];
  for (const w of BAD) {
    let p = s.indexOf(w);
    while (p >= 0) {
      let allSafe = true; for (let i = p; i < p + w.length; i++) if (!safe[i]) allSafe = false;
      const x = idx[p], y = idx[p + w.length - 1];
      // 띄어쓰기를 넘는 경우(다시 발견 → 시발)는 앞뒤가 낱말의 끝일 때만 욕으로 본다
      const crosses = /\s/.test(text.slice(x, y + 1));
      const edge = (x === 0 || /\s/.test(text[x - 1])) && (y === text.length - 1 || /\s/.test(text[y + 1]));
      if (!allSafe && (!crosses || edge)) out.push([x, y]);
      p = s.indexOf(w, p + 1);
    }
  }
  return out;
}
const isBad = text => spans(text).length > 0;
function clean(text) {
  const sp = spans(text); if (!sp.length) return { text, bad: false };
  const a = text.split('');
  // 문자열 인덱스와 배열 인덱스가 같도록 BMP 밖 글자는 그대로 둔다(한글·영문은 모두 BMP)
  for (const [x, y] of sp) for (let i = x; i <= y && i < a.length; i++) if (!/\s/.test(a[i])) a[i] = '♡';
  return { text: a.join(''), bad: true };
}
module.exports = { isBad, clean };
