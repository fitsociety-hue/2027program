/**
 * stepper.js — 단계형 신청서 진행 표시
 */
import { escapeHtml } from '../utils/korean.js';

const STEP_LABELS = ['등록 여부', '기본 정보', '문의 및 동의', '확인 및 신청'];

export function renderStepper(el, currentStep, totalSteps = 4) {
  if (!el) return;
  if (currentStep < 1 || currentStep > totalSteps) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const label = STEP_LABELS[currentStep - 1] || '';
  const items = [];
  for (let i = 1; i <= totalSteps; i++) {
    const cls = i < currentStep ? 'stepper__item is-done' : 'stepper__item';
    const cur = i === currentStep ? ' aria-current="step"' : '';
    items.push(`<li class="${cls}"${cur}><span class="sr-only">${i}단계 ${escapeHtml(STEP_LABELS[i - 1] || '')}</span></li>`);
  }
  el.innerHTML = `
    <div class="stepper" role="group" aria-label="신청 진행 단계">
      <div class="stepper__text">${currentStep}단계 / ${totalSteps}단계 · ${escapeHtml(label)}</div>
      <ol class="stepper__list">${items.join('')}</ol>
    </div>
  `;
}
