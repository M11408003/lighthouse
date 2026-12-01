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
  // Shared State + Local Demo Engine (GitHub Pages Static-Friendly)
  // ---------------------------------------------------------------------------
  const STORAGE_KEY = 'lighthouse_demo_shared_v1';

  const readSharedDemo = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      latestBlessing: '我剛走完今天的夜路，也祝你一路順利',
      watchers: [],
      requests: [],
      mapMarkers: null,
    };
  };

  const writeSharedDemo = (data) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (_) {}
  };

  let serverState = {
    onlineCount: 18,
    waitingCount: 0,
    activeWatchersTotal: 1,
    companion: {
      status: 'idle',
      latestBlessing: readSharedDemo().latestBlessing,
    },
    nearby: { active: false, zoneText: '', hasGps: false, showZonePresence: false },
    help: { myRequest: null, incomingRequests: [] },
    mapMarkers: readSharedDemo().mapMarkers || [],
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

  let demoPairTimer = null;
  let demoReplyTimer = null;
  let demoHelpTimer = null;

  const clearDemoTimers = () => {
    if (demoPairTimer) clearTimeout(demoPairTimer);
    if (demoReplyTimer) clearTimeout(demoReplyTimer);
    if (demoHelpTimer) clearTimeout(demoHelpTimer);
  };

  const syncFromLocalStorage = () => {
    const shared = readSharedDemo();
    serverState.companion.latestBlessing = shared.latestBlessing;

    const myWatcher = (shared.watchers || []).find((w) => w.clientId === CLIENT_ID);
    const totalWatchers = (shared.watchers || []).length;
    if (myWatcher) {
      serverState.nearby = {
        active: true,
        zoneText: myWatcher.zoneText,
        approxCoords: myWatcher.approxCoords || '',
        hasGps: Boolean(myWatcher.approxCoords),
        showZonePresence: totalWatchers >= 2,
      };
    } else {
      serverState.nearby = {
        active: false,
        zoneText: '',
        hasGps: false,
        showZonePresence: totalWatchers >= 2,
      };
    }

    const allReqs = shared.requests || [];
    const mine = allReqs.find((r) => r.ownerId === CLIENT_ID && !r.resolved);
    serverState.help.myRequest = mine || null;
    serverState.help.incomingRequests = allReqs
      .filter((r) => r.ownerId !== CLIENT_ID && !r.resolved)
      .map((r) => ({
        ...r,
        claimedByMe: r.claimerId === CLIENT_ID,
      }));

    if (Array.isArray(shared.mapMarkers)) {
      serverState.mapMarkers = shared.mapMarkers;
    }
  };

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      syncFromLocalStorage();
      renderAll();
    }
  });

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

  const handleLocalAction = async (url, payload = {}, errorKey = '') => {
    if (errorKey) localDraft[errorKey] = '';
    const shared = readSharedDemo();

    if (url === '/api/companion/join') {
      clearDemoTimers();
      const role = payload.role || 'walker';
      serverState.waitingCount = 1;
      serverState.companion = {
        status: 'waiting',
        myRole: role,
        latestBlessing: shared.latestBlessing,
      };
      renderAll();

      demoPairTimer = setTimeout(() => {
        if (serverState.companion.status !== 'waiting') return;
        serverState.waitingCount = 0;
        serverState.companion = {
          status: 'paired',
          myRole: role,
          peerRole: 'walker',
          pairStage: 'matched',
          latestBlessing: shared.latestBlessing,
        };
        renderAll();
      }, 1400);
      return { ok: true };
    }

    if (url === '/api/companion/cancel') {
      clearDemoTimers();
      serverState.waitingCount = 0;
      serverState.companion = {
        status: 'idle',
        latestBlessing: shared.latestBlessing,
      };
      renderAll();
      return { ok: true };
    }

    if (url === '/api/companion/greet') {
      const myRole = serverState.companion.myRole || 'walker';
      const greetingText =
        myRole === 'online' ? '我在，陪你走一段' : '我也在路上，跟你打聲招呼';
      serverState.companion = {
        ...serverState.companion,
        pairStage: 'greeted',
        greeterIsMe: true,
        greetingText,
      };
      renderAll();

      demoReplyTimer = setTimeout(() => {
        if (serverState.companion.status !== 'paired') return;
        serverState.companion = {
          ...serverState.companion,
          pairStage: 'active',
          greeterIsMe: true,
          greetingText,
          replyText:
            myRole === 'online' ? '收到，謝謝你陪我！' : '收到，陪你走一段',
        };
        renderAll();
      }, 1300);
      return { ok: true };
    }

    if (url === '/api/companion/reply') {
      serverState.companion = {
        ...serverState.companion,
        pairStage: 'active',
        replyText: '收到，陪你走一段',
      };
      renderAll();
      return { ok: true };
    }

    if (url === '/api/companion/arrive') {
      clearDemoTimers();
      const note = (payload.farewellNote || '').trim() || '祝你剩下這段路順利';
      serverState.companion = {
        status: 'ended',
        message: `你已平安抵達，並留下：「${note}」`,
        canLeaveBlessing: true,
        latestBlessing: shared.latestBlessing,
      };
      renderAll();
      return { ok: true };
    }

    if (url === '/api/companion/leave') {
      clearDemoTimers();
      serverState.companion = {
        status: 'ended',
        message: '你已結束這次同行，祝接下來一路順利。',
        canLeaveBlessing: true,
        latestBlessing: shared.latestBlessing,
      };
      renderAll();
      return { ok: true };
    }

    if (url === '/api/companion/blessing') {
      const b = (payload.blessing || '').trim();
      if (b) {
        shared.latestBlessing = b;
        writeSharedDemo(shared);
        serverState.companion.latestBlessing = b;
      }
      renderAll();
      return { ok: true };
    }

    if (url === '/api/nearby/join') {
      const zoneText =
        (payload.zoneText || '').trim() ||
        (payload.lat ? `定位周邊（${payload.lat}°N, ${payload.lng}°E）` : '捷運站周邊');
      const approxCoords =
        payload.lat && payload.lng ? `${payload.lat}°N, ${payload.lng}°E` : '';

      shared.watchers = (shared.watchers || []).filter(
        (w) => w.clientId !== CLIENT_ID,
      );
      shared.watchers.push({
        clientId: CLIENT_ID,
        zoneText,
        approxCoords,
        ts: Date.now(),
      });
      writeSharedDemo(shared);
      syncFromLocalStorage();
      renderAll();
      return { ok: true };
    }

    if (url === '/api/nearby/check') {
      const count = (shared.watchers || []).length;
      return {
        ok: true,
        showZonePresence: count >= 1,
      };
    }

    if (url === '/api/nearby/leave') {
      shared.watchers = (shared.watchers || []).filter(
        (w) => w.clientId !== CLIENT_ID,
      );
      writeSharedDemo(shared);
      syncFromLocalStorage();
      renderAll();
      return { ok: true };
    }

    if (url === '/api/help/create') {
      const landmark =
        (payload.landmark || '').trim() ||
        (payload.lat ? `定位周邊（${payload.lat}°N, ${payload.lng}°E）` : '捷運站出口旁');
      const watchersCount = Math.max(1, (shared.watchers || []).length);
      const reqId = `req-${Date.now()}`;
      const newReq = {
        id: reqId,
        ownerId: CLIENT_ID,
        need: payload.need || '請幫我通知站務人員',
        landmark,
        notifiedCount: watchersCount,
        stage: 1,
        claimerId: null,
        resolved: false,
      };
      shared.requests = (shared.requests || []).filter(
        (r) => r.ownerId !== CLIENT_ID,
      );
      shared.requests.push(newReq);
      writeSharedDemo(shared);
      syncFromLocalStorage();
      renderAll();

      demoHelpTimer = setTimeout(() => {
        const cur = readSharedDemo();
        const target = (cur.requests || []).find((r) => r.id === reqId && !r.resolved);
        if (target && target.stage === 1) {
          target.stage = 2;
          target.claimerId = 'demo-neighbor';
          writeSharedDemo(cur);
          syncFromLocalStorage();
          renderAll();

          setTimeout(() => {
            const cur2 = readSharedDemo();
            const target2 = (cur2.requests || []).find(
              (r) => r.id === reqId && !r.resolved,
            );
            if (target2 && target2.stage === 2) {
              target2.stage = 3;
              writeSharedDemo(cur2);
              syncFromLocalStorage();
              renderAll();
            }
          }, 2200);
        }
      }, 1800);

      return { ok: true };
    }

    if (url === '/api/help/respond') {
      const target = (shared.requests || []).find(
        (r) => r.id === payload.requestId,
      );
      if (target) {
        if (payload.action === 'willing') {
          target.stage = 2;
          target.claimerId = CLIENT_ID;
        } else if (payload.action === 'acted') {
          target.stage = 3;
        } else if (payload.action === 'resolve') {
          target.resolved = true;
        }
        writeSharedDemo(shared);
        syncFromLocalStorage();
        renderAll();
      }
      return { ok: true };
    }

    return { ok: false };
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
            <h4>正在為你配對同時在線的夜歸者</h4>
            <div class="sim-message reply">
              一位先前已抵達的夜歸者留給你：「${escapeHtml(c.latestBlessing)}」
            </div>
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
              <h4>正在連線另一位夜歸者…</h4>
              <p>系統只依據「兩人同時在線」配對，不需定位或目的地。</p>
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
                <p>你們是此刻同時在線的使用者，彼此看不到位置、路線與身分。</p>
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
                  <p style="margin-top:0.65rem;">正在等對方按下回應按鈕…</p>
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
      await handleLocalAction('/api/companion/join', { role: 'walker' }, errorKey);
    } else if (action === 'joinOnline') {
      localDraft.blessingSaved = false;
      localDraft.uniNearbyDrawerOpen = false;
      await handleLocalAction('/api/companion/join', { role: 'online' }, errorKey);
    } else if (action === 'cancel' || action === 'ackEnd') {
      localDraft.blessingSaved = false;
      localDraft.blessingInput = '';
      await handleLocalAction('/api/companion/cancel', {}, errorKey);
    } else if (action === 'greet') {
      await handleLocalAction('/api/companion/greet', {}, errorKey);
    } else if (action === 'reply') {
      await handleLocalAction('/api/companion/reply', {}, errorKey);
    } else if (action === 'arrive') {
      await handleLocalAction(
        '/api/companion/arrive',
        { farewellNote: localDraft.farewellNote },
        errorKey,
      );
    } else if (action === 'leave') {
      await handleLocalAction('/api/companion/leave', {}, errorKey);
    } else if (action === 'sendBlessing') {
      if (localDraft.blessingInput.trim()) {
        await handleLocalAction(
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
      await handleLocalAction(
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
      const res = await handleLocalAction(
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
      localDraft.nearbyProbeResult = await handleLocalAction(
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
      await handleLocalAction('/api/nearby/leave', {}, errorKey);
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

  const buildHelpFormOrTrackerHtml = (inputId) => {
    const h = serverState.help || { myRequest: null };
    const req = h.myRequest;
    const gps = localDraft.helpGps;

    if (req) {
      return {
        body: `
          <div class="sim-card amber-border">
            <h4>${escapeHtml(req.need)}</h4>
            <p>分享的地標：${escapeHtml(req.landmark)}</p>
            <div class="sim-message">已將你的需求與地標推播給附近 ${req.notifiedCount} 位開啟互助通知的市民。</div>
            <div class="sim-progress-steps">
              <div class="sim-step-row ${req.stage >= 1 ? 'done' : ''}">
                <span class="sim-step-dot"></span>
                <span>1. 有人收到（${req.notifiedCount} 位附近市民）</span>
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
          <span class="sim-badge sim-badge-rose">${req ? '我的即時求助 · 進度追蹤' : '我需要協助 · 免先配對'}</span>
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
      await handleLocalAction(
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
      await handleLocalAction(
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

  const renderUnified = () => {
    if (!unifiedScreen) return;
    const c = serverState.companion || { status: 'idle' };
    const n = serverState.nearby || { active: false };
    const h = serverState.help || { myRequest: null, incomingRequests: [] };
    const gps = localDraft.nearbyGps;

    const isOnlineCompanion =
      (c.status === 'waiting' && c.myRole === 'online') ||
      (c.status === 'paired' && c.myRole === 'online');

