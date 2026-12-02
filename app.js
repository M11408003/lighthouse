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

const openVideo110App = () => {
    const ua = navigator.userAgent || '';
    const isAndroid = /Android/i.test(ua);
    const isIOS = /iPhone|iPad|iPod/i.test(ua);

    const androidStoreUrl =
      'https://play.google.com/store/apps/details?id=tw.gov.npa.videocall&hl=zh_TW';
    const iosStoreUrl =
      'https://apps.apple.com/tw/app/110%E8%A6%96%E8%A8%8A%E5%A0%B1%E6%A1%88/id1438297236';

    if (isAndroid) {
      // 嘗試直接喚起已安裝的 110 視訊報案 App，若未安裝則導向 Google Play
      window.location.href = `intent://#Intent;package=tw.gov.npa.videocall110;scheme=videocall110;S.browser_fallback_url=${encodeURIComponent(androidStoreUrl)};end`;
    } else if (isIOS) {
      window.location.href = iosStoreUrl;
    } else {
      window.open(androidStoreUrl, '_blank', 'noopener,noreferrer');
    }
  };

const getVideo110Url = () => {
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    return isIOS
      ? 'https://apps.apple.com/tw/app/110%E8%A6%96%E8%A8%8A%E5%A0%B1%E6%A1%88/id1172052836'
      : 'https://play.google.com/store/apps/details?id=tw.gov.npa.videocall&hl=zh_TW';
  };

  const buildHelpFormOrTrackerHtml = (inputId) => {
    const h = serverState.help || { myRequest: null };
    const req = h.myRequest;
    const gps = localDraft.helpGps;
    const video110Url = getVideo110Url();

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
            <a
              href="${video110Url}"
              target="_blank"
              rel="noopener noreferrer"
              class="sim-btn sim-btn-rose"
              style="display:block;text-align:center;text-decoration:none;"
            >
              開啟 110 視訊報案 App ↗
            </a>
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
            <a
              href="${video110Url}"
              target="_blank"
              rel="noopener noreferrer"
              class="sim-chip"
              style="display:inline-flex;align-items:center;text-decoration:none;border-color:rgba(251,113,133,0.55);background:var(--rose-soft);color:var(--rose);font-weight:600;"
            >
              110 視訊報案 App ↗
            </a>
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
    } else if (action === 'video110') {
      openVideo110App();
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

    const incomingAlertHtml = n.active ? buildIncomingRequestsHtml() : '';
    const companionPart = buildCompanionBodyHtml('uni');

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
  const reportGpsBtn = document.getElementById('reportGpsBtn');
  const reportGpsStatus = document.getElementById('reportGpsStatus');
  const myReportsManager = document.getElementById('myReportsManager');
  const myReportsList = document.getElementById('myReportsList');

  const reportGpsState = {
    enabled: false,
    loading: false,
    lat: null,
    lng: null,
  };

  const DISTRICT_LATLNG = {
    中正區: [25.0324, 121.5199],
    大安區: [25.0267, 121.5435],
    中山區: [25.0685, 121.5335],
    信義區: [25.0306, 121.5701],
    松山區: [25.0545, 121.5576],
    萬華區: [25.0294, 121.4979],
    文山區: [24.9896, 121.5704],
    南港區: [25.0384, 121.6114],
    內湖區: [25.0697, 121.5889],
    士林區: [25.0928, 121.5246],
    北投區: [25.1324, 121.5013],
    大同區: [25.0635, 121.5131],
    板橋區: [25.0114, 121.4591],
    新莊區: [25.0359, 121.4504],
    中和區: [24.9994, 121.4988],
    永和區: [25.0085, 121.5153],
    三重區: [25.0615, 121.4881],
    蘆洲區: [25.0849, 121.4735],
    土城區: [24.9722, 121.4433],
    新店區: [24.9675, 121.5417],
    汐止區: [25.0673, 121.6584],
    淡水區: [25.1695, 121.4458],
    樹林區: [24.9907, 121.4205],
    三峽區: [24.9347, 121.3689],
    瑞芳區: [25.1089, 121.8062],
  };

  const FALLBACK_MARKERS = [
    {
      id: 'm1',
      title: '捷運古亭站 2 號出口北側轉角',
      district: '中正區',
      category: 'issue',
      period: '近 7 日 · 3 筆環境觀察',
      summary: '轉角第二盞路燈閃爍不亮，夜間視線較暗，建議靠騎樓側步行；已彙整待轉介路燈維護單位。',
      lat: 25.0268,
      lng: 121.5229,
    },
    {
      id: 'm2',
      title: '捷運中山站 4 號出口線形公園段',
      district: '中山區',
      category: 'positive',
      period: '近 7 日 · 6 筆友善回饋',
      summary: '晚間十一點前照明充足、行人穩定，周邊超商與站務人員視線可及，夜歸感受安心。',
      lat: 25.0527,
      lng: 121.5204,
    },
    {
      id: 'm3',
      title: '板橋府中商圈後站街口便利商店',
      district: '板橋區',
      category: 'partner',
      period: '合作店家 · 24 小時營業',
      summary: '提供夜間臨時停靠、協助聯繫站務或警政人員，店內張貼「夜光同行」友善識別貼紙。',
      lat: 25.0085,
      lng: 121.4594,
    },
    {
      id: 'm4',
      title: '捷運內湖站 1 號出口後方人行道',
      district: '內湖區',
      category: 'resolved',
      period: '已轉介 · 台北市公園路燈工程管理處',
      summary: '市民回報樹枝遮蔽路燈照明，經轉介修剪後亮度已恢復正常。',
      lat: 25.0836,
      lng: 121.5944,
    },
  ];

  const myCreatedMarkerIds = new Set();
  const deletedMarkerIds = new Set();

  let selectedMarkerId = 'm1';
  let activeFilter = 'all';
  let leafletMap = null;
  let leafletLayerGroup = null;
  let lastRenderedSignature = '';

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

  const jitterCoord = (base, delta = 0.004) =>
    Number((base + (Math.random() - 0.5) * delta).toFixed(5));

  const resolvedCoordsCache = new Map();
  const getMarkerLatLng = (m) => {
    if (typeof m.lat === 'number' && typeof m.lng === 'number') {
      return [m.lat, m.lng];
    }
    if (resolvedCoordsCache.has(m.id)) {
      return resolvedCoordsCache.get(m.id);
    }
    let coords;
    if (m.district && DISTRICT_LATLNG[m.district]) {
      const [bLat, bLng] = DISTRICT_LATLNG[m.district];
      coords = [jitterCoord(bLat, 0.006), jitterCoord(bLng, 0.006)];
    } else {
      coords = [jitterCoord(25.042, 0.03), jitterCoord(121.535, 0.04)];
    }
    resolvedCoordsCache.set(m.id, coords);
    return coords;
  };

  const initLeafletMap = () => {
    if (leafletMap || !mapCanvas || typeof window.L === 'undefined') return;
    leafletMap = window.L.map(mapCanvas, {
      center: [25.0418, 121.525],
      zoom: 12,
      zoomControl: true,
    });

    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(leafletMap);

    leafletLayerGroup = window.L.layerGroup().addTo(leafletMap);
  };

  const getActiveMarkers = () => {
    const srv = serverState.mapMarkers;
    const base = Array.isArray(srv) && srv.length > 0 ? srv : FALLBACK_MARKERS;
    return base.filter((m) => !deletedMarkerIds.has(m.id));
  };

  const deleteMarkerById = (markerId) => {
    if (!markerId) return;
    if (!window.confirm('確定要刪除這筆地圖回報嗎？')) return;

    deletedMarkerIds.add(markerId);
    myCreatedMarkerIds.delete(markerId);
    resolvedCoordsCache.delete(markerId);

    const fallbackIdx = FALLBACK_MARKERS.findIndex((m) => m.id === markerId);
    if (fallbackIdx !== -1) {
      FALLBACK_MARKERS.splice(fallbackIdx, 1);
    }

    if (Array.isArray(serverState.mapMarkers)) {
      serverState.mapMarkers = serverState.mapMarkers.filter(
        (m) => m.id !== markerId,
      );
    }

    const remaining = getActiveMarkers();
    if (selectedMarkerId === markerId) {
      selectedMarkerId = remaining[0]?.id || '';
    }
    lastRenderedSignature = '';
    renderMap();

    if (reportFeedback) {
      reportFeedback.textContent = '已成功刪除該筆地圖回報。';
    }
  };

  const renderMyReportsList = (markers) => {
    if (!myReportsManager || !myReportsList) return;
    const myItems = markers.filter(
      (m) => myCreatedMarkerIds.has(m.id) || String(m.id).startsWith('local-'),
    );

    if (myItems.length === 0) {
      myReportsManager.style.display = 'none';
      myReportsList.innerHTML = '';
      return;
    }

    myReportsManager.style.display = 'block';
    myReportsList.innerHTML = myItems
      .map((item) => {
        const col = colorForCategory(item.category);
        return `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;padding:0.48rem 0.65rem;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid var(--border-subtle);">
            <div style="min-width:0;">
              <div style="font-size:0.82rem;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-right:6px;"></span>${escapeHtml(item.title)}
              </div>
              <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(labelForCategory(item.category))}${item.district ? ` · ${escapeHtml(item.district)}` : ''}</div>
            </div>
            <button
              type="button"
              data-delete-marker="${escapeHtml(item.id)}"
              style="flex:none;padding:0.28rem 0.65rem;border-radius:999px;border:1px solid rgba(251,113,133,0.45);background:var(--rose-soft);color:var(--rose);font-family:inherit;font-size:0.75rem;font-weight:600;cursor:pointer;"
            >
              刪除
            </button>
          </div>
        `;
      })
      .join('');
  };

  const renderMap = () => {
    if (!mapCanvas) return;
    initLeafletMap();

    const markers = getActiveMarkers();
    renderMyReportsList(markers);

    const visibleMarkers = markers.filter((m) =>
      activeFilter === 'all' ? true : m.category === activeFilter,
    );

    const signature = JSON.stringify({
      activeFilter,
      selectedMarkerId,
      ids: visibleMarkers.map((m) => `${m.id}:${m.category}:${m.title}`),
    });

    if (leafletMap && leafletLayerGroup && signature !== lastRenderedSignature) {
      lastRenderedSignature = signature;
      leafletLayerGroup.clearLayers();

      visibleMarkers.forEach((m) => {
        const col = colorForCategory(m.category);
        const isSelected = m.id === selectedMarkerId;
        const [lat, lng] = getMarkerLatLng(m);

        const icon = window.L.divIcon({
          className: 'lh-map-pin',
          iconSize: [28, 28],
          iconAnchor: [14, 14],
          html: `
            <div class="lh-pin-wrap ${isSelected ? 'selected' : ''}">
              <span class="lh-pin-glow" style="background:${col};"></span>
              <span class="lh-pin-core" style="background:${col};"></span>
            </div>
          `,
        });

        const markerObj = window.L.marker([lat, lng], { icon });
        markerObj.bindTooltip(escapeHtml(m.title), {
          direction: 'top',
          offset: [0, -10],
        });
        markerObj.on('click', () => {
          selectedMarkerId = m.id;
          leafletMap.panTo([lat, lng]);
          renderMap();
        });
        markerObj.addTo(leafletLayerGroup);
      });
    }

    const selected =
      markers.find((m) => m.id === selectedMarkerId) || visibleMarkers[0];

    if (mapDetailCard && selected) {
      const col = colorForCategory(selected.category);
      const canDelete =
        myCreatedMarkerIds.has(selected.id) ||
        String(selected.id).startsWith('local-');

      const deleteBtnHtml = canDelete
        ? `
          <div style="margin-top:0.85rem;padding-top:0.75rem;border-top:1px solid var(--border-subtle);display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
            <span style="font-size:0.78rem;color:var(--text-muted);">回報內容有誤？</span>
            <button
              type="button"
              data-delete-marker="${escapeHtml(selected.id)}"
              style="padding:0.35rem 0.78rem;border-radius:999px;border:1px solid rgba(251,113,133,0.45);background:var(--rose-soft);color:var(--rose);font-family:inherit;font-size:0.8rem;font-weight:600;cursor:pointer;"
            >
              刪除此筆回報
            </button>
          </div>
        `
        : '';

      mapDetailCard.innerHTML = `
        <span class="tag" style="background:rgba(255,255,255,0.07);color:${col};">
          ${escapeHtml(selected.statusLabel || labelForCategory(selected.category))}
        </span>
        <h3 style="margin-top:0.65rem;">${escapeHtml(selected.title)}</h3>
        ${selected.district ? `<p class="muted-note" style="margin:0.1rem 0 0.4rem;">📍 ${escapeHtml(selected.district)}</p>` : ''}
        <p class="muted-note">回報期間：${escapeHtml(selected.period || '剛剛回報')}</p>
        <p>${escapeHtml(selected.summary || '市民已標記此路段觀察。')}</p>
        <p class="muted-note" style="font-size:0.8rem;">公開地圖僅呈現環境觀察，個人即時求助地點與同行紀錄不會公開顯示。</p>
        ${deleteBtnHtml}
      `;
    } else if (mapDetailCard && !selected) {
      mapDetailCard.innerHTML = `<p style="color:var(--text-muted);font-size:0.9rem;">點擊地圖上的標記查看詳情</p>`;
    }
  };

  mapDetailCard?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-marker]');
    if (delBtn) deleteMarkerById(delBtn.dataset.deleteMarker);
  });

  myReportsList?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-marker]');
    if (delBtn) deleteMarkerById(delBtn.dataset.deleteMarker);
  });

  reportGpsBtn?.addEventListener('click', () => {
    if (reportGpsState.enabled) {
      reportGpsState.enabled = false;
      reportGpsState.lat = null;
      reportGpsState.lng = null;
      reportGpsBtn.classList.remove('active');
      reportGpsBtn.textContent = '開啟定位';
      if (reportGpsStatus) {
        reportGpsStatus.textContent = '定位已關閉（可手動輸入路段）';
      }
      return;
    }

    if (!navigator.geolocation) {
      if (reportGpsStatus) {
        reportGpsStatus.textContent = '此瀏覽器不支援定位，請手動輸入地點。';
      }
      return;
    }

    reportGpsState.loading = true;
    reportGpsBtn.textContent = '定位中…';
    if (reportGpsStatus) {
      reportGpsStatus.textContent = '正在取得目前所在位置…';
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        reportGpsState.loading = false;
        reportGpsState.enabled = true;
        reportGpsState.lat = lat;
        reportGpsState.lng = lng;

        reportGpsBtn.classList.add('active');
        reportGpsBtn.textContent = '已開啟定位';
        if (reportGpsStatus) {
          reportGpsStatus.textContent = `已鎖定位置（${lat}°N, ${lng}°E）`;
        }

        const locInput = document.getElementById('reportLocationInput');
        if (locInput && !locInput.value.trim()) {
          locInput.value = `目前定位路段（${lat.toFixed(4)}, ${lng.toFixed(4)}）`;
        }
        if (leafletMap) {
          leafletMap.setView([lat, lng], 15);
        }
      },
      (err) => {
        reportGpsState.loading = false;
        reportGpsState.enabled = false;
        reportGpsBtn.textContent = '開啟定位';
        const msgMap = {
          1: '未允許定位權限，請在瀏覽器允許位置存取或手動輸入。',
          2: '目前無法取得裝置位置，請改用手動輸入。',
          3: '定位逾時，請再試一次。',
        };
        if (reportGpsStatus) {
          reportGpsStatus.textContent = msgMap[err.code] || '定位失敗，請手動輸入。';
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
    );
  });

  mapFilters?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    mapFilters
      .querySelectorAll('.filter-chip')
      .forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    activeFilter = chip.dataset.filter;
    renderMap();
  });

  reportForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const location = document.getElementById('reportLocationInput')?.value.trim();
    if (!location) {
      if (reportFeedback) reportFeedback.textContent = '請輸入路段或地點名稱。';
      return;
    }
    const districtEl = document.getElementById('reportDistrictInput');
    const district = districtEl?.value.trim() || '';
    const category =
      document.querySelector('input[name="reportType"]:checked')?.value || 'issue';
    const note = document.getElementById('reportNoteInput')?.value.trim() || '';

    const targetMarker = {
      id: `local-${Date.now()}`,
      title: location,
      district,
      category,
      period: '剛剛回報',
      summary: note || '市民已新增此路段夜行觀察。',
      lat: reportGpsState.enabled ? reportGpsState.lat : undefined,
      lng: reportGpsState.enabled ? reportGpsState.lng : undefined,
    };

    FALLBACK_MARKERS.unshift(targetMarker);
    myCreatedMarkerIds.add(targetMarker.id);
    selectedMarkerId = targetMarker.id;

    const [lat, lng] = getMarkerLatLng(targetMarker);
    if (leafletMap) {
      leafletMap.setView([lat, lng], 15);
    }
    lastRenderedSignature = '';
    renderMap();

    if (reportFeedback) {
      reportFeedback.textContent = `已將「${location}」加入地圖（${labelForCategory(category)}）。可在下方清單或上方詳情卡隨時刪除。`;
    }
    document.getElementById('reportLocationInput').value = '';
    document.getElementById('reportNoteInput').value = '';
    if (districtEl) districtEl.value = '';
  });

  // ---------------------------------------------------------------------------
  // Render All & Initial Sync
  // ---------------------------------------------------------------------------
  const renderAll = () => {
    withPreservedFocus(companionScreen, renderCompanion);
    withPreservedFocus(nearbyScreen, renderNearby);
    withPreservedFocus(helpScreen, renderHelp);
    withPreservedFocus(unifiedScreen, renderUnified);
    renderMap();
  };

  syncFromLocalStorage();
  renderAll();
})();
