/**
 * View switching and the header menu.
 *
 * Views: "home" (a mini calendar, tasks, the inbox), "calendar" (the calendar
 * + upcoming tasks), "sales" (open orders by type, then a customer's allocation and pick
 * tickets, one page), "campaigns" and "tradeShows"
 * (lists), "platforms" (banners), "styles" (the style database),
 * "photoshoots" (the shoots), "needToShoot" (styles waiting for one), "complete"
 * (styles shot or made in CG), "pos"
 * (N41's PO lines by ETA month), "magento" (the store's
 * products and categories, live), and "email" (the email templates). A record opens in a side pane over
 * whichever view is showing (js/item-pane.js, js/banners.js,
 * js/photoshoots.js, js/magento.js), not as a view of its own.
 */

const APP_VIEWS = ["home", "calendar", "messages", "sales", "activity", "n41Orders", "campaigns", "tradeShows", "platforms", "styles", "photoshoots", "needToShoot", "complete", "pos", "magento", "email"];

let currentAppView = "home";

/** Where the header's back button goes. Only view changes are recorded. */
const appViewHistory = [];
let navigatingBack = false;

function getCurrentAppView() {
  return currentAppView;
}

/** A PO's or an SO's page, open over its list — the back button closes it first. */
function isAppDetailOpen() {
  return (typeof isPoDetailOpen === "function" && isPoDetailOpen())
    || (typeof so !== "undefined" && Boolean(so.open) && currentAppView === "n41Orders");
}

function updateAppBackButton() {
  const btn = document.getElementById("appBackBtn");
  if (btn) btn.disabled = appViewHistory.length === 0 && !isAppDetailOpen();
}

/** The header's back: out of a PO / SO page to its list, else the page before. */
function appBack() {
  if (typeof isPoDetailOpen === "function" && isPoDetailOpen()) return closePoDetail();
  if (typeof so !== "undefined" && so.open && currentAppView === "n41Orders") {
    // Opened from another page (Sales, Customers, Activity): back to it.
    const from = so.openedFrom;
    closeSoDetail();
    if (from) goBackAppView(from);
    return;
  }
  goBackAppView("home");
}

/** Step back one view. `fallback` covers arriving with nothing behind you. */
function goBackAppView(fallback = "") {
  const previous = appViewHistory.pop();
  const target = previous ?? fallback;
  if (!target) return;

  navigatingBack = true;
  switchAppView(target);
  navigatingBack = false;
  updateAppBackButton();
}

function switchAppView(view) {
  if (!APP_VIEWS.includes(view)) return;
  // An unsaved Magento edit isn't dropped without asking.
  if (currentAppView !== view && !closeMagentoPane({ force: false })) return;
  // So isn't an unsaved email (js/email.js).
  if (currentAppView !== view && !confirmLeaveEmail()) return;
  // An open PO detail page gives way to the page picked (js/po-detail.js).
  if (typeof closePoDetail === "function") closePoDetail();

  if (!navigatingBack && currentAppView !== view) {
    appViewHistory.push(currentAppView);
    // A session's worth of back steps is plenty; don't grow without bound.
    if (appViewHistory.length > 50) appViewHistory.shift();
  }
  // The pane belongs to what you opened it from; a different section
  // starts clean.
  if (currentAppView !== view) {
    closeItemPane();
    closeBannerPane();
    closeShootPane();
    closeMgSalesPane();
    closeStylePane();
  }
  currentAppView = view;

  const panes = {
    campaignsToolbar: view === "campaigns",
    campaignsTableWrap: view === "campaigns",
    tradeShowsToolbar: view === "tradeShows",
    tradeShowsTableWrap: view === "tradeShows",
    platformsToolbar: view === "platforms",
    bannersTableWrap: view === "platforms",
    stylesToolbar: view === "styles",
    stylesTableWrap: view === "styles",
    stylesPager: view === "styles", // in the app footer
    needPager: view === "needToShoot", // in the app footer
    completeToolbar: view === "complete",
    completeTableWrap: view === "complete",
    completePager: view === "complete", // in the app footer
    photoshootsToolbar: isPhotoshootView(view),
    posToolbar: view === "pos",
    posTableWrap: view === "pos",
    magentoToolbar: view === "magento",
    emailToolbar: view === "email",
    emailWrap: view === "email",
    homeWrap: view === "home", // js/home.js
    calendarWrap: view === "calendar",
    salesWrap: view === "sales", // js/sales.js
    salesHeaderStats: view === "sales",
    // Home, Calendar and the Sales Dashboard fill the page — no footer.
    appFooter: !["home", "calendar", "sales"].includes(view),
    messagesWrap: view === "messages", // js/chat.js
    activityWrap: view === "activity", // js/activity.js
    // js/n41-orders.js — the SO table, or an SO's page (renderN41OrdersPage picks).
    n41OrdersWrap: view === "n41Orders",
    soToolbar: view === "n41Orders",
    soTableWrap: view === "n41Orders",
    soPager: view === "n41Orders", // in the app footer
  };
  Object.entries(panes).forEach(([id, visible]) => {
    const el = document.getElementById(id);
    if (el) el.hidden = !visible;
  });

  syncAppNav();

  // The grid needs real layout to size its rows, so render on entry.
  if (view === "calendar") renderCalendar();
  if (view === "home") renderHome();
  if (view === "sales") renderSalesPage();
  RECORD_LISTS[view]?.apply();
  if (view === "platforms") applyBannerFilters();
  if (view === "styles") {
    ensureStyleMgAvailability(); // Magento Status (js/magento-availability.js)
    applyStyleFilters();
  }
  if (isPhotoshootView(view)) renderPhotoshootsView();
  if (view === "complete") renderCompleteView();
  if (view === "pos") renderPoView();
  if (view === "magento") enterMagentoView();
  if (view === "email") renderEmailView();
  if (view === "messages") renderMessagesPage();
  if (view === "activity") renderActivityPage();
  if (view === "n41Orders") renderN41OrdersPage();
  // The photoshoot and Magento tables show and hide with their page, but
  // none of them belongs anywhere else.
  if (view !== "photoshoots") leaveShootsPage();
  if (!isPhotoshootView(view)) {
    document.getElementById("needTableWrap").hidden = true;
    document.getElementById("shootsTableWrap").hidden = true;
  }
  if (view !== "magento") {
    document.getElementById("mgProductsWrap").hidden = true;
    document.getElementById("mgCategoriesWrap").hidden = true;
    document.getElementById("mgOrdersWrap").hidden = true;
    document.getElementById("mgCustomersWrap").hidden = true;
    document.getElementById("mgPager").hidden = true; // in the app footer
  }
  updateAppBackButton();
}

