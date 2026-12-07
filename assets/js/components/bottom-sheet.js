/**
 * bottom-sheet.js — 접근성 준수 바텀시트 (<dialog> 기반, 포커스 트랩 · ESC · 배경 클릭 · 복귀)
 */
export function createBottomSheet(dialogEl) {
  let opener = null;

  const open = (triggerEl) => {
    opener = triggerEl || document.activeElement;
    if (!dialogEl.open) {
      dialogEl.showModal();
    }
    const focusTarget = dialogEl.querySelector('[data-sheet-focus], .sheet__head button, button, input');
    if (focusTarget) focusTarget.focus();
  };

  const close = () => {
    if (dialogEl.open) {
      dialogEl.close();
    }
  };

  dialogEl.addEventListener('close', () => {
    if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
      opener.focus();
    }
  });

  // 백드롭 클릭 시 닫기
  dialogEl.addEventListener('click', (e) => {
    if (e.target === dialogEl) close();
  });

  dialogEl.querySelectorAll('[data-sheet-close]').forEach(btn => {
    btn.addEventListener('click', close);
  });

  return { open, close };
}
