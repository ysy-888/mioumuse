/**
 * Boot sequence.
 *
 * Everything below the auth gate assumes a signed-in session — Row Level
 * Security would just return empty tables without one, which would read as
 * "no trade shows yet" rather than the actual problem. So: check for a
 * session first, and only load data once there is one.
 */

async function loadAndShowApp() {
  setAppLoading(true, "Loading...");
  hideLoginScreen();
  const app = document.getElementById("appMain");
  if (app) app.hidden = false;

  try {
    // Not on the team: nothing would load, so say why rather than show an empty app.
    if (!(await getWorkspaceId())) {
      showIndicator("This account isn't on the team yet. Ask the owner to add you.", "error");
      return;
    }
    await loadAppData();
    startChat(); // js/chat.js — loads in the background, then stays live
    // Your saved column layouts, before anything is drawn with them.
    await syncTableViewsFromAccount();
    // Mailchimp catches up in the background; the app doesn't wait on it.
    syncMailchimp();
    startProductionSync(); // js/production-sync.js — the Google production sheet, when connected
    restoreStyleImageFolder();
    restoreSamplePhotoFolder(); // js/sample-photos.js
    refreshPoIhds(); // from now on, a new day re-works the IHDs from the PO ETAs
    switchAppView("home");
    mobileShoots.start();
  } catch (err) {
    showIndicator(err.message || "Failed to load data.", "error");
  } finally {
    setAppLoading(false);
  }
}

async function bootApp() {
  setAppLoading(true, "Loading...");
  document.title = APP_NAME;

  initAuthForm();
  initAppNav();
  initHeaderMenu();
  initNotifications();
  initChat();
  initActivity();
  initN41Orders();
  initHome();
  initSales();
  initRecordLists();
  // Before the forms: its Escape handler has to see an open form first.
  initItemPane();
  initCampaignForm();
  initTradeShowForm();
  initTradeShowImport();
  initBannersView();
  initBannerForm();
  initMailchimp();
  initGoogle();
  initMagento();
  initMgPhotos();
  initMgGroupOrder();
  initMgEvents();
  initColumnFilterPopover();
  initStylesView();
  initStyleImages();
  initSamplePhotos();
  initPhotoshoots();
  initComplete();
  initPhotoshootForm();
  initPurchaseOrders();
  initPoDetail();
  initEmailView();
  initProductionSync();
  initN41Import();
  initStylePane();
  initExports();
  initCopyMenu();
  initRowQuickSelect();
  initPaneDismiss();
  initShortcuts();
  initHeaderSearch();
  initCalendar();
  initHolidayForm();
  // After every table has wired its sorting: a menu on each header that sorts.
  initSortMenus();
  // Last: rearranges the headers every table above has set up.
  initTableViews();

  if (!isSupabaseConfigured()) {
    setAppLoading(false);
    showLoginScreen("Supabase isn't configured yet — set SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js, then reload.");
    return;
  }

  const initialSession = await getSession();
  if (initialSession) {
    await loadAndShowApp();
  } else {
    setAppLoading(false);
    showLoginScreen();
  }

  // supabase-js replays the current session once immediately on subscribe,
  // so the first callback here just echoes what getSession() already told
  // us above — `wasSignedIn` starts matching that same state and only a
  // real sign-in/sign-out transition after that should do anything.
  let wasSignedIn = Boolean(initialSession);
  supabaseClient?.auth.onAuthStateChange((_event, session) => {
    const isSignedIn = Boolean(session);
    if (isSignedIn === wasSignedIn) return;
    wasSignedIn = isSignedIn;
    // A full reload is the simplest way back to a known-clean state rather
    // than unwinding whatever view was open when the session changed.
    location.reload();
  });
}

bootApp();
