const {
  STORAGE_KEY,
  ensureStorage,
  formatSeconds,
  downloadTextFile,
  safeStorageRemove,
} = window.DoubaoStatShared;

let cachedState = null;
const HEATMAP_RANGE_STORAGE_KEY = "doubao_stat_heatmap_range_days";

function pad2(value) {
  return String(value).padStart(2, "0");
}

function formatDateKey(date) {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}-${month}-${day}`;
}

function startOfWeek(date) {
  const copy = new Date(date);
  const day = copy.getDay();
  const diff = (day + 6) % 7;
  copy.setDate(copy.getDate() - diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(date, days) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getActivityLevel(count) {
  const safeCount = Number(count) || 0;
  if (safeCount <= 0) {
    return 0;
  }

  // 颜色标准：按发送次数（活跃次数）每 10 次为一档。
  // 0: 0
  // 1: 1-10
  // 2: 11-20
  // 3: 21-30
  // 4: 31+（超过 40 次也保持最深色）
  const level = Math.floor((safeCount - 1) / 10) + 1;
  return clamp(level, 1, 4);
}

function getSelectedHeatmapRangeDays() {
  const saved = Number(localStorage.getItem(HEATMAP_RANGE_STORAGE_KEY));
  if ([30, 90, 180, 365].includes(saved)) {
    return saved;
  }
  return 90;
}

function setSelectedHeatmapRangeDays(value) {
  const days = Number(value);
  if (![30, 90, 180, 365].includes(days)) {
    return;
  }
  localStorage.setItem(HEATMAP_RANGE_STORAGE_KEY, String(days));
}

function formatTooltipText(payload) {
  return `日期：${payload.dateKey}\n活跃次数：${payload.count} 次\n会话：${payload.sessions} 个\n活跃时长：${formatSeconds(payload.activeSeconds)}`;
}

function positionTooltip(tooltipElement, mouseEvent) {
  const offset = 12;
  const tooltipRect = tooltipElement.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  let left = mouseEvent.clientX + offset;
  let top = mouseEvent.clientY + offset;

  if (left + tooltipRect.width + offset > viewportWidth) {
    left = mouseEvent.clientX - tooltipRect.width - offset;
  }

  if (top + tooltipRect.height + offset > viewportHeight) {
    top = mouseEvent.clientY - tooltipRect.height - offset;
  }

  tooltipElement.style.left = `${Math.max(8, left)}px`;
  tooltipElement.style.top = `${Math.max(8, top)}px`;
}

function bindHeatmapTooltip() {
  const heatmapGrid = document.getElementById("heatmapGrid");
  const tooltip = document.getElementById("heatmapTooltip");
  if (!heatmapGrid || !tooltip) {
    return;
  }
  if (heatmapGrid.dataset.tooltipBound === "1") {
    return;
  }
  heatmapGrid.dataset.tooltipBound = "1";

  heatmapGrid.addEventListener("mousemove", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    // 修改点：增加对 data-date 的存在性检查，过滤掉图例（legend）中的 cell
    if (!target.classList.contains("heatmap-cell") || !target.getAttribute("data-date")) {
      tooltip.style.opacity = "0";
      return;
    }

    const dateKey = target.getAttribute("data-date");
    const count = Number(target.getAttribute("data-count") || 0);
    const sessions = Number(target.getAttribute("data-sessions") || 0);
    const activeSeconds = Number(target.getAttribute("data-active-seconds") || 0);

    tooltip.textContent = formatTooltipText({
      dateKey,
      count,
      sessions,
      activeSeconds,
    });
    tooltip.style.opacity = "1";
    positionTooltip(tooltip, event);
  });
  heatmapGrid.addEventListener("mouseleave", () => {
    tooltip.style.opacity = "0";
  });
}

function renderSummary(state) {
  const summaryGrid = document.getElementById("summaryGrid");
  const cards = [
    {
      label: "累计发送消息",
      value: `${state.stats.totalUserMessages} 条`,
    },
    {
      label: "累计会话",
      value: `${state.stats.totalSessions} 个`,
    },
    {
      label: "累计活跃时长",
      value: formatSeconds(state.stats.totalActiveSeconds),
    },
  ];

  summaryGrid.innerHTML = cards
    .map(
      (item) => `
        <div class="summary-card">
          <span class="summary-label">${item.label}</span>
          <strong class="summary-value">${item.value}</strong>
        </div>
      `,
    )
    .join("");
}

function renderHeatmap(state, rangeDays) {
  const heatmapGrid = document.getElementById("heatmapGrid");
  const heatmapMonths = document.getElementById("heatmapMonths");

  if (!heatmapGrid || !heatmapMonths) {
    return;
  }

  // 【核心修复 1】：在渲染新内容前，强制清空容器内的所有 HTML。
  // 这可以防止因为某些逻辑导致的“旧数据叠加到新数据上”的情况。
  heatmapGrid.innerHTML = "";
  heatmapMonths.innerHTML = "";

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const endDate = today;
  const safeRangeDays = [30, 90, 180, 365].includes(Number(rangeDays))
    ? Number(rangeDays)
    : 90;
  const startDate = addDays(endDate, -(safeRangeDays - 1));
  const gridStart = startOfWeek(startDate);

  const days = [];
  let cursor = new Date(gridStart);

  while (cursor <= endDate) {
    const dateKey = formatDateKey(cursor);
    const daily = state.daily?.[dateKey];
    const count = Number(daily?.userMessages || 0);
    days.push({
      date: new Date(cursor),
      dateKey,
      count,
      sessions: Number(daily?.sessions || 0),
      activeSeconds: Number(daily?.activeSeconds || 0),
    });
    cursor = addDays(cursor, 1);
  }

  const weeks = Math.ceil(days.length / 7);
  heatmapGrid.style.gridTemplateColumns = `repeat(${weeks}, var(--heatmap-cell-size))`;

  const gridHtml = days
    .map((item) => {
      const level = getActivityLevel(item.count);
      const inRange = item.date >= startDate && item.date <= endDate;
      return `
        <span
          class="heatmap-cell level-${level}${inRange ? "" : " is-outside"}"
          data-date="${item.dateKey}"
          data-count="${item.count}"
          data-sessions="${item.sessions}"
          data-active-seconds="${item.activeSeconds}"
        ></span>
      `;
    })
    .join("");
    
      // 赋值给 DOM
  heatmapGrid.innerHTML = gridHtml;

  const monthLabels = [];
  for (let weekIndex = 0; weekIndex < weeks; weekIndex += 1) {
    const weekStart = addDays(gridStart, weekIndex * 7);
    if (weekStart.getDate() <= 7) {
      monthLabels.push({
        weekIndex,
        label: `${weekStart.getMonth() + 1}月`,
      });
    }
  }

  heatmapMonths.style.gridTemplateColumns = `repeat(${weeks}, var(--heatmap-cell-size))`;
  heatmapMonths.innerHTML = monthLabels

    .map((item) => {
      const column = clamp(item.weekIndex + 1, 1, weeks);
      return `<span class="heatmap-month" style="grid-column:${column};">${item.label}</span>`;
    })
    .join("");

      // 【核心修复 2】：在渲染完成后，确保 tooltip 被重置。
  const tooltip = document.getElementById("heatmapTooltip");
  if (tooltip) {
    tooltip.style.opacity = "0";
  }
  
  bindHeatmapTooltip();
}

function renderDaily(state) {
  const dailyBox = document.getElementById("dailyBox");
  const dayKeys = Object.keys(state.daily || {})
    .sort()
    .reverse()
    .slice(0, 14);

  if (dayKeys.length === 0) {
    dailyBox.innerHTML = '<div class="empty-box">暂无每日统计数据</div>';
    return;
  }

  dailyBox.innerHTML = dayKeys
    .map((dayKey) => {
      const item = state.daily[dayKey];
      return `
        <div class="day-row">
          <div class="day-date">${dayKey}</div>
          <div class="day-info">
            <span>发送 ${item.userMessages} 条</span>
            <span>会话 ${item.sessions} 个</span>
            <span>活跃 ${formatSeconds(item.activeSeconds)}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

