/** 中心服务器通知（更新、公告） */

async function loadCentralNotifications() {
  const container = document.getElementById('central-notifications');
  if (!container) return;

  try {
    const data = await api('/central/notifications');
    const items = [];

    const upd = data.update || {};
    if (upd.enabled && (upd.title || upd.body || upd.version)) {
      const title = upd.title || `新版本 ${upd.version || ''}`.trim();
      const link = upd.download_url
        ? `<a href="${escapeAttr(upd.download_url)}" target="_blank" rel="noopener">下载更新</a>`
        : '';
      items.push(`
        <div class="central-notice central-notice-update">
          <div class="central-notice-title">${escapeHtml(title)}</div>
          <div>${escapeHtml(upd.body || '')}</div>
          ${link ? `<div style="margin-top:6px">${link}</div>` : ''}
        </div>
      `);
    }

    (data.announcements || []).forEach((a) => {
      if (!a?.title && !a?.body) return;
      const link = a.url
        ? `<a href="${escapeAttr(a.url)}" target="_blank" rel="noopener">查看详情</a>`
        : '';
      items.push(`
        <div class="central-notice">
          <div class="central-notice-title">${escapeHtml(a.title || '公告')}</div>
          <div>${escapeHtml(a.body || '')}</div>
          ${link ? `<div style="margin-top:6px">${link}</div>` : ''}
        </div>
      `);
    });

    if (!items.length) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }
    container.innerHTML = items.join('');
    container.classList.remove('hidden');
  } catch {
    container.classList.add('hidden');
    container.innerHTML = '';
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
