/**
 * apply.js — 단계형 프로그램 신청서 (apply.html?id=P27-0001)
 * 0단계(안내) → 1단계(등록여부·신청인구분) → 2단계(기본 인적사항) → 3단계(문의·동의) → 4단계(확인) → 완료
 * 개인정보 보호: 임시저장은 sessionStorage만 사용하며, 제출 완료 시 즉시 삭제합니다.
 */
import { CONFIG } from '../config.js';
import { getMeta, getProgramById, submitApplication } from '../api.js';
import { initChrome } from '../components/a11y-toolbar.js';
import { renderStepper } from '../components/stepper.js';
import { showToast } from '../components/toast.js';
import { escapeHtml, safeKoreanHtml } from '../utils/korean.js';
import { digits, cleanPhoneDigits, formatPhone, fmtFull, ageOn, telHref } from '../utils/format.js';
import { normalizeBirthDate, isUnder14, validateStep, validateAll } from '../utils/validate.js';

const enteredAt = Date.now();
let meta = null;
let program = null;
let step = 0; // 0, 1, 2, 3, 4, 5(완료)
let submitting = false;
let submitError = null;
let receipt = null;

const formData = {
  registered: '',
  applicantType: 'SELF',
  name: '',
  phone: '',
  birthDate: '',
  hasDisability: '',
  disabilityType: '',
  guardianName: '',
  guardianPhone: '',
  guardianRelation: '',
  inquiry: '',
  consentPrivacy: false,
  consentSensitive: false,
  consentGuardian: false,
  hp: '', // 허니팟
};

function draftKey(pid) {
  return `awl.apply.draft.${pid}`;
}

function loadDraft(pid) {
  try {
    const raw = sessionStorage.getItem(draftKey(pid));
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && typeof saved === 'object') {
      Object.assign(formData, saved, { hp: '' });
    }
  } catch { /* ignore */ }
}

function saveDraft() {
  if (!program) return;
  try {
    const copy = { ...formData, hp: '' };
    sessionStorage.setItem(draftKey(program.id), JSON.stringify(copy));
  } catch { /* ignore */ }
}

function clearDraft() {
  if (!program) return;
  try { sessionStorage.removeItem(draftKey(program.id)); } catch { /* ignore */ }
}

function getOrgPhone() {
  return (program && program.contactPhone) || (meta && meta.org && meta.org.phone) || CONFIG.ORG_PHONE;
}

function renderProgramBar() {
  const bar = document.getElementById('apply-program-bar');
  if (!bar || !program) return;
  bar.hidden = false;
  bar.innerHTML = `
    <div>
      <div class="muted" style="font-size:var(--fs-caption)">선택한 프로그램</div>
      <div class="apply-program-bar__name">${safeKoreanHtml(program.name)}</div>
    </div>
    <a class="btn btn--ghost btn--sm" href="program.html?id=${encodeURIComponent(program.id)}">상세 보기</a>
  `;
}

function renderErrorSummary(errors) {
  const keys = Object.keys(errors);
  if (!keys.length) return '';
  return `
    <div class="error-summary" role="alert" tabindex="-1" id="error-summary">
      <div>${keys.length}개 항목을 확인해 주세요.</div>
      <ul>
        ${keys.map(k => `<li><a href="#field-${escapeHtml(k)}">${escapeHtml(errors[k])}</a></li>`).join('')}
      </ul>
    </div>
  `;
}

function errHtml(errors, key) {
  if (!errors[key]) return '';
  return `<div class="field__error" id="err-${escapeHtml(key)}"><svg aria-hidden="true"><use href="assets/img/icons.svg#i-alert"></use></svg><span>${escapeHtml(errors[key])}</span></div>`;
}

function birthPreviewText(raw) {
  const ymd = normalizeBirthDate(raw);
  if (!ymd) return '';
  const age = ageOn(ymd);
  return `${fmtFull(ymd)} (만 ${age}세)`;
}