function exportJson(state) {
  const payload = {
    version: state.version,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    stats: state.stats,
    daily: state.daily,
  };
  const content = JSON.stringify(payload, null, 2);
  const fileName = `豆包使用统计_${new Date().toLocaleDateString("zh-CN")}.json`;
  downloadTextFile(content, fileName, "application/json");
}

async function reloadView() {
  cachedState = await ensureStorage();
  renderSummary(cachedState);
  renderHeatmap(cachedState, getSelectedHeatmapRangeDays());
  renderDaily(cachedState);
}

function bindEvents() {
  document.getElementById("refreshBtn").addEventListener("click", reloadView);

  const rangeSelect = document.getElementById("heatmapRangeSelect");
  if (rangeSelect) {
    rangeSelect.value = String(getSelectedHeatmapRangeDays());
    rangeSelect.addEventListener("change", () => {
      setSelectedHeatmapRangeDays(rangeSelect.value);
      if (cachedState) {
        renderHeatmap(cachedState, getSelectedHeatmapRangeDays());
      }
    });
  }

  document.getElementById("exportJsonBtn").addEventListener("click", () => {
    if (cachedState) {
      exportJson(cachedState);
    }
  });

  document.getElementById("clearBtn").addEventListener("click", async () => {
    if (!window.confirm("确认清空所有统计数据？此操作无法恢复。")) {
      return;
    }

    await safeStorageRemove([STORAGE_KEY, "doubao_stat"]);
    await reloadView();
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[STORAGE_KEY]) {
      return;
    }
    reloadView();
  });
}

bindEvents();
reloadView();
