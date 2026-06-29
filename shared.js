// 统一管理扩展的存储键、默认结构和通用工具，避免 content/popup 各自维护一套逻辑。
(function initDoubaoStatShared() {
  const STORAGE_KEY = "doubao_stat_v3";

  const CONFIG = {
    idleTimeoutMs: 5 * 60 * 1000,
    activityFlushIntervalMs: 30 * 1000,
    responsePollIntervalMs: 1500,
    responseCaptureTimeoutMs: 3 * 60 * 1000,
    responseCaptureHardTimeoutMs: 10 * 60 * 1000,
    promptDedupeWindowMs: 2500,
  };

  let extensionContextAlive = true;
  let hasNotifiedContextInvalidated = false;

  function createEmptyDailyRecord() {
    return {
      userMessages: 0,
      assistantMessages: 0,
      sessions: 0,
      activeSeconds: 0,
      code: 0,
      image: 0,
      chat: 0,
    };
  }

  function createEmptyState() {
    const now = Date.now();
    return {
      version: 3,
      createdAt: now,
      updatedAt: now,
      stats: {
        totalUserMessages: 0,
        totalAssistantMessages: 0,
        totalSessions: 0,
        totalActiveSeconds: 0,
        typeCount: {
          chat: 0,
          code: 0,
          image: 0,
        },
      },
      daily: {},
      sessions: [],
      messages: [],
      currentSessionId: null,
      currentSessionKey: null,
    };
  }

  function cloneJsonSafe(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeText(value) {
    return String(value || "")
      .replace(/\r/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function getTodayString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function ensureDailyRecord(state, dayKey = getTodayString()) {
    if (!state.daily[dayKey]) {
      state.daily[dayKey] = createEmptyDailyRecord();
    }
    return state.daily[dayKey];
  }

  function createRecordId(prefix = "rec") {
    const randomPart = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now()}_${randomPart}`;
  }

  function getTextPreview(text, maxLength = 60) {
    const normalized = normalizeText(text);
    if (normalized.length <= maxLength) {
      return normalized;
    }
    return `${normalized.slice(0, maxLength)}...`;
  }

  function formatSeconds(seconds) {
    const safeSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
    const hour = Math.floor(safeSeconds / 3600);
    const minute = Math.floor((safeSeconds % 3600) / 60);
    const second = safeSeconds % 60;
    return `${hour}时${minute}分${second}秒`;
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function buildCsvRow(columns) {
    return columns
      .map((item) => `"${String(item ?? "").replace(/"/g, '""')}"`)
      .join(",");
  }

  function downloadTextFile(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function isExtensionContextInvalidatedError(error) {
    const message = String(error?.message || error || "");
    return (
      message.includes("Extension context invalidated") ||
      message.includes("context invalidated")
    );
  }

  function notifyContextInvalidated() {
    if (hasNotifiedContextInvalidated) {
      return;
    }

    hasNotifiedContextInvalidated = true;
    extensionContextAlive = false;

    try {
      window.dispatchEvent(
        new CustomEvent("doubao-stat-context-invalidated", {
          detail: {
            at: Date.now(),
          },
        }),
      );
    } catch (error) {
      // 忽略自定义事件派发失败的场景（极少见），仍然保持控制台提示。
    }

    console.warn("扩展上下文已失效，请刷新豆包页面后继续使用插件。");
  }

  function getStorageApi() {
    if (!extensionContextAlive) {
      return null;
    }

    if (
      typeof chrome === "undefined" ||
      !chrome.storage ||
      !chrome.storage.local
    ) {
      return null;
    }

    return chrome.storage.local;
  }

  async function safeStorageGet(keys) {
    const storage = getStorageApi();
    if (!storage) {
      return {};
    }

    try {
      return await storage.get(keys);
    } catch (error) {
      if (isExtensionContextInvalidatedError(error)) {
        notifyContextInvalidated();
        return {};
      }
      throw error;
    }
  }

  async function safeStorageSet(payload) {
    const storage = getStorageApi();
    if (!storage) {
      return false;
    }

    try {
      await storage.set(payload);
      return true;
    } catch (error) {
      if (isExtensionContextInvalidatedError(error)) {
        notifyContextInvalidated();
        return false;
      }
      throw error;
    }
  }

  async function safeStorageRemove(keys) {
    const storage = getStorageApi();
    if (!storage) {
      return false;
    }

    try {
      await storage.remove(keys);
      return true;
    } catch (error) {
      if (isExtensionContextInvalidatedError(error)) {
        notifyContextInvalidated();
        return false;
      }
      throw error;
    }
  }

  // 兼容旧版统计结构，尽量保留历史累计数据，避免升级后全部清零。
  function migrateLegacyState(rawState) {
    const nextState = createEmptyState();

    if (!rawState || typeof rawState !== "object") {
      return nextState;
    }

    if (rawState.stats) {
      nextState.stats = {
        ...nextState.stats,
        ...rawState.stats,
        typeCount: {
          ...nextState.stats.typeCount,
          ...(rawState.stats.typeCount || {}),
        },
      };
    } else {
      nextState.stats.totalUserMessages = Number(rawState.total_chat) || 0;
      nextState.stats.totalSessions = Number(rawState.total_session) || 0;
      nextState.stats.typeCount = {
        ...nextState.stats.typeCount,
        ...(rawState.type_count || {}),
      };
    }

    nextState.daily = cloneJsonSafe(rawState.daily || {});
    nextState.sessions = Array.isArray(rawState.sessions)
      ? cloneJsonSafe(rawState.sessions)
      : [];
    nextState.messages = Array.isArray(rawState.messages)
      ? cloneJsonSafe(rawState.messages)
      : [];
    nextState.currentSessionId = rawState.currentSessionId || null;
    nextState.currentSessionKey = rawState.currentSessionKey || null;
    nextState.createdAt = Number(rawState.createdAt) || nextState.createdAt;
    nextState.updatedAt = Number(rawState.updatedAt) || nextState.updatedAt;

    Object.keys(nextState.daily).forEach((dayKey) => {
      const legacyItem = nextState.daily[dayKey] || {};
      nextState.daily[dayKey] = {
        ...createEmptyDailyRecord(),
        ...legacyItem,
        userMessages:
          Number(legacyItem.userMessages ?? legacyItem.chat ?? 0) || 0,
        assistantMessages: Number(legacyItem.assistantMessages) || 0,
        sessions: Number(legacyItem.sessions ?? legacyItem.session ?? 0) || 0,
        activeSeconds:
          Number(legacyItem.activeSeconds ?? legacyItem.time ?? 0) || 0,
        code: Number(legacyItem.code) || 0,
        image: Number(legacyItem.image) || 0,
        chat: Number(legacyItem.chat ?? legacyItem.userMessages ?? 0) || 0,
      };
    });

    return nextState;
  }

  async function ensureStorage() {
    const result = await safeStorageGet([STORAGE_KEY, "doubao_stat"]);
    const rawState = result[STORAGE_KEY] || result.doubao_stat;
    const state = migrateLegacyState(rawState);

    if (!result[STORAGE_KEY] || result[STORAGE_KEY].version !== 3) {
      await saveState(state);
    }

    return state;
  }

  async function getState() {
    return ensureStorage();
  }

  async function saveState(state) {
    state.updatedAt = Date.now();
    await safeStorageSet({
      [STORAGE_KEY]: state,
    });
    return state;
  }

  function buildConversationRows(state) {
    const sessionsById = new Map(
      (state.sessions || []).map((session) => [session.id, session]),
    );

    const assistantReplyByPromptId = new Map();
    (state.messages || [])
      .filter((message) => message.role === "assistant" && message.replyTo)
      .forEach((message) => {
        assistantReplyByPromptId.set(message.replyTo, message);
      });

    return (state.messages || [])
      .filter((message) => message.role === "user")
      .map((message) => {
        const reply = assistantReplyByPromptId.get(message.id) || null;
        const session = sessionsById.get(message.sessionId) || null;
        return {
          prompt: message,
          reply,
          session,
        };
      })
      .sort((left, right) => right.prompt.createdAt - left.prompt.createdAt);
  }

  window.DoubaoStatShared = {
    STORAGE_KEY,
    CONFIG,
    createEmptyDailyRecord,
    createEmptyState,
    normalizeText,
    getTodayString,
    ensureDailyRecord,
    createRecordId,
    getTextPreview,
    formatSeconds,
    escapeHtml,
    buildCsvRow,
    downloadTextFile,
    isExtensionContextInvalidatedError,
    safeStorageGet,
    safeStorageSet,
    safeStorageRemove,
    notifyContextInvalidated,
    migrateLegacyState,
    ensureStorage,
    getState,
    saveState,
    buildConversationRows,
  };
})();
