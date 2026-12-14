/**
 * validate.js — 프로그램 신청서 입력 검증
 */
import { digits, cleanPhoneDigits, parseYMD, ageOn, todayKST } from './format.js';

/** 8자리 생년월일('19850315' 또는 '1985-03-15') → 'YYYY-MM-DD' 또는 null */
export function normalizeBirthDate(raw) {
  const d = digits(raw);
  if (d.length !== 8) return null;
  const ymd = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const p = parseYMD(ymd);
  if (!p) return null;
  const today = todayKST();
  if (p.y < 1900 || ymd > today) return null;
  return ymd;
}

/** 전화번호 유효성 (휴대폰 010/011/016~019, 지역번호 02/031~064, 070 등 · +82 자동완성 호환) */
export function isValidKoreanPhone(raw) {
  const d = cleanPhoneDigits(raw);
  if (/^01[016789]\d{7,8}$/.test(d)) return true;
  if (/^02\d{7,8}$/.test(d)) return true;
  if (/^0[3-6][1-5]\d{7,8}$/.test(d)) return true;
  if (/^070\d{7,8}$/.test(d)) return true;
  return false;
}

/** 만 14세 미만 여부 */
export function isUnder14(birthYMD) {
  const age = ageOn(birthYMD);
  return Number.isFinite(age) && age < 14;
}

/** 이름 검증 (한글·영문·공백, 2~20자) */
export function validateName(raw, label = '이름') {
  const v = String(raw || '').trim();
  if (!v) return `${label}을 입력해 주세요.`;
  if (v.length < 2 || v.length > 20) return `${label}은 2자 이상 20자 이내로 입력해 주세요.`;
  if (!/^[가-힣a-zA-Z\s·.-]+$/.test(v)) return `${label}은 한글 또는 영문으로 입력해 주세요.`;
  return '';
}

/** 단계별 검증 (step: 1 | 2 | 3) — 반환: { fieldId: message } */
export function validateStep(step, data) {
  const errors = {};

  if (step === 1) {
    if (!['Y', 'N', 'U'].includes(data.registered)) {
      errors.registered = '복지관 등록 여부를 선택해 주세요.';
    }
    if (!['SELF', 'FAMILY', 'ORG'].includes(data.applicantType)) {
      errors.applicantType = '신청하시는 분을 선택해 주세요.';
    }
  }

  if (step === 2) {
    const nameErr = validateName(data.name, '이름');
    if (nameErr) errors.name = nameErr;

    if (!isValidKoreanPhone(data.phone)) {
      errors.phone = '연락 가능한 전화번호를 정확히 입력해 주세요. (예: 010-1234-5678)';
    }

    const birthYMD = normalizeBirthDate(data.birthDate);
    if (!birthYMD) {
      errors.birthDate = '생년월일 8자리를 정확히 입력해 주세요. (예: 19850315)';
    }

    if (!['Y', 'N', 'U'].includes(data.hasDisability)) {
      errors.hasDisability = '장애 유무를 선택해 주세요.';
    } else if (data.hasDisability === 'Y' && !String(data.disabilityType || '').trim()) {
      errors.disabilityType = '장애 유형을 선택해 주세요.';
    }

    if (birthYMD && isUnder14(birthYMD)) {
      const gNameErr = validateName(data.guardianName, '보호자 이름');
      if (gNameErr) errors.guardianName = gNameErr;
      if (!isValidKoreanPhone(data.guardianPhone)) {
        errors.guardianPhone = '보호자 전화번호를 정확히 입력해 주세요.';
      }
      if (!String(data.guardianRelation || '').trim()) {
        errors.guardianRelation = '참여자와의 관계를 선택해 주세요.';
      }
    }
  }

  if (step === 3) {
    const inq = String(data.inquiry || '');
    if (inq.length > 500) {
      errors.inquiry = '문의 내용은 500자 이내로 입력해 주세요.';
    }
    if (!data.consentPrivacy) {
      errors.consentPrivacy = '개인정보 수집·이용에 동의해 주세요.';
    }
    if (data.hasDisability === 'Y' && !data.consentSensitive) {
      errors.consentSensitive = '장애 정보를 입력하신 경우 민감정보 처리 동의가 필요합니다.';
    }
    const birthYMD = normalizeBirthDate(data.birthDate);
    if (birthYMD && isUnder14(birthYMD) && !data.consentGuardian) {
      errors.consentGuardian = '만 14세 미만 참여자는 법정대리인(보호자) 동의가 필요합니다.';
    }
  }

  return errors;
}

/** 전체 제출 전 검증 */
export function validateAll(data) {
  return {
    ...validateStep(1, data),
    ...validateStep(2, data),
    ...validateStep(3, data),
  };
}