// ── Left menu, page title, breadcrumbs ──────────────────────────────────────
//
// Home, then three groups — Marketing (Campaigns, Trade Shows, Platforms, E-Mail),
// Photoshoots (Styles, Need to Shoot, Complete, POs, Photoshoots), Magento (Products,
// Categories, Orders, Customers). The page you're on is filled in the menu,
// named in the header, with Home › group above it.

/** The page you're on: its group (none for Home) and title. */
function getAppPageInfo() {
  const item = document.querySelector(".app-sidenav-item.active");
  const title = (item?.querySelector(".app-sidenav-label") ?? item)?.textContent.trim() || "Home";
  let group = "";
  for (let el = item?.previousElementSibling; el; el = el.previousElementSibling) {
    if (el.classList.contains("app-sidenav-group")) { group = el.textContent.trim(); break; }
  }
  return { group, title };
}

/** Fill the page you're on in the menu; set the title and breadcrumbs. */
function syncAppNav() {
  document.querySelectorAll(".app-sidenav-item[data-view]").forEach(item => {
    const active = item.dataset.view === currentAppView
      && (!item.dataset.subview || item.dataset.subview === mgSubview);
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });

  const { group, title } = getAppPageInfo();
  const heading = document.getElementById("appPageTitle");
  if (heading) heading.textContent = title;
  document.title = currentAppView === "home" ? "MIOU MUSE" : `${title} · MIOU MUSE`;
  const crumbs = document.getElementById("appBreadcrumbs");
  if (crumbs) {
    crumbs.hidden = currentAppView === "home";
    const home = document.createElement("button");
    home.type = "button";
    home.className = "app-breadcrumb-link";
    home.textContent = "Home";
    home.addEventListener("click", () => switchAppView("home"));
    const sep = () => Object.assign(document.createElement("span"), { className: "app-breadcrumb-sep", textContent: "›" });
    crumbs.replaceChildren(home, ...(group ? [sep(), group] : []), sep(), title);
  }
}

function setAppNavOpen(open) {
  document.body.classList.toggle("is-nav-open", open);
}

function initNavMenus() {
  document.querySelectorAll(".app-sidenav-item[data-view]").forEach(item => {
    item.addEventListener("click", () => {
      setAppNavOpen(false);
      if (item.dataset.subview) showMagentoSubview(item.dataset.subview);
      else switchAppView(item.dataset.view);
    });
  });
  // Narrow screens: the menu button slides it in; a click outside shuts it.
  document.getElementById("appNavToggle")?.addEventListener("click", () => setAppNavOpen(!document.body.classList.contains("is-nav-open")));
  document.getElementById("appSidebarBackdrop")?.addEventListener("click", () => setAppNavOpen(false));
  initNavCollapse();
}

