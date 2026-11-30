(() => {
  'use strict';

  const escapeHtml = (str) =>
    String(str).replace(/[&<>"']/g, (ch) => {
      const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      };
      return map[ch];
    });

  const getClientId = () => {
    let id = sessionStorage.getItem('lighthouse_client_id');
    if (!id) {
      id =
        (crypto.randomUUID && crypto.randomUUID()) ||
        `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem('lighthouse_client_id', id);
    }
    return id;
  };

  const CLIENT_ID = getClientId();
  const SHORT_TAG = CLIENT_ID.slice(-4).toUpperCase();

  // ---------------------------------------------------------------------------
  // Navigation, Reading Progress & Scroll Spy
  // ---------------------------------------------------------------------------
  const navToggle = document.getElementById('navToggle');
  const siteNav = document.getElementById('siteNav');
  const progressBar = document.getElementById('readingProgress');
  const navLinks = Array.from(document.querySelectorAll('.site-nav a'));

  navToggle?.addEventListener('click', () => {
    const isOpen = siteNav.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(isOpen));
  });

  navLinks.forEach((link) => {
    link.addEventListener('click', () => {
      siteNav.classList.remove('open');
      navToggle?.setAttribute('aria-expanded', 'false');
    });
  });

  const sections = navLinks
    .map((link) => document.querySelector(link.getAttribute('href')))
    .filter(Boolean);

  const updateScrollUI = () => {
    const scrollTop = window.scrollY;
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const pct =
      docHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)) : 0;
    if (progressBar) progressBar.style.width = `${pct}%`;

    let activeId = sections[0]?.id ?? '';
    for (const sec of sections) {
      if (sec.offsetTop - 130 <= scrollTop) {
        activeId = sec.id;
      }
    }
    navLinks.forEach((link) => {
      link.classList.toggle('active', link.getAttribute('href') === `#${activeId}`);
    });
  };

  window.addEventListener('scroll', updateScrollUI, { passive: true });
  updateScrollUI();

  const updateClocks = () => {
    const hhmm = new Date().toTimeString().slice(0, 5);
    ['clock01', 'clock02', 'clock03', 'clockUnified'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = hhmm;
    });
  };
  updateClocks();
  setInterval(updateClocks, 15000);

  // ---------------------------------------------------------------------------
  // Shared State + Reliable Sync (Immediate POST State + Smart Polling)
  // ---------------------------------------------------------------------------
  let serverState = {
    onlineCount: 1,
    waitingCount: 0,
    activeWatchersTotal: 0,
    companion: { status: 'idle', latestBlessing: null },
    nearby: { active: false, zoneText: '', hasGps: false, showZonePresence: false },
    help: { myRequest: null, incomingRequests: [] },
    mapMarkers: [],
  };

  const localDraft = {
    nearbyZoneText: '',
    nearbyGps: { enabled: false, loading: false, lat: null, lng: null, error: '' },
    nearbyProbeResult: null,
    helpNeed: '請幫我通知站務人員',
    helpLandmark: '',
    helpGps: { enabled: false, loading: false, lat: null, lng: null, error: '' },
    farewellNote: '祝你剩下這段路順利',
    blessingInput: '',
    blessingSaved: false,
    uniNearbyDrawerOpen: false,
    uniSosDrawerOpen: false,
    error01: '',
    error02: '',
    error03: '',
    errorUnified: '',
  };

  const companionScreen = document.getElementById('companionScreen');
  const nearbyScreen = document.getElementById('nearbyScreen');
  const helpScreen = document.getElementById('helpScreen');
  const unifiedScreen = document.getElementById('unifiedScreen');
  const sessionBadge01 = document.getElementById('sessionBadge01');
  const sessionBadgeUnified = document.getElementById('sessionBadgeUnified');
  const heroLiveCount = document.getElementById('heroLiveCount');

  const withPreservedFocus = (container, renderFn) => {
    if (!container) return;
    const active = document.activeElement;
    const activeId =
      active && container.contains(active) && active.tagName === 'INPUT'
        ? active.id
        : null;
    const selStart = activeId ? active.selectionStart : null;
    const selEnd = activeId ? active.selectionEnd : null;

    renderFn();

    if (activeId) {
      const next = document.getElementById(activeId);
      if (next) {
        next.focus();
        if (selStart !== null && selEnd !== null) {
          next.setSelectionRange(selStart, selEnd);
        }
      }
    }
  };

  const applyServerState = (nextState) => {
    if (!nextState) return;
    serverState = nextState;
    renderAll();
  };

  const postApi = async (url, payload = {}, errorKey = '') => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: CLIENT_ID, ...payload }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data.state) {
        applyServerState(data.state);
      }
      if (!data.ok && data.error && errorKey) {
        localDraft[errorKey] = data.error;
        renderAll();
      } else if (errorKey) {
        localDraft[errorKey] = '';
      }
      return data;
    } catch (err) {
      const msg = '連線暫時忙碌或通道已重置，請稍後再試或重新整理頁面。';
      if (errorKey) {
        localDraft[errorKey] = msg;
        renderAll();
      }
      console.error('API error:', url, err);
      return { ok: false, error: msg };
    }
  };

  const roundCoarse = (n) => Math.round(Math.round(n * 200) / 200 * 1000) / 1000;

  const toggleGeolocation = (targetKey) => {
    const gps = localDraft[targetKey];
    if (gps.enabled) {
      localDraft[targetKey] = {
        enabled: false,
        loading: false,
        lat: null,
        lng: null,
        error: '',
      };
      renderAll();
      return;
    }

    if (!navigator.geolocation) {
      gps.error = '此瀏覽器不支援定位，請直接輸入地點。';
      renderAll();
      return;
    }

    gps.loading = true;
    gps.error = '';
    renderAll();

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        localDraft[targetKey] = {
          enabled: true,
          loading: false,
          lat: roundCoarse(pos.coords.latitude),
          lng: roundCoarse(pos.coords.longitude),
          error: '',
        };
        renderAll();
      },
      (err) => {
        const reasons = {
          1: '未允許定位權限，改為手動輸入地點即可。',
          2: '目前無法取得裝置位置，請改用手動輸入。',
          3: '定位逾時，請再試一次或改用手動輸入。',
        };
        localDraft[targetKey] = {
          enabled: false,
          loading: false,
          lat: null,
          lng: null,
          error: reasons[err.code] || '定位失敗，請手動輸入地點。',
        };
        renderAll();
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  };

  // 共用片段：產生同行陪伴主卡 HTML（供 01 與整合畫面共用）
  const buildCompanionBodyHtml = (inputPrefix) => {
    const c = serverState.companion || { status: 'idle' };

    if (c.status === 'idle') {
      const blessingHtml = c.latestBlessing
        ? `
          <div class="sim-card" style="margin-top: 0.65rem;">
            <p style="font-size:0.78rem;color:var(--text-muted);">上一位夜歸者留下的祝福</p>
            <div class="sim-message reply">「${escapeHtml(c.latestBlessing)}」</div>
          </div>
        `
        : '';

      return {
        body: `
          <div>
            <div class="sim-header">
              <span class="sim-badge sim-badge-amber">即時在線 ${serverState.onlineCount} 人 · 免定位</span>
            </div>
            <div class="sim-card amber-border">
              <h4>目前有 ${serverState.onlineCount} 個人，也正在夜晚的路上。</h4>
              <p>找一位現在也在走夜路的人，互相打聲招呼；或留幾分鐘在線上陪伴別人走一段。</p>
            </div>
            ${blessingHtml}
          </div>
        `,
        actions: `
          <div class="sim-actions">
            <button class="sim-btn sim-btn-primary" data-c-action="joinWalker">開始匿名同行</button>
            <button class="sim-btn sim-btn-secondary" data-c-action="joinOnline">我可以在線上陪伴</button>
          </div>
        `,
      };
    }

    if (c.status === 'waiting') {
      const roleLabel = c.myRole === 'online' ? '線上陪伴者等待中' : '尋找夜歸同行者中';
      const blessingHtml = c.latestBlessing
        ? `
          <div class="sim-card" style="margin-top: 0.65rem;">
            <h4>目前還沒有其他夜歸者可配對</h4>
            <div class="sim-message reply">
              一位先前已抵達的夜歸者留給你：「${escapeHtml(c.latestBlessing)}」
            </div>
            <p style="margin-top:0.5rem;">你可以等另一位使用者上線配對，或先讀完留言收起手機。</p>
          </div>
        `
        : '';

      return {
        body: `
          <div>
            <div class="sim-header">
              <span class="sim-badge sim-badge-sky">${roleLabel}</span>
            </div>
            <div class="sim-card amber-border">
              <h4>等待另一位真實使用者加入…</h4>
              <p>目前等待佇列：${serverState.waitingCount} 人。當另一個人開啟頁面點選同行或陪伴，雙方會立刻配對成功。</p>
            </div>
            ${blessingHtml}
          </div>
        `,
        actions: `
          <div class="sim-actions">
            <button class="sim-btn sim-btn-ghost" data-c-action="cancel">取消等待</button>
          </div>
        `,
      };
    }

    if (c.status === 'paired') {
      const isOnlinePeer = c.peerRole === 'online';
      const headerBadge = isOnlinePeer
        ? '<span class="sim-badge sim-badge-sky">已配對 · 線上陪伴者</span>'
        : c.myRole === 'online'
          ? '<span class="sim-badge sim-badge-sky">已配對 · 你是線上陪伴者</span>'
          : '<span class="sim-badge sim-badge-amber">已配對一位夜歸者</span>';

      if (c.pairStage === 'matched') {
        const greetBtnLabel =
          c.myRole === 'online' ? '我在，陪你走一段' : '我也在路上，跟你打聲招呼';
        return {
          body: `
            <div>
              <div class="sim-header">${headerBadge}</div>
              <div class="sim-card amber-border">
                <h4>配對成功</h4>
                <p>你們是此刻同時在線的真實使用者，彼此看不到位置、路線與身分。</p>
              </div>
            </div>
          `,
          actions: `
            <div class="sim-actions">
              <button class="sim-btn sim-btn-primary" data-c-action="greet">${greetBtnLabel}</button>
              <button class="sim-btn sim-btn-ghost" data-c-action="leave">提前離開</button>
            </div>
          `,
        };
      }

      if (c.pairStage === 'greeted') {
        if (c.greeterIsMe) {
          return {
            body: `
              <div>
                <div class="sim-header">${headerBadge}</div>
                <div class="sim-card">
                  <h4>已送出第一句問候</h4>
                  <div class="sim-message">你已向對方說：「${escapeHtml(c.greetingText)}」</div>
                  <p style="margin-top:0.65rem;">正在等對方按下回應按鈕。只有對方真的按下，你才會看到回覆。</p>
                </div>
              </div>
            `,
            actions: `
              <div class="sim-actions">
                <button class="sim-btn sim-btn-ghost" data-c-action="leave">提前離開</button>
              </div>
            `,
          };
        }
        const replyBtnLabel =
          c.peerRole === 'online' ? '收到，謝謝你' : '收到，陪你走一段';
        return {
          body: `
            <div>
              <div class="sim-header">${headerBadge}</div>
              <div class="sim-card amber-border">
                <h4>你的同行者向你打招呼了</h4>
                <div class="sim-message">對方說：「${escapeHtml(c.greetingText)}」</div>
                <p style="margin-top:0.65rem;">按下回應後，對方就會知道你真的看到了他。</p>
              </div>
            </div>
          `,
          actions: `
            <div class="sim-actions">
              <button class="sim-btn sim-btn-sage" data-c-action="reply">${replyBtnLabel}</button>
              <button class="sim-btn sim-btn-ghost" data-c-action="leave">提前離開</button>
            </div>
          `,
        };
      }

      const leaveBtn =
        c.myRole === 'online'
          ? '<button class="sim-btn sim-btn-secondary" data-c-action="leave">我先下線了，祝你接下來一路順利</button>'
          : `
            <div class="sim-input-group">
              <span class="sim-input-label">抵達時想留給同行者的一句話：</span>
              <input class="sim-input" id="${inputPrefix}FarewellInput" data-farewell-input value="${escapeHtml(localDraft.farewellNote)}" maxlength="40" />
            </div>
            <button class="sim-btn sim-btn-primary" data-c-action="arrive">我到了，結束同行</button>
            <button class="sim-btn sim-btn-ghost" data-c-action="leave">提前離開</button>
          `;

      return {
        body: `
          <div>
            <div class="sim-header">
              <span class="sim-badge sim-badge-sage">同行進行中</span>
            </div>
            <div class="sim-card amber-border">
              <h4>可以收起手機，各自走自己的路</h4>
              <div class="sim-message">${c.greeterIsMe ? '你' : '對方'}：「${escapeHtml(c.greetingText)}」</div>
              <div class="sim-message reply">${c.greeterIsMe ? '對方' : '你'}：「${escapeHtml(c.replyText)}」</div>
              <p style="margin-top:0.65rem;">不必一直聊天，抵達時再回來按「我到了」即可。</p>
            </div>
          </div>
        `,
        actions: `<div class="sim-actions">${leaveBtn}</div>`,
      };
    }

    const blessingForm = c.canLeaveBlessing
      ? `
        <div class="sim-input-group">
          <span class="sim-input-label">留給下一位夜歸者的祝福（選填）：</span>
          <input class="sim-input" id="${inputPrefix}BlessingInput" data-blessing-input placeholder="例如：剛走完今天的夜路，也祝你一路順利" value="${escapeHtml(localDraft.blessingInput)}" maxlength="60" />
          ${
            localDraft.blessingSaved
              ? '<div class="sim-message reply">已留下祝福給下一位夜歸者。</div>'
              : '<button class="sim-btn sim-btn-sage" data-c-action="sendBlessing">送出祝福給下一位</button>'
          }
        </div>
      `
      : '';

    return {
      body: `
        <div>
          <div class="sim-header">
            <span class="sim-badge sim-badge-sage">這次同行已結束</span>
          </div>
          <div class="sim-card amber-border">
            <h4>同行紀錄</h4>
            <div class="sim-message reply">${escapeHtml(c.message || '這次同行已結束')}</div>
            ${blessingForm}
          </div>
        </div>
      `,
      actions: `
        <div class="sim-actions">
          <a href="#map-section" class="sim-btn sim-btn-secondary" style="text-align:center;text-decoration:none;">回報今晚走過的路段</a>
          <button class="sim-btn sim-btn-primary" data-c-action="ackEnd">回到首頁</button>
        </div>
      `,
    };
  };

  const handleCompanionClick = async (e, errorKey) => {
    const action = e.target.closest('[data-c-action]')?.dataset.cAction;
    if (!action) return false;

    if (action === 'joinWalker') {
      localDraft.blessingSaved = false;
      await postApi('/api/companion/join', { role: 'walker' }, errorKey);
    } else if (action === 'joinOnline') {
      localDraft.blessingSaved = false;
      localDraft.uniNearbyDrawerOpen = false;
      await postApi('/api/companion/join', { role: 'online' }, errorKey);
    } else if (action === 'cancel' || action === 'ackEnd') {
      localDraft.blessingSaved = false;
      localDraft.blessingInput = '';
      await postApi('/api/companion/cancel', {}, errorKey);
    } else if (action === 'greet') {
      await postApi('/api/companion/greet', {}, errorKey);
    } else if (action === 'reply') {
      await postApi('/api/companion/reply', {}, errorKey);
    } else if (action === 'arrive') {
      await postApi(
        '/api/companion/arrive',
        { farewellNote: localDraft.farewellNote },
        errorKey,
      );
    } else if (action === 'leave') {
      await postApi('/api/companion/leave', {}, errorKey);
    } else if (action === 'sendBlessing') {
      if (localDraft.blessingInput.trim()) {
        await postApi(
          '/api/companion/blessing',
          { blessing: localDraft.blessingInput.trim() },
          errorKey,
        );
        localDraft.blessingSaved = true;
        renderAll();
      }
    }
    return true;
  };

  const renderCompanion = () => {
    if (heroLiveCount) heroLiveCount.textContent = String(serverState.onlineCount);
    if (sessionBadge01) sessionBadge01.textContent = `你的身分 #${SHORT_TAG}`;
    if (sessionBadgeUnified) sessionBadgeUnified.textContent = `整合主畫面 · #${SHORT_TAG}`;
    if (!companionScreen) return;
    const part = buildCompanionBodyHtml('c01');
    const errHtml = localDraft.error01
      ? `<div class="sim-message" style="background:var(--rose-soft);color:var(--rose);">${escapeHtml(localDraft.error01)}</div>`
      : '';
    companionScreen.innerHTML = `${part.body}${errHtml}${part.actions}`;
  };

  companionScreen?.addEventListener('input', (e) => {
    if (e.target.hasAttribute('data-farewell-input')) {
      localDraft.farewellNote = e.target.value;
    } else if (e.target.hasAttribute('data-blessing-input')) {
      localDraft.blessingInput = e.target.value;
    }
  });

  companionScreen?.addEventListener('click', (e) => {
    handleCompanionClick(e, 'error01');
  });

  // ---------------------------------------------------------------------------
  // 02｜附近互助
  // ---------------------------------------------------------------------------
  const buildIncomingRequestsHtml = () => {
    const incoming = (serverState.help && serverState.help.incomingRequests) || [];
    if (incoming.length === 0) return '';
    return `
      <div class="sim-card amber-border" style="margin-top:0.55rem;">
        <h4>附近有市民需要協助（${incoming.length}）</h4>
        <div class="sim-alert-list">
          ${incoming
            .map(
              (r) => `
            <div style="padding:0.55rem;border-radius:10px;background:rgba(255,255,255,0.04);">
              <p><strong>${escapeHtml(r.need)}</strong></p>
              <p style="font-size:0.8rem;color:var(--text-muted);">公共地標：${escapeHtml(r.landmark)}</p>
              <p style="font-size:0.74rem;color:var(--text-muted);">僅以聯絡現場人員為主，請勿追蹤或對峙。</p>
              ${
                r.stage < 2
                  ? `<button class="sim-btn sim-btn-primary" style="margin-top:0.45rem;" data-help-respond="${r.id}" data-help-act="willing">我可以幫忙聯絡</button>`
                  : r.claimedByMe && r.stage === 2
                    ? `<button class="sim-btn sim-btn-sage" style="margin-top:0.45rem;" data-help-respond="${r.id}" data-help-act="acted">已通知站務／現場人員</button>`
                    : `<div class="sim-message reply" style="margin-top:0.45rem;">${r.stage === 3 ? '已回報「已通知現場人員」' : '已有其他市民接手聯絡'}</div>`
              }
            </div>
          `,
            )
            .join('')}
        </div>
      </div>
    `;
  };

  const renderNearby = () => {
    if (!nearbyScreen) return;
    const n = serverState.nearby || { active: false };
    const gps = localDraft.nearbyGps;

    const gpsText = gps.loading
      ? '正在向瀏覽器取得定位…'
      : gps.enabled
        ? `定位已開啟（約略區域 ${gps.lat}°N, ${gps.lng}°E）`
        : gps.error
          ? gps.error
          : '定位未開啟（可自行決定是否開啟）';

    const probeBanner = localDraft.nearbyProbeResult
      ? localDraft.nearbyProbeResult.showZonePresence
        ? '<div class="sim-message reply">區域查詢：這一帶有市民開啟夜行互助（已達隱私門檻）。</div>'
        : '<div class="sim-message">區域查詢：目前此區人數過少，不顯示可辨識狀態。</div>'
      : '';

    const incomingHtml = n.active ? buildIncomingRequestsHtml() : '';

    if (n.active) {
      const presenceMsg = n.showZonePresence
        ? '<div class="sim-message reply">這一帶有市民開啟夜行互助（僅區域提示，不含頭像與即時軌跡）。</div>'
        : '<div class="sim-message">你是目前此區唯一開啟者，人數過少時系統不會對外顯示個人狀態。</div>';

      nearbyScreen.innerHTML = `
        <div>
          <div class="sim-header">
            <span class="sim-badge sim-badge-sage">附近互助開啟中 · 30 分鐘後自動結束</span>
          </div>
          <div class="sim-card amber-border">
            <h4>目前留意區域：${escapeHtml(n.zoneText)}</h4>
            ${n.approxCoords ? `<p style="font-size:0.78rem;color:var(--text-muted);">約略座標範圍：${escapeHtml(n.approxCoords)}（約 550m 模糊網格）</p>` : ''}
            ${presenceMsg}
            <p style="margin-top:0.6rem;">等車或步行的這段時間，把手機放回口袋，抬頭看看周遭。如果有人開口求助，可以先問他需要什麼協助。</p>
          </div>
          ${incomingHtml}
        </div>
        <div class="sim-actions">
          <button class="sim-btn sim-btn-secondary" data-n-action="leave">離開此區，關閉互助通知</button>
        </div>
      `;
      return;
    }

    nearbyScreen.innerHTML = `
      <div>
        <div class="sim-header">
          <span class="sim-badge sim-badge-amber">附近互助 · 區域隱私模式</span>
        </div>
        <div class="sim-card">
          <h4>指定你目前所在的大致區域</h4>
          <div class="sim-input-group">
            <label class="sim-input-label" for="nearbyZoneInput">手動輸入地點（車站、街區或候車區）</label>
            <input
              class="sim-input"
              id="nearbyZoneInput"
              data-nearby-zone-input
              placeholder="例如：捷運古亭站周邊、公車站牌"
              value="${escapeHtml(localDraft.nearbyZoneText)}"
              maxlength="40"
            />
          </div>

          <div class="sim-gps-row">
            <div class="sim-gps-status">${escapeHtml(gpsText)}</div>
            <button type="button" class="sim-gps-btn ${gps.enabled ? 'active' : ''}" data-n-action="toggleGps">
              ${gps.loading ? '定位中…' : gps.enabled ? '已開啟定位' : '開啟定位'}
            </button>
          </div>
          ${probeBanner}
          ${localDraft.error02 ? `<div class="sim-message" style="background:var(--rose-soft);color:var(--rose);">${escapeHtml(localDraft.error02)}</div>` : ''}
        </div>
      </div>

      <div class="sim-actions">
        <button class="sim-btn sim-btn-primary" data-n-action="join">我願意留意附近</button>
        <button class="sim-btn sim-btn-ghost" data-n-action="check">先查看此區是否有人開啟互助</button>
      </div>
    `;
  };

  const handleNearbyClick = async (e, errorKey) => {
    const helpBtn = e.target.closest('[data-help-respond]');
    if (helpBtn) {
      await postApi(
        '/api/help/respond',
        {
          requestId: helpBtn.dataset.helpRespond,
          action: helpBtn.dataset.helpAct,
        },
        errorKey,
      );
      return true;
    }

    const action = e.target.closest('[data-n-action]')?.dataset.nAction;
    if (!action) return false;

    if (action === 'toggleGps') {
      toggleGeolocation('nearbyGps');
    } else if (action === 'join') {
      const gps = localDraft.nearbyGps;
      if (!localDraft.nearbyZoneText.trim() && !gps.enabled) {
        localDraft[errorKey] = '請先輸入大致地點，或開啟裝置定位。';
        renderAll();
        return true;
      }
      localDraft[errorKey] = '';
      localDraft.nearbyProbeResult = null;
      const res = await postApi(
        '/api/nearby/join',
        {
          zoneText: localDraft.nearbyZoneText,
          lat: gps.enabled ? gps.lat : null,
          lng: gps.enabled ? gps.lng : null,
        },
        errorKey,
      );
      if (res.ok) localDraft.uniNearbyDrawerOpen = false;
      renderAll();
    } else if (action === 'check') {
      const gps = localDraft.nearbyGps;
      localDraft.nearbyProbeResult = await postApi(
        '/api/nearby/check',
        {
          zoneText: localDraft.nearbyZoneText,
          lat: gps.enabled ? gps.lat : null,
          lng: gps.enabled ? gps.lng : null,
        },
        errorKey,
      );
      renderAll();
    } else if (action === 'leave') {
      await postApi('/api/nearby/leave', {}, errorKey);
    }
    return true;
  };

  nearbyScreen?.addEventListener('input', (e) => {
    if (e.target.hasAttribute('data-nearby-zone-input')) {
      localDraft.nearbyZoneText = e.target.value;
      localDraft.error02 = '';
      localDraft.errorUnified = '';
    }
  });

  nearbyScreen?.addEventListener('click', (e) => {
    handleNearbyClick(e, 'error02');
  });

  // ---------------------------------------------------------------------------
  // 03｜即時求助與回應
  // ---------------------------------------------------------------------------
  const buildHelpFormOrTrackerHtml = (inputId) => {
    const h = serverState.help || { myRequest: null };
    const req = h.myRequest;
    const gps = localDraft.helpGps;

    if (req) {
      const noWatcherNotice =
        req.notifiedCount === 0
          ? '<div class="sim-message" style="background:var(--rose-soft);color:var(--rose);">目前附近暫時無人開啟互助通知（已推播給 0 位市民）。建議直接聯絡緊急服務或現場人員。</div>'
          : `<div class="sim-message">已將你的需求與地標推播給附近 ${req.notifiedCount} 位開啟互助通知的市民。</div>`;

      return {
        body: `
          <div class="sim-card amber-border">
            <h4>${escapeHtml(req.need)}</h4>
            <p>分享的地標：${escapeHtml(req.landmark)}</p>
            ${noWatcherNotice}
            <div class="sim-progress-steps">
              <div class="sim-step-row ${req.stage >= 1 ? 'done' : ''}">
                <span class="sim-step-dot"></span>
                <span>1. 有人收到${req.notifiedCount > 0 ? `（${req.notifiedCount} 位附近市民）` : '（等待附近開啟互助者）'}</span>
              </div>
              <div class="sim-step-row ${req.stage >= 2 ? 'done' : ''}">
                <span class="sim-step-dot"></span>
                <span>2. 有人願意幫忙：${req.stage >= 2 ? '市民已按下「我可以幫忙聯絡」' : '等待回應'}</span>
              </div>
              <div class="sim-step-row ${req.stage >= 3 ? 'done' : ''}">
                <span class="sim-step-dot"></span>
                <span>3. 已經採取行動：${req.stage >= 3 ? '對方回報「已通知站務人員」' : '等待確認'}</span>
              </div>
            </div>
          </div>
        `,
        actions: `
          <div class="sim-actions">
            <button class="sim-btn sim-btn-rose" type="button" onclick="alert('如遇立即危險，請直接撥打 110 / 119 或向站務與超商店員求助')">緊急服務（110 / 119）</button>
            <button class="sim-btn sim-btn-secondary" data-help-respond="${req.id}" data-help-act="resolve">我已安全／結束這次求助</button>
          </div>
        `,
      };
    }

    const needs = ['請幫我通知站務人員', '我想找附近的店員協助'];
    const gpsText = gps.loading
      ? '正在取得裝置定位…'
      : gps.enabled
        ? `已開啟約略定位（${gps.lat}°N, ${gps.lng}°E）`
        : gps.error
          ? gps.error
          : '定位未開啟（可自選是否開啟）';

    const sharePreviewText = localDraft.helpLandmark.trim()
      ? localDraft.helpLandmark.trim()
      : gps.enabled
        ? `定位周邊（${gps.lat}°N, ${gps.lng}°E）`
        : '尚未填寫地標或開啟定位';

    return {
      body: `
        <div class="sim-card">
          <h4>1. 選擇具體協助需求</h4>
          <div class="sim-chip-row">
            ${needs
              .map(
                (item) =>
                  `<button type="button" class="sim-chip ${localDraft.helpNeed === item ? 'selected' : ''}" data-h-need="${escapeHtml(item)}">${escapeHtml(item)}</button>`,
              )
              .join('')}
          </div>

          <div class="sim-input-group">
            <label class="sim-input-label" for="${inputId}">2. 輸入願意揭露的公共地標（或開啟定位）</label>
            <input
              class="sim-input"
              id="${inputId}"
              data-help-landmark-input
              placeholder="例如：捷運古亭站 2 號出口驗票閘門旁"
              value="${escapeHtml(localDraft.helpLandmark)}"
              maxlength="60"
            />
          </div>

          <div class="sim-gps-row">
            <div class="sim-gps-status">${escapeHtml(gpsText)}</div>
            <button type="button" class="sim-gps-btn ${gps.enabled ? 'active' : ''}" data-h-action="toggleGps">
              ${gps.loading ? '定位中…' : gps.enabled ? '已開啟定位' : '開啟定位'}
            </button>
          </div>

          <div class="sim-message" style="margin-top:0.65rem;">
            送出前預覽：將分享「${escapeHtml(localDraft.helpNeed)}」與「${escapeHtml(sharePreviewText)}」給附近開啟互助的市民。
          </div>
        </div>
      `,
      actions: `
        <div class="sim-actions">
          <button class="sim-btn sim-btn-rose" data-h-action="send">送出即時求助</button>
        </div>
      `,
    };
  };

  const renderHelp = () => {
    if (!helpScreen) return;
    const req = serverState.help?.myRequest;
    const part = buildHelpFormOrTrackerHtml('helpLandmarkInput');
    const incomingTray = buildIncomingRequestsHtml();
    const errHtml = localDraft.error03
      ? `<div class="sim-message" style="background:var(--rose-soft);color:var(--rose);">${escapeHtml(localDraft.error03)}</div>`
      : '';

    helpScreen.innerHTML = `
      <div>
        <div class="sim-header">
          <span class="sim-badge sim-badge-rose">${req ? '我的即時求助 · 真實進度' : '我需要協助 · 免先配對'}</span>
        </div>
        ${part.body}
        ${errHtml}
        ${incomingTray}
      </div>
      ${part.actions}
    `;
  };

  const handleHelpClick = async (e, errorKey) => {
    const needBtn = e.target.closest('[data-h-need]');
    if (needBtn) {
      localDraft.helpNeed = needBtn.dataset.hNeed;
      renderAll();
      return true;
    }

    const respBtn = e.target.closest('[data-help-respond]');
    if (respBtn) {
      await postApi(
        '/api/help/respond',
        {
          requestId: respBtn.dataset.helpRespond,
          action: respBtn.dataset.helpAct,
        },
        errorKey,
      );
      return true;
    }

    const action = e.target.closest('[data-h-action]')?.dataset.hAction;
    if (!action) return false;

    if (action === 'toggleGps') {
      toggleGeolocation('helpGps');
    } else if (action === 'send') {
      const gps = localDraft.helpGps;
      if (!localDraft.helpLandmark.trim() && !gps.enabled) {
        localDraft[errorKey] = '請輸入你願意揭露的公共地標，或開啟裝置定位。';
        renderAll();
        return true;
      }
      localDraft[errorKey] = '';
      await postApi(
        '/api/help/create',
        {
          need: localDraft.helpNeed,
          landmark: localDraft.helpLandmark,
          lat: gps.enabled ? gps.lat : null,
          lng: gps.enabled ? gps.lng : null,
        },
        errorKey,
      );
    }
    return true;
  };

  helpScreen?.addEventListener('input', (e) => {
    if (e.target.hasAttribute('data-help-landmark-input')) {
      localDraft.helpLandmark = e.target.value;
      localDraft.error03 = '';
      localDraft.errorUnified = '';
    }
  });

  helpScreen?.addEventListener('click', (e) => {
    handleHelpClick(e, 'error03');
  });

  // ---------------------------------------------------------------------------
  // 04｜三合一整合主畫面（一個主畫面 × 三層可疊加狀態）
  // ---------------------------------------------------------------------------
  const renderUnified = () => {
    if (!unifiedScreen) return;
    const c = serverState.companion || { status: 'idle' };
    const n = serverState.nearby || { active: false };
    const h = serverState.help || { myRequest: null, incomingRequests: [] };
    const gps = localDraft.nearbyGps;

    const isOnlineCompanion =
      (c.status === 'waiting' && c.myRole === 'online') ||
      (c.status === 'paired' && c.myRole === 'online');

    // Layer 1: Top Ambient Nearby Bar
    let ambientTitle = '留意附近：未開啟';
    let ambientSub = '等車或經過車站時，可順手開啟留意周遭';
    let toggleBtn = `<button type="button" class="uni-toggle-btn" data-uni-action="toggleNearbyDrawer">${localDraft.uniNearbyDrawerOpen ? '收合' : '設定開啟'}</button>`;

    if (isOnlineCompanion) {
      ambientTitle = '留意附近：居家線上陪伴中已鎖定';
      ambientSub = '你在線上陪伴遠端夜歸者，不參與現場附近互助';
      toggleBtn = '<span class="sim-badge sim-badge-sky" style="margin:0;">居家模式</span>';
    } else if (n.active) {
      ambientTitle = `正在留意：${escapeHtml(n.zoneText)}`;
      ambientSub = n.showZonePresence
        ? '這一帶有市民開啟夜行互助 · 可收起手機留意周遭'
        : '人數過少時不顯示個人狀態 · 30 分鐘後自動結束';
      toggleBtn = '<button type="button" class="uni-toggle-btn on" data-n-action="leave">關閉留意</button>';
    }

    const gpsText = gps.loading
      ? '取得定位中…'
      : gps.enabled
        ? `已開啟約略定位（${gps.lat}°N, ${gps.lng}°E）`
        : gps.error
          ? gps.error
          : '定位未開啟（可自行決定）';

    const nearbyDrawerHtml =
      !isOnlineCompanion && !n.active && localDraft.uniNearbyDrawerOpen
        ? `
          <div class="uni-drawer">
            <input
              class="sim-input"
              id="uniNearbyZoneInput"
              data-nearby-zone-input
              placeholder="輸入大致地點（如：古亭站周邊）"
              value="${escapeHtml(localDraft.nearbyZoneText)}"
              maxlength="40"
            />
            <div class="sim-gps-row" style="margin-top:0;">
              <div class="sim-gps-status">${escapeHtml(gpsText)}</div>
              <button type="button" class="sim-gps-btn ${gps.enabled ? 'active' : ''}" data-n-action="toggleGps">
                ${gps.loading ? '定位中…' : gps.enabled ? '已開定位' : '開啟定位'}
              </button>
            </div>
            <button type="button" class="sim-btn sim-btn-sage" data-n-action="join">開啟「我願意留意附近」</button>
          </div>
        `
        : '';

    const ambientBarHtml = `
      <div class="uni-ambient-bar ${n.active ? 'on' : ''} ${isOnlineCompanion ? 'locked' : ''}">
        <div class="uni-ambient-head">
          <div>
            <div class="uni-ambient-title">${ambientTitle}</div>
            <div class="uni-ambient-sub">${ambientSub}</div>
          </div>
          ${toggleBtn}
        </div>
        ${nearbyDrawerHtml}
      </div>
    `;

    // Layer 2: Primary Center Stage (Incoming Help Alert if watching + Companion Card)
    const incomingAlertHtml = n.active ? buildIncomingRequestsHtml() : '';
    const companionPart = buildCompanionBodyHtml('uni');

    // Layer 3: Bottom Persistent SOS Dock (Auto-open if active request exists or toggled)
    const sosActive = Boolean(h.myRequest);
    const sosOpen = sosActive || localDraft.uniSosDrawerOpen;
    let sosDockHtml = '';
    if (sosOpen) {
      const helpPart = buildHelpFormOrTrackerHtml('uniHelpLandmarkInput');
      sosDockHtml = `
        <div class="uni-sos-dock">
          <div class="uni-sos-sheet">
            <div class="uni-ambient-head">
              <strong style="font-size:0.9rem;color:var(--rose);">${sosActive ? '即時求助進度追蹤' : '我需要協助（免先配對）'}</strong>
              ${
                sosActive
                  ? ''
                  : '<button type="button" class="uni-toggle-btn" data-uni-action="closeSos">收起</button>'
              }
            </div>
            ${helpPart.body}
            ${helpPart.actions}
          </div>
        </div>
      `;
    } else {
      sosDockHtml = `
        <div class="uni-sos-dock">
          <button type="button" class="sim-btn sim-btn-rose" data-uni-action="openSos">
            我需要協助（隨時展開求助）
          </button>
        </div>
      `;
    }

    const errHtml = localDraft.errorUnified
      ? `<div class="sim-message" style="background:var(--rose-soft);color:var(--rose);">${escapeHtml(localDraft.errorUnified)}</div>`
      : '';

    unifiedScreen.innerHTML = `
      ${ambientBarHtml}
      <div class="uni-stage">
        ${incomingAlertHtml}
        ${companionPart.body}
        ${errHtml}
        ${companionPart.actions}
      </div>
      ${sosDockHtml}
    `;
  };

  unifiedScreen?.addEventListener('input', (e) => {
    if (e.target.hasAttribute('data-farewell-input')) {
      localDraft.farewellNote = e.target.value;
    } else if (e.target.hasAttribute('data-blessing-input')) {
      localDraft.blessingInput = e.target.value;
    } else if (e.target.hasAttribute('data-nearby-zone-input')) {
      localDraft.nearbyZoneText = e.target.value;
      localDraft.errorUnified = '';
    } else if (e.target.hasAttribute('data-help-landmark-input')) {
      localDraft.helpLandmark = e.target.value;
      localDraft.errorUnified = '';
    }
  });

  unifiedScreen?.addEventListener('click', async (e) => {
    const uniAct = e.target.closest('[data-uni-action]')?.dataset.uniAction;
    if (uniAct === 'toggleNearbyDrawer') {
      localDraft.uniNearbyDrawerOpen = !localDraft.uniNearbyDrawerOpen;
      renderAll();
      return;
    }
    if (uniAct === 'openSos') {
      localDraft.uniSosDrawerOpen = true;
      renderAll();
      return;
    }
    if (uniAct === 'closeSos') {
      localDraft.uniSosDrawerOpen = false;
      renderAll();
      return;
    }

    if (await handleCompanionClick(e, 'errorUnified')) return;
    if (await handleNearbyClick(e, 'errorUnified')) return;
    await handleHelpClick(e, 'errorUnified');
  });

  // ---------------------------------------------------------------------------
  // 05｜城市夜行友善地圖
  // ---------------------------------------------------------------------------
  const mapCanvas = document.getElementById('cityMapCanvas');
  const mapDetailCard = document.getElementById('mapDetailCard');
  const mapFilters = document.getElementById('mapFilters');
  const reportForm = document.getElementById('quickReportForm');
  const reportFeedback = document.getElementById('reportFeedback');

  let selectedMarkerId = 'm1';
  let activeFilter = 'all';

  const colorForCategory = (cat) => {
    const colors = {
      issue: '#fb7185',
      positive: '#6ee7b7',
      partner: '#f4b860',
      resolved: '#7dd3fc',
    };
    return colors[cat] || '#94a3b8';
  };

  const labelForCategory = (cat) => {
    const labels = {
      issue: '環境待改善',
      positive: '正向友善經驗',
      partner: '正式合作店家',
      resolved: '已轉介／已改善',
    };
    return labels[cat] || cat;
  };

  // ---------------------------------------------------------------------------
  // Taipei / New Taipei SVG base map
  // Simplified geographic outline + MRT lines + district labels
  // viewBox: 0 0 760 480  (wider to show both cities)
  // ---------------------------------------------------------------------------
  const buildTaipeiMapSvg = (nodesSvg) => `
    <svg class="map-svg" viewBox="0 0 760 480" role="img" aria-label="台北市與新北市城市夜行友善地圖">
      <defs>
        <filter id="glow"><feGaussianBlur stdDeviation="2" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>

      <!-- Background -->
      <rect width="760" height="480" fill="#070e1b"/>

      <!-- New Taipei outer shape (simplified polygon) -->
      <polygon
        points="30,80 80,30 200,20 310,15 420,30 510,20 620,55 700,120 720,210 690,310 650,400 570,460 440,470 300,465 180,450 90,400 40,310 20,200"
        fill="#0c1829" stroke="#1a2d4a" stroke-width="1.5"/>

      <!-- Taipei City inner shape (simplified) -->
      <polygon
        points="230,110 310,80 400,90 460,120 490,185 480,260 440,310 380,330 300,320 240,290 210,230 215,160"
        fill="#111f35" stroke="#243d5e" stroke-width="1.5"/>

      <!-- City boundary label -->
      <text x="140" y="250" fill="#1e3a5f" font-size="11" font-weight="700" letter-spacing="1">新 北 市</text>
      <text x="590" y="260" fill="#1e3a5f" font-size="11" font-weight="700" letter-spacing="1">新 北 市</text>
      <text x="315" y="210" fill="#243d5e" font-size="12" font-weight="700" letter-spacing="1">台 北 市</text>

      <!-- Tamsui River (淡水河) -->
      <path d="M 200,30 Q 240,80 230,130 Q 220,185 240,240 Q 255,290 240,360 Q 230,420 200,460"
        fill="none" stroke="#0d2a4a" stroke-width="8" stroke-linecap="round"/>

      <!-- Keelung River (基隆河) -->
      <path d="M 480,80 Q 460,110 440,140 Q 420,165 440,195 Q 460,220 480,240 Q 510,260 540,250"
        fill="none" stroke="#0d2a4a" stroke-width="6" stroke-linecap="round"/>

      <!-- MRT Lines (simplified paths) -->
      <!-- Red Line (淡水信義線) -->
      <path d="M 290,45 L 310,80 L 330,130 L 345,185 L 350,240 L 355,300 L 360,370"
        fill="none" stroke="#c0392b" stroke-width="3.5" stroke-opacity="0.75"/>
      <!-- Green Line (松山新店線) -->
      <path d="M 480,170 L 440,185 L 400,195 L 355,200 L 310,210 L 265,215 L 220,225 L 185,240"
        fill="none" stroke="#27ae60" stroke-width="3.5" stroke-opacity="0.75"/>
      <!-- Orange Line (中和新蘆線) -->
      <path d="M 180,170 L 230,180 L 280,185 L 330,180 L 380,175 L 430,170 L 490,155 L 540,140"
        fill="none" stroke="#e67e22" stroke-width="3.5" stroke-opacity="0.75"/>
      <!-- Blue Line (板南線) -->
      <path d="M 90,250 L 160,245 L 240,240 L 310,235 L 390,235 L 460,240 L 530,245 L 610,245"
        fill="none" stroke="#2980b9" stroke-width="3.5" stroke-opacity="0.75"/>
      <!-- Brown Line (文湖線) -->
      <path d="M 430,135 L 450,155 L 465,180 L 475,205 L 480,235 L 490,265 L 510,285 L 540,295"
        fill="none" stroke="#795548" stroke-width="3" stroke-opacity="0.65" stroke-dasharray="6 3"/>

      <!-- District label dots + text -->
      ${[
        // Taipei districts
        [310, 100, '士林'],
        [400, 130, '內湖'],
        [245, 140, '大同'],
        [340, 155, '中山'],
        [445, 165, '松山'],
        [265, 185, '萬華'],
        [335, 190, '中正'],
        [405, 200, '大安'],
        [265, 240, '文山'],
        [355, 265, '信義'],
        [430, 270, '南港'],
        // New Taipei
        [130, 115, '淡水'],
        [135, 170, '蘆洲'],
        [155, 215, '三重'],
        [160, 265, '中和'],
        [165, 310, '永和'],
        [125, 355, '板橋'],
        [210, 390, '土城'],
        [300, 400, '新店'],
        [420, 380, '新北－汐止'],
        [545, 200, '汐止'],
        [600, 130, '瑞芳'],
        [215, 55, '新莊'],
        [80, 195, '三峽'],
      ].map(([x, y, label]) => `
        <circle cx="${x}" cy="${y}" r="2.5" fill="#2a4060"/>
        <text x="${x+6}" y="${y+4}" fill="#3d6080" font-size="9.5">${label}</text>
      `).join('')}

      <!-- MRT Line Legend -->
      <g transform="translate(28, 390)">
        <text fill="#4a6080" font-size="9" font-weight="600">捷運路線示意</text>
        <line x1="0" y1="12" x2="22" y2="12" stroke="#c0392b" stroke-width="2.5" stroke-opacity="0.75"/>
        <text x="25" y="16" fill="#4a6080" font-size="8">淡水信義</text>
        <line x1="0" y1="24" x2="22" y2="24" stroke="#27ae60" stroke-width="2.5" stroke-opacity="0.75"/>
        <text x="25" y="28" fill="#4a6080" font-size="8">松山新店</text>
        <line x1="0" y1="36" x2="22" y2="36" stroke="#e67e22" stroke-width="2.5" stroke-opacity="0.75"/>
        <text x="25" y="40" fill="#4a6080" font-size="8">中和新蘆</text>
        <line x1="70" y1="12" x2="92" y2="12" stroke="#2980b9" stroke-width="2.5" stroke-opacity="0.75"/>
        <text x="95" y="16" fill="#4a6080" font-size="8">板南線</text>
        <line x1="70" y1="24" x2="92" y2="24" stroke="#795548" stroke-width="2.5" stroke-opacity="0.65" stroke-dasharray="4 2"/>
        <text x="95" y="28" fill="#4a6080" font-size="8">文湖線</text>
      </g>

      <!-- User-submitted markers -->
      ${nodesSvg}
    </svg>
  `;

  // District → approximate SVG coords mapping for auto-placement
  const DISTRICT_COORDS = {
    '中正區': [335, 195], '大安區': [390, 210], '中山區': [355, 155], '信義區': [415, 260],
    '松山區': [440, 170], '萬華區': [270, 190], '文山區': [340, 290], '南港區': [480, 260],
    '內湖區': [470, 150], '士林區': [300, 100], '北投區': [250, 65], '大同區': [290, 160],
    '板橋區': [160, 335], '新莊區': [190, 145], '中和區': [235, 285], '永和區': [245, 310],
    '三重區': [215, 210], '蘆洲區': [185, 175], '土城區': [210, 365], '新店區': [310, 390],
    '汐止區': [535, 220], '淡水區': [160, 95], '樹林區': [140, 390], '三峽區': [100, 395],
    '瑞芳區': [610, 155],
  };

  const jitter = (base, range) => base + (Math.random() - 0.5) * range;

  const getMarkerCoords = (m) => {
    if (m.x !== undefined && m.y !== undefined) return [m.x, m.y];
    if (m.district && DISTRICT_COORDS[m.district]) {
      const [bx, by] = DISTRICT_COORDS[m.district];
      return [Math.round(jitter(bx, 28)), Math.round(jitter(by, 28))];
    }
    return [Math.round(jitter(355, 120)), Math.round(jitter(200, 100))];
  };

  const renderMap = () => {
    if (!mapCanvas) return;
    const markers = serverState.mapMarkers || [];
    const visibleMarkers = markers.filter((m) => {
      if (activeFilter === 'all') return true;
      return m.category === activeFilter;
    });

    const nodesSvg = visibleMarkers.map((m) => {
      const fill = colorForCategory(m.category);
      const isSelected = m.id === selectedMarkerId;
      const [mx, my] = getMarkerCoords(m);
      const r = isSelected ? 11 : 7;
      const rGlow = isSelected ? 22 : 14;
      const shortTitle = m.title.length > 10 ? m.title.slice(0, 9) + '…' : m.title;
      return `
        <g class="map-node" data-marker-id="${escapeHtml(m.id)}" transform="translate(${mx}, ${my})">
          <circle r="${rGlow}" fill="${fill}" fill-opacity="${isSelected ? 0.22 : 0.14}"/>
          <circle r="${r}" fill="${fill}" stroke="#070e1b" stroke-width="2"/>
          ${isSelected ? `<text y="-15" text-anchor="middle" fill="#f1f5f9" font-size="10" font-weight="600">${escapeHtml(shortTitle)}</text>` : ''}
        </g>
      `;
    }).join('');

    mapCanvas.innerHTML = buildTaipeiMapSvg(nodesSvg);

    const selected = markers.find((m) => m.id === selectedMarkerId) || visibleMarkers[0];
    if (mapDetailCard && selected) {
      const col = colorForCategory(selected.category);
      const [mx, my] = getMarkerCoords(selected);
      mapDetailCard.innerHTML = `
        <span class="tag" style="background:rgba(255,255,255,0.07);color:${col};">
          ${escapeHtml(selected.statusLabel || labelForCategory(selected.category))}
        </span>
        <h3 style="margin-top:0.65rem;">${escapeHtml(selected.title)}</h3>
        ${selected.district ? `<p class="muted-note" style="margin:0.1rem 0 0.4rem;">📍 ${escapeHtml(selected.district)}</p>` : ''}
        <p class="muted-note">回報期間：${escapeHtml(selected.period)}</p>
        <p>${escapeHtml(selected.summary)}</p>
        <p class="muted-note" style="font-size:0.8rem;">公開地圖僅呈現環境觀察，個人即時求助地點與同行紀錄不會公開顯示。</p>
      `;
    } else if (mapDetailCard && !selected) {
      mapDetailCard.innerHTML = `<p style="color:var(--text-muted);font-size:0.9rem;">點擊地圖上的標記查看詳情</p>`;
    }
  };

  mapCanvas?.addEventListener('click', (e) => {
    const node = e.target.closest('[data-marker-id]');
    if (!node) return;
    selectedMarkerId = node.dataset.markerId;
    renderMap();
  });

  mapFilters?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    mapFilters.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    activeFilter = chip.dataset.filter;
    renderMap();
  });

  reportForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const location = document.getElementById('reportLocationInput')?.value.trim();
    if (!location) {
      if (reportFeedback) reportFeedback.textContent = '請輸入路段或地點名稱。';
      return;
    }
    const districtEl = document.getElementById('reportDistrictInput');
    const district = districtEl?.value.trim() || '';
    const category = document.querySelector('input[name="reportType"]:checked')?.value || 'issue';
    const note = document.getElementById('reportNoteInput')?.value.trim() || '';

    const res = await postApi('/api/map/report', {
      title: location,
      district,
      category,
      summary: note,
    });
    if (res.marker) {
      selectedMarkerId = res.marker.id;
    }
    if (reportFeedback) {
      reportFeedback.textContent = `已將「${location}」加入地圖（${labelForCategory(category)}）。未上傳個人行程。`;
    }
    document.getElementById('reportLocationInput').value = '';
    document.getElementById('reportNoteInput').value = '';
    if (districtEl) districtEl.value = '';
  });

  // ---------------------------------------------------------------------------
  // State Polling Sync (Tunnel-Safe & Instant on User Action)
  // ---------------------------------------------------------------------------
  const renderAll = () => {
    withPreservedFocus(companionScreen, renderCompanion);
    withPreservedFocus(nearbyScreen, renderNearby);
    withPreservedFocus(helpScreen, renderHelp);
    withPreservedFocus(unifiedScreen, renderUnified);
    renderMap();
  };

  let syncInFlight = false;
  const syncState = async () => {
    if (syncInFlight || document.visibilityState === 'hidden') return;
    syncInFlight = true;
    try {
      const res = await fetch(
        `/api/state?clientId=${encodeURIComponent(CLIENT_ID)}`,
        { cache: 'no-store' },
      );
      if (res.ok) {
        const next = await res.json();
        applyServerState(next);
      }
    } catch (err) {
      // Quiet retry on next tick
    } finally {
      syncInFlight = false;
    }
  };

  window.addEventListener('pagehide', () => {
    if (navigator.sendBeacon) {
      const blob = new Blob([JSON.stringify({ clientId: CLIENT_ID })], {
        type: 'application/json',
      });
      navigator.sendBeacon('/api/disconnect', blob);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncState();
    }
  });

  renderAll();
  syncState();
  setInterval(syncState, 1800);
})();