function renderStep(errors = {}) {
  const stepperEl = document.getElementById('apply-stepper');
  const card = document.getElementById('apply-card');
  if (!card || !program) return;

  renderStepper(stepperEl, step, 4);
  const phone = getOrgPhone();

  // 0단계: 신청 전 안내
  if (step === 0) {
    card.innerHTML = `
      <h1 class="apply-card__title">${safeKoreanHtml('참여 희망 신청을 시작할까요?')}</h1>
      <div class="callout">
        <svg aria-hidden="true"><use href="assets/img/icons.svg#i-info"></use></svg>
        <p>${safeKoreanHtml('온라인 신청은 최종 등록이 아니라 참여 희망 접수예요. 신청서를 보내주시면 담당자가 직접 연락드려 상담과 등록 절차를 안내해 드려요.')}</p>
      </div>
      <ul class="prose" style="padding-left:1.25em">
        <li>${safeKoreanHtml('작성 시간은 약 2분 정도 걸려요.')}</li>
        <li>${safeKoreanHtml('입력하신 내용은 신청이 끝날 때까지 임시로 기억해요.')}</li>
        <li>${safeKoreanHtml('온라인 입력이 어려우시면 전화로도 바로 신청하실 수 있어요.')}</li>
      </ul>
      <div class="apply-nav">
        <a class="btn btn--tel" href="${telHref(phone)}">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
          전화로 신청
        </a>
        <button type="button" class="btn btn--primary btn--lg" id="btn-next">신청 시작하기</button>
      </div>
    `;
    document.getElementById('btn-next').addEventListener('click', () => { step = 1; renderStep(); focusHeading(); });
    return;
  }

  // 1단계: 복지관 등록 여부 & 신청인 구분
  if (step === 1) {
    const regOpts = [
      { v: 'Y', t: '등록되어 있어요', s: '강동어울림복지관을 이용 중이거나 등록한 적이 있어요.' },
      { v: 'N', t: '처음이에요 (미등록)', s: '복지관 이용이 처음이에요. 담당자가 초기상담을 안내해 드려요.' },
      { v: 'U', t: '잘 모르겠어요', s: '괜찮아요. 담당자가 확인해 드릴게요.' },
    ];
    const typeOpts = [
      { v: 'SELF', t: '본인' },
      { v: 'FAMILY', t: '가족·보호자' },
      { v: 'ORG', t: '기관 담당자' },
    ];
    card.innerHTML = `
      <h1 class="apply-card__title">${safeKoreanHtml('복지관에 등록되어 있으신가요?')}</h1>
      ${renderErrorSummary(errors)}
      <fieldset class="choice-group" id="field-registered">
        <legend>복지관 등록 여부 <span class="req-text">필수</span></legend>
        <div class="choice-list">
          ${regOpts.map(o => `
            <label class="choice choice--big">
              <input type="radio" name="registered" value="${o.v}" ${formData.registered === o.v ? 'checked' : ''}>
              <span class="choice__text">
                <span>${escapeHtml(o.t)}</span>
                <span class="choice__sub">${safeKoreanHtml(o.s)}</span>
              </span>
            </label>
          `).join('')}
        </div>
        ${errHtml(errors, 'registered')}
      </fieldset>

      <fieldset class="choice-group" id="field-applicantType">
        <legend>누가 신청하시나요? <span class="req-text">필수</span></legend>
        <div class="choice-list choice-list--row">
          ${typeOpts.map(o => `
            <label class="choice">
              <input type="radio" name="applicantType" value="${o.v}" ${formData.applicantType === o.v ? 'checked' : ''}>
              <span>${escapeHtml(o.t)}</span>
            </label>
          `).join('')}
        </div>
        ${errHtml(errors, 'applicantType')}
      </fieldset>

      <div class="apply-nav">
        <button type="button" class="btn btn--secondary" id="btn-prev">이전</button>
        <button type="button" class="btn btn--primary" id="btn-next">다음 단계</button>
      </div>
    `;
    bindStep1();
    return;
  }

  // 2단계: 기본 인적사항
  if (step === 2) {
    const birthYMD = normalizeBirthDate(formData.birthDate);
    const under14 = Boolean(birthYMD && isUnder14(birthYMD));
    const disTypes = (meta && meta.disabilityTypes) || [
      '지체','뇌병변','시각','청각','언어','지적','자폐성','정신',
      '신장','심장','호흡기','간','안면','장루·요루','뇌전증','잘 모름/기타',
    ];
    const relOpts = ['부모', '조부모', '형제·자매', '기타 가족', '법정대리인', '기관 담당자'];

    card.innerHTML = `
      <h1 class="apply-card__title">${safeKoreanHtml('참여자 기본 정보를 입력해 주세요')}</h1>
      ${renderErrorSummary(errors)}

      <div class="field" id="field-name">
        <label class="field__label" for="input-name">참여자 이름 <span class="req-text">필수</span></label>
        <input id="input-name" class="input" type="text" autocomplete="name" maxlength="20"
               placeholder="예: 홍길동" value="${escapeHtml(formData.name)}"
               aria-invalid="${errors.name ? 'true' : 'false'}"
               ${errors.name ? 'aria-describedby="err-name"' : ''}>
        ${errHtml(errors, 'name')}
      </div>

      <div class="field" id="field-phone">
        <label class="field__label" for="input-phone">연락받을 전화번호 <span class="req-text">필수</span></label>
        <input id="input-phone" class="input" type="tel" inputmode="numeric" autocomplete="tel" maxlength="13"
               placeholder="예: 010-1234-5678" value="${escapeHtml(formatPhone(formData.phone))}"
               aria-invalid="${errors.phone ? 'true' : 'false'}"
               ${errors.phone ? 'aria-describedby="err-phone"' : ''}>
        <div class="field__hint">담당자가 연락드릴 번호를 입력해 주세요.</div>
        ${errHtml(errors, 'phone')}
      </div>

      <div class="field" id="field-birthDate">
        <label class="field__label" for="input-birthDate">참여자 생년월일 8자리 <span class="req-text">필수</span></label>
        <input id="input-birthDate" class="input" type="text" inputmode="numeric" maxlength="10"
               placeholder="예: 19850315" value="${escapeHtml(digits(formData.birthDate))}"
               aria-invalid="${errors.birthDate ? 'true' : 'false'}"
               aria-describedby="birth-preview${errors.birthDate ? ' err-birthDate' : ''}">
        <div id="birth-preview" class="${birthYMD ? 'field__ok' : 'field__hint'}">
          ${birthYMD ? `<svg aria-hidden="true"><use href="assets/img/icons.svg#i-check-circle"></use></svg><span>${escapeHtml(birthPreviewText(formData.birthDate))}</span>` : '숫자 8자리만 입력하시면 돼요. (예: 19850315)'}
        </div>
        ${errHtml(errors, 'birthDate')}
      </div>

      <fieldset class="choice-group field" id="field-hasDisability">
        <legend>장애 유무 <span class="req-text">필수</span></legend>
        <div class="choice-list choice-list--row">
          ${[
            { v: 'Y', t: '있음' },
            { v: 'N', t: '없음' },
            { v: 'U', t: '답하지 않을래요' },
          ].map(o => `
            <label class="choice">
              <input type="radio" name="hasDisability" value="${o.v}" ${formData.hasDisability === o.v ? 'checked' : ''}>
              <span>${escapeHtml(o.t)}</span>
            </label>
          `).join('')}
        </div>
        ${errHtml(errors, 'hasDisability')}
      </fieldset>

      <div class="field" id="field-disabilityType" ${formData.hasDisability === 'Y' ? '' : 'hidden'}>
        <label class="field__label" for="input-disabilityType">장애 유형 <span class="req-text">필수</span></label>
        <select id="input-disabilityType" class="select" aria-invalid="${errors.disabilityType ? 'true' : 'false'}">
          <option value="">장애 유형을 선택해 주세요</option>
          ${disTypes.map(t => `<option value="${escapeHtml(t)}" ${formData.disabilityType === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select>
        ${errHtml(errors, 'disabilityType')}
      </div>

      <div id="guardian-section" ${under14 ? '' : 'hidden'} style="display:grid;gap:var(--space-4);padding:var(--space-4);border-radius:var(--radius-md);background:var(--blue-25);border:1px solid var(--blue-200)">
        <div class="callout">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-info"></use></svg>
          <p>${safeKoreanHtml('만 14세 미만 참여자는 법정대리인(보호자) 정보가 필요해요.')}</p>
        </div>
        <div class="field" id="field-guardianName">
          <label class="field__label" for="input-guardianName">보호자 이름 <span class="req-text">필수</span></label>
          <input id="input-guardianName" class="input" type="text" maxlength="20"
                 value="${escapeHtml(formData.guardianName)}" aria-invalid="${errors.guardianName ? 'true' : 'false'}">
          ${errHtml(errors, 'guardianName')}
        </div>
        <div class="field" id="field-guardianPhone">
          <label class="field__label" for="input-guardianPhone">보호자 전화번호 <span class="req-text">필수</span></label>
          <input id="input-guardianPhone" class="input" type="tel" inputmode="numeric" maxlength="13"
                 placeholder="예: 010-1234-5678" value="${escapeHtml(formatPhone(formData.guardianPhone))}"
                 aria-invalid="${errors.guardianPhone ? 'true' : 'false'}">
          ${errHtml(errors, 'guardianPhone')}
        </div>
        <div class="field" id="field-guardianRelation">
          <label class="field__label" for="input-guardianRelation">참여자와의 관계 <span class="req-text">필수</span></label>
          <select id="input-guardianRelation" class="select" aria-invalid="${errors.guardianRelation ? 'true' : 'false'}">
            <option value="">관계를 선택해 주세요</option>
            ${relOpts.map(r => `<option value="${escapeHtml(r)}" ${formData.guardianRelation === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
          </select>
          ${errHtml(errors, 'guardianRelation')}
        </div>
      </div>

      <div class="apply-nav">
        <button type="button" class="btn btn--secondary" id="btn-prev">이전</button>
        <button type="button" class="btn btn--primary" id="btn-next">다음 단계</button>
      </div>
    `;
    bindStep2();
    return;
  }

  // 3단계: 문의 내용 + 개인정보/민감정보 별도 동의
  if (step === 3) {
    const birthYMD = normalizeBirthDate(formData.birthDate);
    const under14 = Boolean(birthYMD && isUnder14(birthYMD));
    const needSensitive = formData.hasDisability === 'Y';

    card.innerHTML = `
      <h1 class="apply-card__title">${safeKoreanHtml('궁금한 점과 동의를 확인해 주세요')}</h1>
      ${renderErrorSummary(errors)}

      <div class="field" id="field-inquiry">
        <label class="field__label" for="input-inquiry">문의 내용 <span class="opt-text">선택</span></label>
        <textarea id="input-inquiry" class="textarea" maxlength="500"
                  placeholder="예: 휠체어 이용이 가능한가요? / 오후 2시 이후에 연락 부탁드려요.">${escapeHtml(formData.inquiry)}</textarea>
        <div class="counter" id="inquiry-counter">${formData.inquiry.length} / 500자</div>
        ${errHtml(errors, 'inquiry')}
      </div>

      <div class="consent-box" id="field-consentPrivacy">
        <label class="choice">
          <input type="checkbox" id="chk-privacy" ${formData.consentPrivacy ? 'checked' : ''}>
          <span><strong>[필수]</strong> 개인정보 수집·이용에 동의해요</span>
        </label>
        <details class="disclosure">
          <summary>개인정보 수집·이용 내용 보기</summary>
          <div class="disclosure__body">
            <ul>
              <li><strong>수집 목적</strong>: 프로그램 참여 희망 접수 및 담당자 연락, 이용 안내</li>
              <li><strong>수집 항목</strong>: 이름, 전화번호, 생년월일, 복지관 등록 여부, 문의 내용${under14 ? ' (만 14세 미만 보호자 이름·전화번호·관계 포함)' : ''}</li>
              <li><strong>보유 기간</strong>: 접수일로부터 1년 (기간 경과 후 지체 없이 파기)</li>
              <li>동의를 거부할 수 있으며, 거부 시 온라인 신청은 어렵지만 전화(${escapeHtml(phone)})로 신청하실 수 있어요.</li>
            </ul>
          </div>
        </details>
        ${errHtml(errors, 'consentPrivacy')}
      </div>

      ${needSensitive ? `
        <div class="consent-box" id="field-consentSensitive">
          <label class="choice">
            <input type="checkbox" id="chk-sensitive" ${formData.consentSensitive ? 'checked' : ''}>
            <span><strong>[필수]</strong> 민감정보(장애 정보) 처리에 동의해요</span>
          </label>
          <details class="disclosure">
            <summary>민감정보 처리 내용 보기</summary>
            <div class="disclosure__body">
              <ul>
                <li><strong>처리 목적</strong>: 이용자 특성에 맞는 프로그램 안내 및 참여 지원</li>
                <li><strong>처리 항목</strong>: 장애 유무, 장애 유형</li>
                <li><strong>보유 기간</strong>: 접수일로부터 1년</li>
                <li>동의를 거부할 수 있으며, 이전 단계에서 ‘답하지 않을래요’를 선택하시면 장애 정보 없이 신청하실 수 있어요.</li>
              </ul>
            </div>
          </details>
          ${errHtml(errors, 'consentSensitive')}
        </div>
      ` : ''}

      ${under14 ? `
        <div class="consent-box" id="field-consentGuardian">
          <label class="choice">
            <input type="checkbox" id="chk-guardian" ${formData.consentGuardian ? 'checked' : ''}>
            <span><strong>[필수]</strong> 만 14세 미만 참여자의 법정대리인(보호자)으로서 위 내용에 동의해요</span>
          </label>
          ${errHtml(errors, 'consentGuardian')}
        </div>
      ` : ''}

      <!-- 스팸 방지 허니팟 -->
      <div class="hp-field" aria-hidden="true">
        <label for="hp-website">웹사이트</label>
        <input id="hp-website" type="text" tabindex="-1" autocomplete="off" value="${escapeHtml(formData.hp)}">
      </div>

      <div class="apply-nav">
        <button type="button" class="btn btn--secondary" id="btn-prev">이전</button>
        <button type="button" class="btn btn--primary" id="btn-next">입력 내용 확인</button>
      </div>
    `;
    bindStep3();
    return;
  }

  // 4단계: 입력 요약 확인 + 제출
  if (step === 4) {
    const regMap = { Y: '등록되어 있어요', N: '처음이에요 (미등록)', U: '잘 모르겠어요' };
    const typeMap = { SELF: '본인', FAMILY: '가족·보호자', ORG: '기관 담당자' };
    const disMap = { Y: `있음 (${formData.disabilityType})`, N: '없음', U: '답하지 않음' };
    const birthYMD = normalizeBirthDate(formData.birthDate);
    const under14 = Boolean(birthYMD && isUnder14(birthYMD));

    card.innerHTML = `
      <h1 class="apply-card__title">${safeKoreanHtml('입력하신 내용이 맞는지 확인해 주세요')}</h1>
      <div class="summary-list">
        <div class="summary-section">
          <div class="summary-section__head">
            <span class="summary-section__title">1단계 · 등록 여부</span>
            <button type="button" class="btn btn--ghost btn--sm" data-edit-step="1">수정</button>
          </div>
          <dl class="info-dl">
            <div class="info-dl__row"><dt>복지관 등록</dt><dd>${escapeHtml(regMap[formData.registered] || '-')}</dd></div>
            <div class="info-dl__row"><dt>신청인</dt><dd>${escapeHtml(typeMap[formData.applicantType] || '-')}</dd></div>
          </dl>
        </div>

        <div class="summary-section">
          <div class="summary-section__head">
            <span class="summary-section__title">2단계 · 기본 정보</span>
            <button type="button" class="btn btn--ghost btn--sm" data-edit-step="2">수정</button>
          </div>
          <dl class="info-dl">
            <div class="info-dl__row"><dt>이름</dt><dd>${escapeHtml(formData.name)}</dd></div>
            <div class="info-dl__row"><dt>전화번호</dt><dd>${escapeHtml(formatPhone(formData.phone))}</dd></div>
            <div class="info-dl__row"><dt>생년월일</dt><dd>${escapeHtml(birthPreviewText(formData.birthDate))}</dd></div>
            <div class="info-dl__row"><dt>장애 정보</dt><dd>${escapeHtml(disMap[formData.hasDisability] || '-')}</dd></div>
            ${under14 ? `
              <div class="info-dl__row"><dt>보호자</dt><dd>${escapeHtml(formData.guardianName)} (${escapeHtml(formData.guardianRelation)}) · ${escapeHtml(formatPhone(formData.guardianPhone))}</dd></div>
            ` : ''}
          </dl>
        </div>

        <div class="summary-section">
          <div class="summary-section__head">
            <span class="summary-section__title">3단계 · 문의 및 동의</span>
            <button type="button" class="btn btn--ghost btn--sm" data-edit-step="3">수정</button>
          </div>
          <dl class="info-dl">
            <div class="info-dl__row"><dt>문의 내용</dt><dd>${formData.inquiry ? escapeHtml(formData.inquiry) : '없음'}</dd></div>
            <div class="info-dl__row"><dt>개인정보 동의</dt><dd>동의함</dd></div>
            ${formData.hasDisability === 'Y' ? `<div class="info-dl__row"><dt>민감정보 동의</dt><dd>동의함</dd></div>` : ''}
          </dl>
        </div>
      </div>

      ${submitError ? `
        <div class="error-summary" role="alert" tabindex="-1" id="submit-error-box">
          <div>${escapeHtml(submitError.message)}</div>
          <div class="btn-row" style="margin-top:var(--space-2)">
            <a class="btn btn--tel btn--sm" href="${telHref(phone)}">
              <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
              ${escapeHtml(program.teamName || '담당 부서')} (${escapeHtml(phone)}) 전화 신청
            </a>
          </div>
        </div>
      ` : ''}

      <div class="apply-nav">
        <button type="button" class="btn btn--secondary" id="btn-prev" ${submitting ? 'disabled' : ''}>이전</button>
        <button type="button" class="btn btn--primary btn--lg${submitting ? ' is-loading' : ''}" id="btn-submit" ${submitting ? 'disabled' : ''}>
          ${submitting ? '<span class="spinner" aria-hidden="true"></span> 보내는 중이에요…' : (submitError ? '다시 신청하기' : '신청하기')}
        </button>
      </div>
    `;
    bindStep4();
    return;
  }

  // 5단계: 접수 완료
  if (step === 5 && receipt) {
    const teamPhone = receipt.teamPhone || phone;
    const teamName = receipt.teamName || program.teamName || '담당';
    card.innerHTML = `
      <div class="done-box">
        <svg class="done-check" viewBox="0 0 60 60" aria-hidden="true">
          <circle class="done-check__circle" cx="30" cy="30" r="26" fill="#E9F6EF" stroke="#1F7A4D" stroke-width="4"/>
          <path class="done-check__mark" d="m18 31 8 8 16-18" fill="none" stroke="#1F7A4D" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <h1 class="apply-card__title">${safeKoreanHtml('참여 희망 신청이 접수되었어요!')}</h1>
        <div class="app-id-pill" aria-label="접수번호">접수번호 ${escapeHtml(receipt.appId)}</div>
        <p>${safeKoreanHtml(`${teamName} 담당자가 2일 이내(근무일 기준)에 직접 연락드릴게요.`)}</p>
        <div class="callout" style="text-align:left;width:100%">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
          <p>${safeKoreanHtml(`궁금한 점이 있으시면 ${teamName} (${teamPhone})으로 편하게 전화해 주세요.`)}</p>
        </div>
        <div class="btn-row" style="width:100%">
          <a class="btn btn--primary" href="programs.html">다른 프로그램 보기</a>
          <a class="btn btn--tel" href="${telHref(teamPhone)}">
            <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
            담당 부서 전화
          </a>
        </div>
      </div>
    `;
  }
}

function focusHeading() {
  const h = document.querySelector('#apply-card h1');
  if (h) {
    h.tabIndex = -1;
    h.focus();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function focusFirstError(errors) {
  const sum = document.getElementById('error-summary');
  if (sum) {
    sum.focus();
    sum.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const firstKey = Object.keys(errors)[0];
  const el = document.getElementById(`input-${firstKey}`) || document.getElementById(`field-${firstKey}`);
  if (el) el.focus();
}

function bindStep1() {
  document.querySelectorAll('input[name="registered"]').forEach(el => {
    el.addEventListener('change', () => { formData.registered = el.value; saveDraft(); });
  });
  document.querySelectorAll('input[name="applicantType"]').forEach(el => {
    el.addEventListener('change', () => { formData.applicantType = el.value; saveDraft(); });
  });
  document.getElementById('btn-prev').addEventListener('click', () => { step = 0; renderStep(); focusHeading(); });
  document.getElementById('btn-next').addEventListener('click', () => {
    const errors = validateStep(1, formData);
    if (Object.keys(errors).length) { renderStep(errors); focusFirstError(errors); return; }
    step = 2; renderStep(); focusHeading();
  });
}

function bindStep2() {
  const nameEl = document.getElementById('input-name');
  const phoneEl = document.getElementById('input-phone');
  const birthEl = document.getElementById('input-birthDate');
  const birthPreview = document.getElementById('birth-preview');
  const disWrap = document.getElementById('field-disabilityType');
  const disSelect = document.getElementById('input-disabilityType');
  const guardianSec = document.getElementById('guardian-section');
  const gName = document.getElementById('input-guardianName');
  const gPhone = document.getElementById('input-guardianPhone');
  const gRel = document.getElementById('input-guardianRelation');

  nameEl.addEventListener('input', () => { formData.name = nameEl.value; saveDraft(); });
  phoneEl.addEventListener('input', () => {
    const formatted = formatPhone(phoneEl.value);
    phoneEl.value = formatted;
    formData.phone = cleanPhoneDigits(formatted);
    saveDraft();
  });
  birthEl.addEventListener('input', () => {
    const d = digits(birthEl.value).slice(0, 8);
    birthEl.value = d;
    formData.birthDate = d;
    saveDraft();
    const ymd = normalizeBirthDate(d);
    if (ymd) {
      birthPreview.className = 'field__ok';
      birthPreview.innerHTML = `<svg aria-hidden="true"><use href="assets/img/icons.svg#i-check-circle"></use></svg><span>${escapeHtml(birthPreviewText(d))}</span>`;
      guardianSec.hidden = !isUnder14(ymd);
    } else {
      birthPreview.className = 'field__hint';
      birthPreview.textContent = '숫자 8자리만 입력하시면 돼요. (예: 19850315)';
      guardianSec.hidden = true;
    }
  });

  document.querySelectorAll('input[name="hasDisability"]').forEach(el => {
    el.addEventListener('change', () => {
      formData.hasDisability = el.value;
      if (el.value !== 'Y') {
        formData.disabilityType = '';
        formData.consentSensitive = false;
      }
      disWrap.hidden = el.value !== 'Y';
      saveDraft();
    });
  });

  disSelect.addEventListener('change', () => { formData.disabilityType = disSelect.value; saveDraft(); });
  gName.addEventListener('input', () => { formData.guardianName = gName.value; saveDraft(); });
  gPhone.addEventListener('input', () => {
    const formatted = formatPhone(gPhone.value);
    gPhone.value = formatted;
    formData.guardianPhone = cleanPhoneDigits(formatted);
    saveDraft();
  });
  gRel.addEventListener('change', () => { formData.guardianRelation = gRel.value; saveDraft(); });

  const syncStep2FromDom = () => {
    formData.name = nameEl.value;
    formData.phone = cleanPhoneDigits(phoneEl.value);
    formData.birthDate = digits(birthEl.value).slice(0, 8);
    const checkedDis = document.querySelector('input[name="hasDisability"]:checked');
    if (checkedDis) formData.hasDisability = checkedDis.value;
    if (formData.hasDisability === 'Y') formData.disabilityType = disSelect.value;
    formData.guardianName = gName.value;
    formData.guardianPhone = cleanPhoneDigits(gPhone.value);
    formData.guardianRelation = gRel.value;
    saveDraft();
  };

  document.getElementById('btn-prev').addEventListener('click', () => { syncStep2FromDom(); step = 1; renderStep(); focusHeading(); });
  document.getElementById('btn-next').addEventListener('click', () => {
    syncStep2FromDom();
    const errors = validateStep(2, formData);
    if (Object.keys(errors).length) { renderStep(errors); focusFirstError(errors); return; }
    step = 3; renderStep(); focusHeading();
  });
}

function bindStep3() {
  const inq = document.getElementById('input-inquiry');
  const cnt = document.getElementById('inquiry-counter');
  const chkPriv = document.getElementById('chk-privacy');
  const chkSens = document.getElementById('chk-sensitive');
  const chkGuard = document.getElementById('chk-guardian');
  const hpEl = document.getElementById('hp-website');

  inq.addEventListener('input', () => {
    formData.inquiry = inq.value;
    cnt.textContent = `${inq.value.length} / 500자`;
    saveDraft();
  });
  chkPriv.addEventListener('change', () => { formData.consentPrivacy = chkPriv.checked; saveDraft(); });
  if (chkSens) chkSens.addEventListener('change', () => { formData.consentSensitive = chkSens.checked; saveDraft(); });
  if (chkGuard) chkGuard.addEventListener('change', () => { formData.consentGuardian = chkGuard.checked; saveDraft(); });
  if (hpEl) hpEl.addEventListener('input', () => { formData.hp = hpEl.value; });

  const syncStep3FromDom = () => {
    formData.inquiry = inq.value;
    formData.consentPrivacy = chkPriv.checked;
    if (chkSens) formData.consentSensitive = chkSens.checked;
    if (chkGuard) formData.consentGuardian = chkGuard.checked;
    if (hpEl) formData.hp = hpEl.value;
    saveDraft();
  };

  document.getElementById('btn-prev').addEventListener('click', () => { syncStep3FromDom(); step = 2; renderStep(); focusHeading(); });
  document.getElementById('btn-next').addEventListener('click', () => {
    syncStep3FromDom();
    const errors = validateStep(3, formData);
    if (Object.keys(errors).length) { renderStep(errors); focusFirstError(errors); return; }
    submitError = null;
    step = 4; renderStep(); focusHeading();
  });
}

function bindStep4() {
  document.querySelectorAll('[data-edit-step]').forEach(btn => {
    btn.addEventListener('click', () => {
      step = Number(btn.dataset.editStep);
      renderStep();
      focusHeading();
    });
  });
  document.getElementById('btn-prev').addEventListener('click', () => { step = 3; renderStep(); focusHeading(); });
  document.getElementById('btn-submit').addEventListener('click', handleSubmit);
}

async function handleSubmit() {
  if (submitting) return;
  const s1Err = validateStep(1, formData);
  if (Object.keys(s1Err).length) { step = 1; renderStep(s1Err); focusFirstError(s1Err); return; }
  const s2Err = validateStep(2, formData);
  if (Object.keys(s2Err).length) { step = 2; renderStep(s2Err); focusFirstError(s2Err); return; }
  const s3Err = validateStep(3, formData);
  if (Object.keys(s3Err).length) { step = 3; renderStep(s3Err); focusFirstError(s3Err); return; }

  submitting = true;
  submitError = null;
  renderStep();

  const birthYMD = normalizeBirthDate(formData.birthDate);
  const under14 = Boolean(birthYMD && isUnder14(birthYMD));
  const payload = {
    programId: program.id,
    programName: program.name || '',
    programTeam: program.teamName || program.team || '',
    programPhone: program.contactPhone || '',
    applicantType: formData.applicantType,
    name: formData.name.trim(),
    phone: cleanPhoneDigits(formData.phone),
    birthDate: birthYMD,
    hasDisability: formData.hasDisability,
    disabilityType: formData.hasDisability === 'Y' ? formData.disabilityType : '',
    registered: formData.registered,
    inquiry: formData.inquiry.trim(),
    guardianName: under14 ? formData.guardianName.trim() : '',
    guardianPhone: under14 ? cleanPhoneDigits(formData.guardianPhone) : '',
    guardianRelation: under14 ? formData.guardianRelation : '',
    consentPrivacy: formData.consentPrivacy ? 'Y' : 'N',
    consentSensitive: formData.hasDisability === 'Y' ? (formData.consentSensitive ? 'Y' : 'N') : '',
  };

  try {
    const elapsedMs = Math.max(0, Date.now() - enteredAt);
    receipt = await submitApplication(payload, formData.hp, elapsedMs);
    clearDraft();
    submitting = false;
    submitError = null;
    step = 5;
    renderStep();
    focusHeading();
  } catch (err) {
    submitting = false;
    const msg = (err && err.message) || '신청서를 보내지 못했어요. 잠시 후 다시 시도하거나 전화로 문의해 주세요.';
    submitError = { message: msg, code: (err && err.code) || 'ERROR' };
    renderStep();
    const errBox = document.getElementById('submit-error-box');
    if (errBox) {
      errBox.focus();
      errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    showToast(msg, 'error');
  }
}

function renderBlocked(title, desc) {
  const card = document.getElementById('apply-card');
  const phone = getOrgPhone();
  if (!card) return;
  card.innerHTML = `
    <div class="state-box" style="border:0;padding:var(--space-4) 0">
      <img src="assets/img/illust/empty.svg" alt="" width="192" height="144">
      <div class="state-box__title">${escapeHtml(title)}</div>
      <p>${safeKoreanHtml(desc)}</p>
      <div class="btn-row">
        <a class="btn btn--primary" href="programs.html">다른 프로그램 보기</a>
        <a class="btn btn--tel" href="${telHref(phone)}">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
          ${escapeHtml(phone)} 전화하기
        </a>
      </div>
    </div>
  `;
}

async function init() {
  initChrome();
  const id = new URLSearchParams(window.location.search).get('id');
  meta = await getMeta({ onUpdate: (f) => { meta = f; initChrome(f); } });
  initChrome(meta);

  if (!id) {
    renderBlocked('선택된 프로그램이 없어요', '먼저 참여하고 싶은 프로그램을 선택해 주세요.');
    return;
  }

  try {
    program = await getProgramById(id);
    renderProgramBar();
    if (meta && meta.applyOpen === false) {
      renderBlocked('현재 온라인 접수를 잠시 쉬고 있어요', '전화로 문의하시면 친절히 안내해 드릴게요.');
      return;
    }
    if (!program.canApply) {
      renderBlocked(program.applyBlockedReason || '지금은 신청할 수 없어요', '다른 프로그램을 둘러보시거나 담당 부서로 전화 문의해 주세요.');
      return;
    }
    loadDraft(program.id);
    renderStep();
  } catch (err) {
    renderBlocked(
      err && err.code === 'NOT_FOUND' ? '프로그램을 찾을 수 없어요' : '잠시 연결이 원활하지 않아요',
      '잠시 후 다시 시도하시거나 복지관 대표전화로 문의해 주세요.'
    );
  }
}

init();
