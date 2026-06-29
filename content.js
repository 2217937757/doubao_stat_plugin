const {
  CONFIG,
  ensureStorage,
  saveState,
  ensureDailyRecord,
  getTodayString,
  normalizeText,
} = window.DoubaoStatShared;

const runtimeState = {
  lastActivityAt: Date.now(),
  lastDurationFlushAt: Date.now(),
  lastUrl: location.href,
  lastSessionKey: "",
  lastPromptSignature: "",
  lastPromptAt: 0,
  sendObserver: null,
  routeObserver: null,
  activityIntervalId: null,
  contextInvalidated: false,
};

function noteActivity() {
  runtimeState.lastActivityAt = Date.now();
}

function buildSessionKey(url = location.href) {
  try {
    const currentUrl = new URL(url);
    return `${currentUrl.pathname}${currentUrl.search}` || "/";
  } catch (error) {
    return url;
  }
}

function findComposer() {
  return (
    document.querySelector('textarea[placeholder*="输入"]') ||
    document.querySelector("textarea") ||
    document.querySelector('[contenteditable="true"]')
  );
}

function getComposerText(composerElement) {
  if (!composerElement) {
    return "";
  }

  if ("value" in composerElement) {
    return composerElement.value;
  }

  return composerElement.innerText || composerElement.textContent || "";
}

function isDuplicatePrompt(signature) {
  const now = Date.now();
  const isDuplicate =
    runtimeState.lastPromptSignature === signature &&
    now - runtimeState.lastPromptAt < CONFIG.promptDedupeWindowMs;

  runtimeState.lastPromptSignature = signature;
  runtimeState.lastPromptAt = now;
  return isDuplicate;
}

async function ensureSessionCount(state) {
  const sessionKey = buildSessionKey();
  if (!sessionKey) {
    return;
  }

  if (!runtimeState.lastSessionKey) {
    runtimeState.lastSessionKey = sessionKey;
  }

  if (state.currentSessionKey === sessionKey) {
    return;
  }

  runtimeState.lastSessionKey = sessionKey;
  state.currentSessionKey = sessionKey;

  const todayKey = getTodayString();
  const dailyRecord = ensureDailyRecord(state, todayKey);
  state.stats.totalSessions += 1;
  dailyRecord.sessions += 1;
}

async function recordSendCount(rawText, source) {
  if (runtimeState.contextInvalidated) {
    return;
  }

  const promptText = normalizeText(rawText);
  if (!promptText) {
    return;
  }

  const signature = `${buildSessionKey()}::${promptText}`;
  if (isDuplicatePrompt(signature)) {
    return;
  }

  noteActivity();

  const nextState = await ensureStorage();
  await ensureSessionCount(nextState);

  const todayKey = getTodayString();
  const dailyRecord = ensureDailyRecord(nextState, todayKey);

  nextState.stats.totalUserMessages += 1;

  dailyRecord.userMessages += 1;

  await saveState(nextState);
}

async function flushActiveDuration(forceSave) {
  if (runtimeState.contextInvalidated) {
    return;
  }

  const now = Date.now();
  const seconds = Math.floor((now - runtimeState.lastDurationFlushAt) / 1000);

  if (seconds <= 0) {
    return;
  }

  runtimeState.lastDurationFlushAt = now;

  if (now - runtimeState.lastActivityAt > CONFIG.idleTimeoutMs) {
    return;
  }

  if (document.hidden && !forceSave) {
    return;
  }

  const nextState = await ensureStorage();
  const todayKey = getTodayString();
  const dailyRecord = ensureDailyRecord(nextState, todayKey);

  dailyRecord.activeSeconds += seconds;
  nextState.stats.totalActiveSeconds += seconds;

  await saveState(nextState);
}

function bindActivityListeners() {
  ["mousemove", "click", "keydown", "scroll", "focus"].forEach((eventName) => {
    document.addEventListener(
      eventName,
      () => {
        noteActivity();
      },
      true,
    );
  });
}

function findSendButton() {
  return (
    document.querySelector('button[data-testid="send-button"]') ||
    document.querySelector('button[aria-label*="发送"]') ||
    document.querySelector('button[aria-label*="Send"]')
  );
}