// ── Collapsed menu: icons only; hover to see the whole menu ────────────────
//
// Collapsed, the menu is a strip of icons. Resting the pointer on it slides
// the full menu out over the page; picking a page (or moving away) slides it
// back. The page itself stays where it is.

const NAV_COLLAPSED_KEY = "navCollapsed";
const NAV_PEEK_DELAY_MS = 120; // passing over on the way somewhere doesn't open it

let navPeekTimer = 0;
let navPeekHeld = false; // just picked a page: stay shut while the pointer stays on it
let navPeekHeldItem = null; // the item picked — moving onto another opens it again

function isNavCollapsed() {
  return document.body.classList.contains("is-nav-collapsed")
    && window.matchMedia("(min-width: 901px)").matches;
}

function setNavPeek(open) {
  clearTimeout(navPeekTimer);
  document.body.classList.toggle("is-nav-peek", open && isNavCollapsed());
}

function setNavCollapsed(collapsed) {
  document.body.classList.toggle("is-nav-collapsed", collapsed);
  setNavPeek(false);
  const btn = document.getElementById("appSidebarCollapse");
  if (btn) {
    const label = collapsed ? "Keep the menu open" : "Collapse menu";
    btn.setAttribute("aria-label", label);
    btn.setAttribute("aria-expanded", String(!collapsed));
    btn.title = label;
  }
  try { localStorage.setItem(NAV_COLLAPSED_KEY, collapsed ? "1" : "0"); } catch { /* storage off */ }
  // Tables sized to the window refit to the wider page.
  window.dispatchEvent(new Event("resize"));
}

function initNavCollapse() {
  const sidebar = document.getElementById("appSidebar");
  let saved = false;
  try { saved = localStorage.getItem(NAV_COLLAPSED_KEY) === "1"; } catch { /* storage off */ }
  setNavCollapsed(saved);

  document.getElementById("appSidebarCollapse")?.addEventListener("click", () => setNavCollapsed(!document.body.classList.contains("is-nav-collapsed")));

  const peekSoon = () => {
    clearTimeout(navPeekTimer);
    navPeekTimer = setTimeout(() => setNavPeek(true), NAV_PEEK_DELAY_MS);
  };
  sidebar?.addEventListener("mouseenter", () => {
    if (!isNavCollapsed() || navPeekHeld) return;
    peekSoon();
  });
  // Shut after a pick: moving onto a different item opens it again.
  sidebar?.addEventListener("mouseover", e => {
    if (!navPeekHeld || !isNavCollapsed()) return;
    const item = e.target.closest(".app-sidenav-item");
    if (!item || item === navPeekHeldItem) return;
    navPeekHeld = false;
    navPeekHeldItem = null;
    peekSoon();
  });
  sidebar?.addEventListener("mouseleave", () => {
    navPeekHeld = false;
    navPeekHeldItem = null;
    setNavPeek(false);
  });
  // Tabbing into it opens it too; tabbing out shuts it.
  sidebar?.addEventListener("focusin", e => { if (e.target.matches(":focus-visible")) setNavPeek(true); });
  sidebar?.addEventListener("focusout", e => { if (!sidebar.contains(e.relatedTarget)) setNavPeek(false); });
  // A page picked: shut at once, and stay shut while the pointer is still on it.
  sidebar?.addEventListener("click", e => {
    const item = e.target.closest(".app-sidenav-item");
    if (!isNavCollapsed() || !item) return;
    navPeekHeld = true;
    navPeekHeldItem = item;
    setNavPeek(false);
    item.blur();
  });
}

// ── Header menu ──────────────────────────────────────────────────────────────

