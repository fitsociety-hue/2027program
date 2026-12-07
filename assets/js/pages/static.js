/**
 * static.js — 정적 안내 페이지(privacy, accessibility, 404) 공통 초기화
 */
import { getMeta } from '../api.js';
import { initChrome } from '../components/a11y-toolbar.js';

initChrome();
getMeta({ onUpdate: initChrome }).then(initChrome).catch(() => {});
