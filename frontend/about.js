// --- About modal (Velis-style; DevTool identity) ---

const ABOUT_COPYRIGHT_YEAR = 2026;
let aboutMetaCache = null;
let aboutBound = false;

function aboutLabel(key, fallback) {
  return typeof t === 'function' ? t(key) : fallback;
}

function closeAboutModal() {
  document.getElementById('about-modal')?.classList.add('hidden');
}

function fillAboutModal(meta) {
  const name = meta?.app_name || 'DevTool';
  const version = meta?.version || '0.0.0';
  const developer = (meta?.author && String(meta.author).trim()) || name;

  const nameEl = document.getElementById('about-modal-name');
  const versionEl = document.getElementById('about-modal-version');
  const developerEl = document.getElementById('about-modal-developer');
  const copyrightEl = document.getElementById('about-modal-copyright');
  const iconEl = document.getElementById('about-modal-icon');

  if (nameEl) nameEl.textContent = name;
  if (versionEl) {
    versionEl.textContent = `${aboutLabel('about.version', '版本')} ${version}`;
  }
  if (developerEl) {
    developerEl.textContent = `${aboutLabel('about.developer', '开发者')}：${developer}`;
  }
  if (copyrightEl) {
    copyrightEl.textContent = typeof t === 'function'
      ? t('about.copyright', { year: ABOUT_COPYRIGHT_YEAR, developer })
      : `版权所有 © ${ABOUT_COPYRIGHT_YEAR} ${developer}。保留所有权利。`;
  }
  if (iconEl) {
    iconEl.alt = aboutLabel('about.appIcon', '软件图标');
  }
}

async function loadAboutMeta() {
  if (aboutMetaCache) return aboutMetaCache;
  try {
    const data = await api('/app-config');
    const authorItem = (data.items || []).find((item) => item.key === 'author');
    aboutMetaCache = {
      app_name: data.app_name || 'DevTool',
      version: data.version || '0.0.0',
      author: authorItem?.value || '',
    };
  } catch {
    aboutMetaCache = { app_name: 'DevTool', version: '0.0.0', author: '' };
  }
  return aboutMetaCache;
}

async function openAboutModal() {
  const modal = document.getElementById('about-modal');
  if (!modal) return;
  fillAboutModal(aboutMetaCache || { app_name: 'DevTool', version: '…', author: '' });
  modal.classList.remove('hidden');
  const meta = await loadAboutMeta();
  if (!modal.classList.contains('hidden')) {
    fillAboutModal(meta);
  }
}

function bindAboutModal() {
  if (aboutBound) return;
  aboutBound = true;

  document.getElementById('desktop-title-brand')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void openAboutModal();
  });

  document.querySelectorAll('[data-close-about]').forEach((el) => {
    el.addEventListener('click', () => closeAboutModal());
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const modal = document.getElementById('about-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    closeAboutModal();
  });

  document.addEventListener('localechange', () => {
    if (aboutMetaCache) fillAboutModal(aboutMetaCache);
  });
}

window.openAboutModal = openAboutModal;
window.closeAboutModal = closeAboutModal;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindAboutModal);
} else {
  bindAboutModal();
}