function closeHeaderMenu() {
  const dropdown = document.getElementById("headerMenuDropdown");
  const btn = document.getElementById("headerMenuBtn");
  if (dropdown) dropdown.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

/** The page the menu is for: a view, or Magento's "magento:products" and the like. */
function currentMenuPage() {
  const view = getCurrentAppView();
  return view === "magento" ? `magento:${mgSubview}` : view;
}

/**
 * Fit the menu to the page it's opened on. An item with data-pages shows only
 * on those pages; Sign Out is always there. The image folder's items also
 * depend on the folder's state.
 */
function syncHeaderMenu() {
  const page = currentMenuPage();
  const items = [...document.querySelectorAll("#headerMenuDropdown .header-menu-item[data-pages]")];
  items.forEach(item => {
    item.hidden = !item.dataset.pages.split(" ").includes(page);
  });

  // The image folder's one action depends on its state (js/style-images.js).
  const folder = document.getElementById("headerMenuStyleFolder");
  const unlink = document.getElementById("headerMenuStyleFolderUnlink");
  if (page === "styles" && folder && unlink) {
    const { label, canUnlink } = getStyleImageMenuState();
    folder.hidden = !label;
    if (label) folder.querySelector("span").textContent = label;
    unlink.hidden = !canUnlink;
  }
  // Same for the sample photo folder (js/sample-photos.js).
  const sampleFolder = document.getElementById("headerMenuSampleFolder");
  const sampleUnlink = document.getElementById("headerMenuSampleFolderUnlink");
  if (page === "styles" && sampleFolder && sampleUnlink) {
    const { label, canUnlink } = getSamplePhotoMenuState();
    sampleFolder.hidden = !label;
    if (label) sampleFolder.querySelector("span").textContent = label;
    sampleUnlink.hidden = !canUnlink;
  }
  // The account items (Google, Sign Out): a divider above them only when a page item sits above.
  document.getElementById("headerMenuGoogle")?.classList.toggle("header-menu-item-separator", items.some(item => !item.hidden));
}

function initHeaderMenu() {
  const btn = document.getElementById("headerMenuBtn");
  const dropdown = document.getElementById("headerMenuDropdown");
  if (!btn || !dropdown) return;

  btn.addEventListener("click", e => {
    e.stopPropagation();
    const open = dropdown.hidden;
    if (open) syncHeaderMenu();
    dropdown.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  });

  document.addEventListener("click", e => {
    if (dropdown.hidden) return;
    if (dropdown.contains(e.target) || btn.contains(e.target)) return;
    closeHeaderMenu();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeHeaderMenu();
  });

  document.getElementById("headerMenuExportCsv")?.addEventListener("click", () => {
    closeHeaderMenu();
    exportCurrentViewCsv(); // js/exports.js — follows the page you're on
  });

  document.getElementById("headerMenuSignOut")?.addEventListener("click", async () => {
    closeHeaderMenu();
    // The auth listener in main.js reloads the page once the sign-out
    // actually lands, so there's nothing else to unwind here.
    await signOut();
  });
}

// ── CSV export ───────────────────────────────────────────────────────────────

function csvCell(value) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * One row per task across the page's campaigns or trade shows — what it
 * belongs to, when it's due, and whether it's done. An item with no tasks
 * still gets a row, so nothing scheduled goes missing from the export.
 */
function exportScheduleCsv(type) {
  const items = getAllScheduleItems()
    .filter(item => item.type === type)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  if (!items.length) {
    showIndicator("Nothing to export", "error");
    return;
  }

  const header = ["Section", "Name", "Type", "Start", "End", "Task", "Due", "Done", "Notes"];
  const lines = [header.map(csvCell).join(",")];

  items.forEach(item => {
    const base = [
      item.type === ITEM_TYPE_CAMPAIGN ? "Campaign" : "Trade Show",
      item.title,
      item.type === ITEM_TYPE_CAMPAIGN ? getCampaignTypeLabel(item.record.type) : getTradeShowLabel(item.record.show),
      item.startDate,
      item.endDate,
    ];
    const tasks = item.tasks.length ? item.tasks : [null];
    tasks.forEach(task => {
      lines.push([
        ...base,
        task?.label ?? "",
        task?.dueDate ?? "",
        task ? (isTaskComplete(task.id) ? "Yes" : "No") : "",
        item.record.notes,
      ].map(csvCell).join(","));
    });
  });

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const noun = type === ITEM_TYPE_CAMPAIGN ? "campaigns" : "trade-shows";
  a.download = `mioumuse-${noun}-${todayYmd()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showIndicator(`Exported ${items.length} ${type === ITEM_TYPE_CAMPAIGN ? "campaigns" : "trade shows"}`, "success");
}

// ── Nav ──────────────────────────────────────────────────────────────────────

function initAppNav() {
  initNavMenus();
  document.getElementById("appBackBtn")?.addEventListener("click", appBack);

  document.getElementById("refreshBtn")?.addEventListener("click", async () => {
    setAppLoading(true, "Refreshing…");
    try {
      await loadAppData();
      // A view saved on another computer since this one loaded.
      await syncTableViewsFromAccount();
      syncMailchimp();
      // Re-render from the fresh data. A record in the pane that was deleted
      // elsewhere closes the pane.
      switchAppView(getCurrentAppView());
      refreshItemPane();
      refreshBannerViews();
      refreshPhotoshootViews();
      // Magento isn't part of the app's data; it's asked again only when showing.
      if (getCurrentAppView() === "magento") await reloadMagento();
      showIndicator("Refreshed", "success");
    } catch (err) {
      showIndicator(err.message || "Could not refresh.", "error");
    } finally {
      setAppLoading(false);
    }
  });
}