function bindSendListeners() {
  const observer = new MutationObserver(() => {
    if (runtimeState.contextInvalidated) {
      return;
    }

    const composer = findComposer();
    const sendButton = findSendButton();

    if (composer && !composer.dataset.doubaoStatKeyboardBound) {
      composer.dataset.doubaoStatKeyboardBound = "1";
      composer.addEventListener("keydown", (event) => {
        noteActivity();
        if (event.isComposing) {
          return;
        }
        if (event.key === "Enter" && !event.shiftKey) {
          recordSendCount(getComposerText(composer), "keyboard");
        }
      });
    }

    if (sendButton && !sendButton.dataset.doubaoStatPointerBound) {
      sendButton.dataset.doubaoStatPointerBound = "1";
      sendButton.addEventListener("pointerdown", () => {
        recordSendCount(getComposerText(findComposer()), "button");
      });
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  runtimeState.sendObserver = observer;
}

function showContextInvalidatedBanner() {
  if (document.getElementById("doubao-stat-context-invalidated")) {
    return;
  }

  const container = document.createElement("div");
  container.id = "doubao-stat-context-invalidated";
  container.style.cssText = [
    "position: fixed",
    "top: 12px",
    "right: 12px",
    "z-index: 2147483647",
    "max-width: 360px",
    "padding: 12px 12px",
    "border-radius: 12px",
    "background: rgba(17, 24, 39, 0.92)",
    "color: #ffffff",
    "font-size: 12px",
    "line-height: 1.5",
    "box-shadow: 0 12px 30px rgba(0, 0, 0, 0.25)",
  ].join(";");

  container.innerHTML = `
    <div style="font-weight: 700; margin-bottom: 6px;">插件已重新加载</div>
    <div style="opacity: 0.9; margin-bottom: 10px;">
      当前页面的扩展上下文已失效，请刷新豆包页面后继续统计。
    </div>
    <button id="doubao-stat-refresh-btn" style="
      border: 0;
      border-radius: 10px;
      padding: 8px 10px;
      background: #2563eb;
      color: #ffffff;
      cursor: pointer;
      font-size: 12px;
      font-weight: 700;
    ">刷新页面</button>
  `;

  document.documentElement.appendChild(container);

  const refreshBtn = document.getElementById("doubao-stat-refresh-btn");
  refreshBtn?.addEventListener("click", () => {
    location.reload();
  });
}

function handleContextInvalidated() {
  if (runtimeState.contextInvalidated) {
    return;
  }

  runtimeState.contextInvalidated = true;

  if (runtimeState.activityIntervalId) {
    clearInterval(runtimeState.activityIntervalId);
    runtimeState.activityIntervalId = null;
  }

  runtimeState.sendObserver?.disconnect?.();
  runtimeState.sendObserver = null;

  runtimeState.routeObserver?.disconnect?.();
  runtimeState.routeObserver = null;

  showContextInvalidatedBanner();
}

function bindLifecycleListeners() {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      flushActiveDuration(true);
    } else {
      noteActivity();
      runtimeState.lastDurationFlushAt = Date.now();
    }
  });

  window.addEventListener("beforeunload", () => {
    flushActiveDuration(true);
  });

  runtimeState.activityIntervalId = window.setInterval(() => {
    flushActiveDuration(false);
  }, CONFIG.activityFlushIntervalMs);

  const routeObserver = new MutationObserver(() => {
    if (runtimeState.contextInvalidated) {
      return;
    }

    if (location.href === runtimeState.lastUrl) {
      return;
    }

    flushActiveDuration(true);
    runtimeState.lastUrl = location.href;
    runtimeState.lastDurationFlushAt = Date.now();
    noteActivity();

    ensureStorage().then((state) => {
      ensureSessionCount(state);
      saveState(state);
    });
  });

  routeObserver.observe(document, {
    childList: true,
    subtree: true,
  });

  runtimeState.routeObserver = routeObserver;
}

async function bootstrap() {
  const state = await ensureStorage();
  runtimeState.lastSessionKey = buildSessionKey();
  noteActivity();
  bindActivityListeners();
  bindSendListeners();
  bindLifecycleListeners();
  await ensureSessionCount(state);
  await saveState(state);

  window.addEventListener("doubao-stat-context-invalidated", () => {
    handleContextInvalidated();
  });
}

bootstrap();
