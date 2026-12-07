# 강동어울림복지관 2027 프로그램 안내 · 신청 홈페이지

강동어울림복지관의 2027년 프로그램을 **발달장애인, 65세 이상 어르신, 시각·청각·지체장애인 및 보호자** 모두가 쉽고 빠르게 찾고 온라인으로 참여 희망을 신청할 수 있도록 제작한 정적 웹 + Google Apps Script(GAS) 기반 서비스입니다.

- **공개 사이트 (GitHub Pages `main` / `root`)**: `https://fitsociety-hue.github.io/2027program/`
- **저장소**: `https://github.com/fitsociety-hue/2027program`
- **연동 GAS 공개 API URL**: `assets/js/config.js`에 설정 완료

---

## 주요 특징

1. **접근성(KWCAG 2.2) · 발달장애인/어르신 배려**
   - 헤더 상시 노출 접근성 툴바: **글자 크기 3단계(100%/115%/130%)**, **고대비 화면**, **투명 효과 끄기**
   - **쉬운 설명** 탭 + 브라우저 음성 읽기(**소리내어 듣기**)
   - **한글 줄바꿈 최적화**: `word-break: keep-all`, `text-wrap: balance/pretty`, 고아 단어 방지(`noOrphan`), 숫자·단위 묶음(`protectUnits`)
   - **한글 초성 검색** 지원 (예: `ㅁㅅ` → 미술교실)
   - **단계형 신청서**: 달력 대신 8자리 숫자 생년월일 입력, 만 14세 미만 보호자 자동 표시, 민감정보(장애 정보) 별도 동의
2. **성능 최적화**
   - 프레임워크·빌드 없는 순수 HTML/CSS/ES Module (JS 경량화, SVG 자체 제작)
   - Paperlogy 폰트 자체 호스팅(불필요 빈 글리프 제거 서브셋 woff2)
   - **SWR(`localStorage`) 캐시 + 서버 `CacheService` 90KB 분할 캐시**로 즉시 화면 표시 후 백그라운드 최신화

---

## 배포 절차

### 1. Google 스프레드시트 & 관리 콘솔(웹앱 B) 설정
1. 기관 공용 Google Workspace 계정으로 새 스프레드시트 `[DB] 강동어울림 프로그램안내 2027` 생성 후 주소창의 **스프레드시트 ID** 복사
2. 스프레드시트에서 `확장 프로그램 > Apps Script` 열기
3. `gas/admin-console/` 폴더의 파일들을 모두 Apps Script 프로젝트에 복사
   - `appsscript.json`, `Code.gs`, `Auth.gs`, `Programs.gs`, `Csv.gs`, `Applications.gs`, `Staff.gs`, `Settings.gs`, `Notify.gs`, `Util.gs`
   - HTML 파일: `index.html`, `styles.html`, `app.html`
4. `프로젝트 설정 > 스크립트 속성`에 아래 항목 추가:
   - `SPREADSHEET_ID`: 1단계에서 복사한 ID
   - `ORG_DOMAIN`: 기관 구글 워크스페이스 도메인 (예: `gde.or.kr`)
   - `SUPER_ADMINS`: 총괄관리자 이메일 (쉼표 구분)
   - `PUBLIC_SITE_URL`: `https://fitsociety-hue.github.io/2027program/`
5. Apps Script 편집기에서 `setupSheets` 실행(권한 승인) → `setupTriggers` 실행
6. `배포 > 새 배포 > 웹 앱`:
   - 실행: **나** / 액세스 권한: **강동어울림복지관의 모든 사용자**
   - 배포된 URL을 복사하여 스크립트 속성 `ADMIN_CONSOLE_URL`에 저장하고, `assets/js/config.js`의 `ADMIN_URL`에도 입력

### 2. 공개 API(웹앱 A) 배포 — 기존 웹앱 URL 연결
1. `https://script.google.com/macros/s/AKfycbyU27gAQaWAAk_gaJx91zCdU4cv-1QJMmmlECapFNW8k2TV4cUid-4-0suVXXqIEBSE/exec` 에 해당하는 Apps Script 프로젝트 열기
2. `gas/public-api/` 폴더의 파일들을 모두 복사 (`appsscript.json`, `Code.gs`, `Programs.gs`, `Apply.gs`, `Notify.gs`, `Util.gs`)
3. `프로젝트 설정 > 스크립트 속성`에 `SPREADSHEET_ID`, `ADMIN_CONSOLE_URL` 입력
4. `배포 > 배포 관리 > 기존 배포 편집 > 새 버전`으로 배포 (액세스 권한: **모든 사용자**, 실행: **나**)

### 3. GitHub Pages 배포
1. 이 폴더를 `https://github.com/fitsociety-hue/2027program`의 `main` 브랜치에 푸시:
   ```bash
   git push -u origin main
   ```
2. GitHub 저장소 `Settings > Pages`에서 **Deploy from a branch** → Branch **`main`**, Folder **`/ (root)`** → Save

> 🔒 **보안 주의**: 스프레드시트 ID, Google Chat 웹훅 URL, 관리자 이메일은 GitHub 저장소에 절대 커밋하지 마세요.
