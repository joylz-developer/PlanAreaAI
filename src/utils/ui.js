import { el } from '../dom.js';

let toastTimer = null;
export function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('opacity-0', 'translate-y-2');
  el.toast.classList.add('opacity-100', 'translate-y-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.add('opacity-0', 'translate-y-2');
    el.toast.classList.remove('opacity-100', 'translate-y-0');
  }, 2800);
}

export function copyText(text, successMsg) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(successMsg || 'Скопировано в буфер обмена');
  } catch {
    showToast('Не удалось скопировать');
  }
}
