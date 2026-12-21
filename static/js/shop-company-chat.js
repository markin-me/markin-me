(function () {
  const mobileOpenBtn = document.getElementById("shopCompanyChatOpenBtn");
  const headerOpenBtn = document.getElementById("shopHeaderCompanyChatOpenBtn");
  const openBtn = mobileOpenBtn || headerOpenBtn;
  const unreadBadge = document.getElementById("shopCompanyChatUnreadBadge")
    || document.getElementById("shopHeaderCompanyChatUnreadBadge");
  const overlay = document.getElementById("shopCompanyChatOverlay");
  const modal = overlay ? overlay.querySelector(".shop-company-chat-modal") : null;
  const modalHeader = overlay ? overlay.querySelector(".shop-company-chat-modal__header") : null;
  const modalBody = overlay ? overlay.querySelector(".shop-company-chat-modal__body") : null;
  const modalTitle = document.getElementById("shopCompanyChatTitle");
  const closeBtn = document.getElementById("shopCompanyChatCloseBtn");
  const feed = document.getElementById("shopCompanyChatFeed");
  const thread = document.getElementById("shopCompanyChatThread");
  const footerIsland = document.getElementById("shopCompanyChatFooterIsland");
  const composer = document.getElementById("shopCompanyChatComposer");
  const sendBtn = composer ? composer.querySelector(".shop-company-chat-composer__btn--send") : null;
  const selectionToolbar = document.getElementById("shopCompanyChatSelectionToolbar");
  const selectionCloseBtn = document.getElementById("shopCompanyChatSelectionCloseBtn");
  const selectionCountEl = document.getElementById("shopCompanyChatSelectionCount");
  const selectionCopyBtn = document.getElementById("shopCompanyChatSelectionCopyBtn");
  const selectionDeleteBtn = document.getElementById("shopCompanyChatSelectionDeleteBtn");
  const attachBtn = document.getElementById("shopCompanyChatAttachBtn");
  const attachInput = document.getElementById("shopCompanyChatAttachmentInput");
  const attachPreviewOverlay = document.getElementById("shopCompanyChatAttachPreviewOverlay");
  const attachPreviewCloseBtn = document.getElementById("shopCompanyChatAttachPreviewCloseBtn");
  const attachPreviewTitle = document.getElementById("shopCompanyChatAttachPreviewTitle");
  const attachPreviewImage = document.getElementById("shopCompanyChatAttachPreviewImage");
  const attachPreviewThumbs = document.getElementById("shopCompanyChatAttachPreviewThumbs");
  const attachPreviewEmojiBtn = document.getElementById("shopCompanyChatAttachPreviewEmojiBtn");
  const attachPreviewCaption = document.getElementById("shopCompanyChatAttachPreviewCaption");
  const attachPreviewSendBtn = document.getElementById("shopCompanyChatAttachPreviewSendBtn");
  const imageViewerOverlay = document.getElementById("shopCompanyChatImageViewerOverlay");
  const imageViewerCloseBtn = document.getElementById("shopCompanyChatImageViewerCloseBtn");
  const imageViewerImage = document.getElementById("shopCompanyChatImageViewerImage");
  const imageViewerCard = imageViewerOverlay
    ? imageViewerOverlay.querySelector(".chat-image-viewer-card")
    : null;
  const input = document.getElementById("shopCompanyChatInput");
  const emojiBtn = document.getElementById("shopCompanyChatEmojiBtn");
  const emojiPopover = document.getElementById("shopCompanyChatEmojiPopover");
  const emojiPopoverHomeParent = emojiPopover ? emojiPopover.parentElement : null;
  const scrollDownBtn = document.getElementById("shopCompanyChatScrollDownBtn");
  const scrollDownBadge = document.getElementById("shopCompanyChatScrollDownBadge");
  let typingIndicator = document.getElementById("shopCompanyChatTypingIndicator");
  const reactionBar = document.getElementById("shopCompanyChatReactionBar");
  const messagesBackBtn = document.getElementById("shopCompanyChatBackBtn");
  const messagesHome = document.getElementById("shopCompanyMessagesHome");
  const importantMessagesOpenBtn = document.getElementById("shopImportantMessagesOpenBtn");
  const importantMessagesUnreadDot = document.getElementById("shopImportantMessagesUnreadDot");
  const supportChatOpenBtn = document.getElementById("shopSupportChatOpenBtn");
  const supportChatUnreadDot = document.getElementById("shopSupportChatUnreadDot");
  const importantMessagesView = document.getElementById("shopImportantMessagesView");
  const importantMessagesList = document.getElementById("shopImportantMessagesList");
  const importantMessageDetailsView = document.getElementById("shopImportantMessageDetailsView");
  const importantMessageDetails = document.getElementById("shopImportantMessageDetails");
  const companyChatUnavailable = document.getElementById("shopCompanyChatUnavailable");

  if (!openBtn || !overlay || !modal || !modalHeader || !modalBody || !modalTitle || !closeBtn) return;
  if (!feed || !thread || !composer || !selectionToolbar || !selectionCloseBtn || !selectionCountEl || !selectionCopyBtn || !selectionDeleteBtn || !attachBtn || !attachInput || !attachPreviewOverlay || !attachPreviewCloseBtn || !attachPreviewTitle || !attachPreviewImage || !attachPreviewThumbs || !attachPreviewEmojiBtn || !attachPreviewCaption || !attachPreviewSendBtn || !imageViewerOverlay || !imageViewerCloseBtn || !imageViewerImage || !imageViewerCard || !input || !emojiBtn || !emojiPopover || !scrollDownBtn || !reactionBar) return;
  if (!messagesBackBtn || !messagesHome || !importantMessagesOpenBtn || !importantMessagesUnreadDot || !supportChatOpenBtn || !supportChatUnreadDot || !importantMessagesView || !importantMessagesList || !importantMessageDetailsView || !importantMessageDetails || !companyChatUnavailable) return;

  function getChatOpenButtons() {
    return [mobileOpenBtn, headerOpenBtn].filter(function (btn, index, list) {
      return btn && list.indexOf(btn) === index;
    });
  }

  function getChatUnreadBadges() {
    return getChatOpenButtons().map(function (btn) {
      return btn.querySelector(".shop-company-chat-unread");
    }).filter(Boolean);
  }

  const initialModalTitleText = String(modalTitle.textContent || "").trim() || "\u0427\u0430\u0442";

  const EMOJI_ASSET_BASE_URL = "https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64";
  const EMOJI_DATASET_URL = "https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/emoji.json";
  const EMOJI_REMOTE_DATASET_ENABLED = false;
  const EMOJI_NATIVE_RENDER_ONLY = false;
  const EMOJI_ATLAS_CACHE_NAME = "markinme-emoji-atlas-v1";
  const EMOJI_REACTION_POOL_LIMIT = 64;
  const EMOJI_ATLAS_ENABLED = true;
  const EMOJI_ATLAS_URL = "/static/assets/emoji/apple-people-atlas.webp?v=1";
  const EMOJI_ATLAS_COLUMNS = 16;
  const EMOJI_RECENT_STORAGE_KEY = "shop-company-chat-recent-emojis:v1";
  const CHAT_ATTACHMENT_DRAFT_DB_NAME = "markin-me-chat-attachment-drafts";
  const CHAT_ATTACHMENT_DRAFT_DB_VERSION = 1;
  const CHAT_ATTACHMENT_DRAFT_STORE = "attachmentDrafts";
  const CHAT_COMPOSER_DRAFT_MAX_LENGTH = 8000;
  const CHAT_AUTO_LINK_PATTERN = /(?:https?:\/\/[^\s<]+|www\.[^\s<]+|(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+(?:xn--[a-z0-9-]{2,59}|[\p{L}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?)(?::\d{2,5})?(?:[/?#][^\s<]*)?|(?:\+?\d[\d\s().-]{8,}\d))/giu;
  const CHAT_BARE_DOMAIN_AUTO_LINK_PATTERN = /^(?=.{1,253}$)(?:(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?)\.)+(?:xn--[a-z0-9-]{2,59}|[\p{L}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?)(?::\d{2,5})?(?:[/?#][^\s<]*)?$/iu;
  const EMOJI_CATEGORY_META = [
    { key: "recent", label: "\u041d\u0435\u0434\u0430\u0432\u043d\u0438\u0435", iconClass: "far fa-clock" },
    { key: "people", label: "\u0421\u043c\u0430\u0439\u043b\u044b \u0438 \u043b\u044e\u0434\u0438", iconClass: "far fa-smile" },
    { key: "nature", label: "\u0416\u0438\u0432\u043e\u0442\u043d\u044b\u0435 \u0438 \u043f\u0440\u0438\u0440\u043e\u0434\u0430", iconClass: "fas fa-paw" },
    { key: "food", label: "\u0415\u0434\u0430 \u0438 \u043d\u0430\u043f\u0438\u0442\u043a\u0438", iconClass: "fas fa-apple-whole" },
    { key: "activity", label: "\u0410\u043a\u0442\u0438\u0432\u043d\u043e\u0441\u0442\u0438", iconClass: "far fa-futbol" },
    { key: "travel", label: "\u041f\u0443\u0442\u0435\u0448\u0435\u0441\u0442\u0432\u0438\u044f", iconClass: "fas fa-car-side" },
    { key: "objects", label: "\u041e\u0431\u044a\u0435\u043a\u0442\u044b", iconClass: "far fa-lightbulb" },
    { key: "symbols", label: "\u0421\u0438\u043c\u0432\u043e\u043b\u044b", iconClass: "fas fa-at" },
    { key: "flags", label: "\u0424\u043b\u0430\u0433\u0438", iconClass: "far fa-flag" },
  ];
  const EMOJI_FALLBACK_CATEGORIES = {
    people: [
      "\u{1F600}","\u{1F603}","\u{1F604}","\u{1F601}","\u{1F606}","\u{1F605}","\u{1F923}","\u{1F602}","\u{1F642}","\u{1F643}",
      "\u{1F609}","\u{1F60A}","\u{1F607}","\u{1F970}","\u{1F60D}","\u{1F618}","\u{1F617}","\u{1F61A}","\u{1F60B}","\u{1F61B}",
      "\u{1F61C}","\u{1F92A}","\u{1F928}","\u{1F9D0}","\u{1F913}","\u{1F60E}","\u{1F973}","\u{1F60F}","\u{1F612}","\u{1F61E}",
      "\u{1F614}","\u{1F61F}","\u{1F615}","\u{1F641}","\u{2639}\u{FE0F}","\u{1F623}","\u{1F616}","\u{1F62B}","\u{1F629}","\u{1F97A}",
      "\u{1F62D}","\u{1F624}","\u{1F620}","\u{1F621}","\u{1F92C}","\u{1F92F}","\u{1F633}","\u{1F975}","\u{1F976}","\u{1F631}",
      "\u{1F628}","\u{1F630}","\u{1F625}","\u{1F613}","\u{1F917}","\u{1F914}","\u{1FAE1}","\u{1F92D}","\u{1FAE2}","\u{1F92B}",
      "\u{1F925}","\u{1F636}","\u{1FAE0}","\u{1F610}","\u{1FAE4}","\u{1F611}","\u{1F62C}","\u{1F644}","\u{1F62E}\u{200D}\u{1F4A8}","\u{1F924}",
      "\u{1F62A}","\u{1F635}","\u{1F910}","\u{1F974}","\u{1F922}","\u{1F92E}","\u{1F927}","\u{1F637}","\u{1F912}","\u{1F915}",
      "\u{2764}\u{FE0F}","\u{1F494}","\u{1F4AF}","\u{1F44D}","\u{1F44E}","\u{1F44F}","\u{1F64C}","\u{1F64F}","\u{1F44B}","\u{1F91D}","\u{1F4AA}",
      "\u{1F622}","\u{1F525}","\u{1F62E}"
    ],
    nature: [],
    food: [],
    activity: [],
    travel: [],
    objects: [],
    symbols: [],
    flags: []
  };
  function normalizeEmojiAtlasKey(value) {
    return String(value || "")
      .trim()
      .normalize("NFC")
      .replace(/\uFE0F/g, "");
  }
  const QUICK_REACTIONS = [
    "\u{1F642}",
    "\u{1F622}",
    "\u{2764}\u{FE0F}",
    "\u{1F44D}",
    "\u{1F44E}",
    "\u{1F525}",
    "\u{1F621}",
  ];
  const EXTRA_REACTIONS = [
    "\u{1F97A}",
    "\u{1F615}",
    "\u{1F61E}",
    "\u{1F61F}",
    "\u{1F641}",
    "\u{1F62E}",
  ];
  const EMOJI_ATLAS_ROWS = Math.max(
    1,
    Math.ceil(((EMOJI_FALLBACK_CATEGORIES.people || []).length || 1) / EMOJI_ATLAS_COLUMNS)
  );
  const EMOJI_ATLAS_INDEX_BY_KEY = (function () {
    const map = Object.create(null);
    (EMOJI_FALLBACK_CATEGORIES.people || []).forEach(function (emoji, index) {
      const key = normalizeEmojiAtlasKey(emoji);
      if (!key) return;
      if (map[key] === undefined) map[key] = index;
    });
    return map;
  })();
  const CHAT_TEMP_API_BASE = "/api/chat-temp";
  const IMPORTANT_MESSAGES_API_BASE = "/api/public/important-messages";
  const CHAT_THREAD_WAIT_TIMEOUT_MS = 20000;
  const CHAT_THREAD_WAIT_RETRY_MS = 1200;
  const CHAT_THREAD_SSE_PULL_DEBOUNCE_MS = 100;
  const CHAT_UNREAD_WAIT_TIMEOUT_MS = 25000;
  const CHAT_UNREAD_WAIT_RETRY_MS = 1400;
  const CHAT_THREAD_EAGER_IMAGE_COUNT = 4;
  const CHAT_THREAD_PAGE_SIZE = 60;
  const CHAT_THREAD_PAGE_MAX_SIZE = 200;
  const CHAT_DROP_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|heic|heif)$/i;
  const CHAT_AUTOSCROLL_MS = 170;
  const CHAT_EMOJI_SHEET_SETTLE_MS = 280;
  const CHAT_ATTACHMENT_BOTTOM_PIN_MS = 900;
  const CHAT_SCROLL_DOWN_SHOW_DISTANCE_PX = 6;
  const IOS_CHAT_KEYBOARD_SYNC_BURST_DELAYS_MS = [16, 48, 96, 160, 240, 320];
  const IOS_CHAT_KEYBOARD_SCROLL_REPAIR_DELAYS_MS = [16, 64, 140, 240];
  const IOS_CHAT_KEYBOARD_MOTION_SYNC_BURST_MS = 320;
  const IOS_CHAT_KEYBOARD_FOCUSED_LIFT_SYNC_MS = 420;
  const CHAT_FEED_EDGE_SPRING_TOUCH_LOCK_PX = 4;
  const CHAT_FEED_EDGE_SPRING_TOUCH_HOLD_DEADBAND_PX = 1.5;
  const CHAT_FEED_EDGE_SPRING_EDGE_EPSILON_PX = 1;
  const CHAT_FEED_EDGE_SPRING_MOBILE_MAX_SHIFT_PX = 112;
  const CHAT_FEED_EDGE_SPRING_DISTANCE_GAIN = 1.36;
  const CHAT_FEED_EDGE_SPRING_RELEASE_STIFFNESS = 170;
  const CHAT_FEED_EDGE_SPRING_RELEASE_DAMPING = 26;
  const CHAT_FEED_EDGE_SPRING_ENABLED = false;
  const CHAT_REACTION_PENDING_TTL_MS = 10000;
  const CHAT_TYPING_HEARTBEAT_MS = 500;
  const CHAT_TYPING_IDLE_STOP_MS = 2800;
  const CHAT_TYPING_BLUR_STOP_MS = 180;
  const CHAT_TYPING_EXPIRE_GRACE_MS = 3600;
  const CHAT_ASSISTANT_QUICK_REPLY_DELAY_MIN_MS = 1600;
  const CHAT_ASSISTANT_QUICK_REPLY_DELAY_MAX_MS = 2400;
  const CHAT_MESSAGE_ALERT_COOLDOWN_MS = 900;
  const CHAT_PUSH_SYNC_DEBOUNCE_MS = 180;
  const CHAT_LOCAL_OUTGOING_VISUAL_STABLE_MS = 12000;
  const CHAT_PUSH_MESSAGE_FOCUS_RETRY_MS = 140;
  const CHAT_PUSH_MESSAGE_FOCUS_MAX_RETRIES = 24;
  const CHAT_PUSH_MESSAGE_FOCUS_MAX_HISTORY_PAGES = 6;
  const MAX_IMAGE_DATA_URL_LENGTH = 50 * 1024 * 1024;
  const IMAGE_OPTIMIZE_SKIP_BELOW_BYTES = 700 * 1024;
  const IMAGE_OPTIMIZE_TARGET_BYTES = 900 * 1024;
  const IMAGE_OPTIMIZE_MAX_SIDE_PX = 1600;
  const IMAGE_OPTIMIZE_MIN_SIDE_PX = 900;
  const IMAGE_OPTIMIZE_INITIAL_QUALITY = 0.86;
  const IMAGE_OPTIMIZE_MIN_QUALITY = 0.58;
  const IMAGE_OPTIMIZE_SCALE_STEP = 0.84;
  const isAdminClientChatMode = !!(document.body && document.body.classList.contains("page-clients"));
  const CHAT_SSE_ENABLED = !isAdminClientChatMode || typeof window.EventSource === "function";
  function getChatActor() {
    if (isAdminClientChatMode) return "out";
    return "in";
  }
  const CHAT_REACTION_ACTOR = getChatActor();
  function getAdminChatModalTitle() {
    const profile = chatClientProfile && typeof chatClientProfile === "object" ? chatClientProfile : null;
    const name = String(profile && profile.name || "").trim();
    const phone = String(profile && profile.phone || "").trim();
    if (name) return name;
    if (phone) return phone;
    return initialModalTitleText;
  }
  function syncModalTitleWithActiveProfile() {
    if (!modalTitle || chatOrderDetailsActive || (!isAdminClientChatMode && messageCenterScreen !== "support")) return;
    if (!isAdminClientChatMode) {
      modalTitle.textContent = initialModalTitleText;
      return;
    }
    modalTitle.textContent = getAdminChatModalTitle();
  }
  function getDirectionForRole(role) {
    const actor = getChatActor();
    if (role === "user") return actor === "out" ? "out" : "in";
    return actor === "out" ? "in" : "out";
  }
  const CHAT_TYPING_PHRASES = [
    "\u043f\u0435\u0447\u0430\u0442\u0430\u0435\u0442",
    "\u043d\u0430\u0431\u0438\u0440\u0430\u0435\u0442 \u043e\u0442\u0432\u0435\u0442",
    "\u043a\u043b\u0430\u0446\u0430\u0435\u0442 \u043f\u043e \u043a\u043b\u0430\u0432\u0438\u0448\u0430\u043c",
    "\u0441\u0442\u0443\u0447\u0438\u0442 \u043f\u043e \u043a\u043b\u0430\u0432\u0438\u0430\u0442\u0443\u0440\u0435",
    "\u0441\u0442\u0440\u043e\u0447\u0438\u0442 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435",
    "\u0441\u043e\u0431\u0438\u0440\u0430\u0435\u0442 \u043c\u044b\u0441\u043b\u0438 \u0432 \u0442\u0435\u043a\u0441\u0442",
    "\u0444\u043e\u0440\u043c\u0443\u043b\u0438\u0440\u0443\u0435\u0442 \u043e\u0442\u0432\u0435\u0442",
    "\u043d\u0430\u0431\u0438\u0432\u0430\u0435\u0442 \u0442\u0435\u043a\u0441\u0442",
    "\u0434\u043e\u043b\u0431\u0438\u0442 \u043f\u043e \u043a\u043b\u0430\u0432\u0438\u0448\u0430\u043c",
    "\u043f\u043e\u0434\u0431\u0438\u0440\u0430\u0435\u0442 \u0441\u043b\u043e\u0432\u0430",
    "\u043a\u043e\u043b\u0434\u0443\u0435\u0442 \u043d\u0430\u0434 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435\u043c",
    "\u043d\u0430\u0436\u0438\u043c\u0430\u0435\u0442 \u043a\u043b\u0430\u0432\u0438\u0448\u0438",
  ];

  let emojiAssetsState = EMOJI_NATIVE_RENDER_ONLY ? "fallback" : "unknown";
  let emojiAtlasPreloadStarted = false;
  let emojiAtlasRuntimeUrl = "";
  let emojiCategories = {};
  let emojiRecentList = [];
  let emojiActiveCategory = "people";
  let emojiDatasetPromise = null;
  let emojiPopoverMode = "composer";
  let emojiPopoverReactionMessageId = "";
  let suppressComposerSubmitUntil = 0;

  const CHAT_QUICK_ORDER_ID = "order";
  const CHAT_QUICK_ORDER_QUESTION = "\u0413\u0434\u0435 \u043c\u043e\u0439 \u0437\u0430\u043a\u0430\u0437?";
  const DEFAULT_CHAT_QUICK_QUESTION_ITEMS = [
    {
      id: CHAT_QUICK_ORDER_ID,
      type: "order",
      question: CHAT_QUICK_ORDER_QUESTION,
      answer: "",
      enabled: true,
    },
    {
      id: "quality",
      type: "custom",
      question: "\u0412\u043e\u043f\u0440\u043e\u0441 \u043f\u043e \u043a\u0430\u0447\u0435\u0441\u0442\u0432\u0443 \u0442\u043e\u0432\u0430\u0440\u0430",
      answer:
        "\u041e\u0447\u0435\u043d\u044c \u0436\u0430\u043b\u044c, \u0447\u0442\u043e \u0442\u0430\u043a \u043f\u043e\u043b\u0443\u0447\u0438\u043b\u043e\u0441\u044c. " +
        "\u041d\u0430\u043f\u0438\u0448\u0438\u0442\u0435, \u043f\u043e\u0436\u0430\u043b\u0443\u0439\u0441\u0442\u0430, " +
        "\u043a\u0430\u043a\u043e\u0439 \u0442\u043e\u0432\u0430\u0440 \u0438 \u0447\u0442\u043e \u0438\u043c\u0435\u043d\u043d\u043e \u043d\u0435 \u0442\u0430\u043a.",
      enabled: true,
    },
    {
      id: "completeness",
      type: "custom",
      question: "\u0412\u043e\u043f\u0440\u043e\u0441 \u043f\u043e \u043a\u043e\u043c\u043f\u043b\u0435\u043a\u0442\u0430\u0446\u0438\u0438 \u0437\u0430\u043a\u0430\u0437\u0430",
      answer:
        "\u041f\u043e\u043d\u044f\u043b. \u041f\u043e\u0434\u0441\u043a\u0430\u0436\u0438\u0442\u0435, " +
        "\u0447\u0435\u0433\u043e \u043d\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u0438\u043b\u0438 \u0447\u0442\u043e \u0431\u044b\u043b\u043e \u043b\u0438\u0448\u043d\u0438\u043c.",
      enabled: true,
    },
    {
      id: "other",
      type: "custom",
      question: "\u0414\u0440\u0443\u0433\u043e\u0439 \u0432\u043e\u043f\u0440\u043e\u0441",
      answer:
        "\u042f \u043d\u0430 \u0441\u0432\u044f\u0437\u0438. \u041e\u043f\u0438\u0448\u0438\u0442\u0435 \u0432\u0430\u0448 \u0432\u043e\u043f\u0440\u043e\u0441 \u043f\u043e\u0434\u0440\u043e\u0431\u043d\u0435\u0435.",
      enabled: true,
    },
  ];
  const DEFAULT_CHAT_QUICK_QUESTIONS = DEFAULT_CHAT_QUICK_QUESTION_ITEMS
    .filter(function (item) { return item && item.enabled !== false; })
    .map(function (item) { return String(item.question || ""); });
  const CHAT_QUICK_QUESTIONS_MAX = 6;
  const CHAT_SETTINGS_API_URL = "/api/public/tenant/chat-settings";
  const CHAT_AUTO_OPEN_QUERY_PARAM = "open_chat";
  const CHAT_AUTO_OPEN_SOURCE_PARAM = "chat_source";
  const CHAT_AUTO_OPEN_CLIENT_ID_PARAM = "chat_client_id";
  const CHAT_AUTO_OPEN_MESSAGE_ID_PARAM = "chat_message_id";
  const IMPORTANT_MESSAGES_AUTO_OPEN_QUERY_PARAM = "open_important_messages";
  const IMPORTANT_MESSAGES_AUTO_OPEN_FALLBACK_PARAM = "open_promo_messages";
  const IMPORTANT_MESSAGES_AUTO_OPEN_ID_PARAM = "important_message_id";
  const IMPORTANT_MESSAGES_AUTO_OPEN_STORE_ID_PARAM = "important_store_id";
  const IMPORTANT_MESSAGES_AUTO_OPEN_PRODUCT_ID_PARAM = "important_product_id";
  const CHAT_MESSAGE_JUMP_BOTTOM_GAP_PX = 14;
  const CHAT_ASSISTANT_GENDER_MALE = "m";
  const CHAT_ASSISTANT_GENDER_FEMALE = "f";
  const DEFAULT_CHAT_ASSISTANT_GENDER = CHAT_ASSISTANT_GENDER_MALE;
  const HOT_QUESTION_ORDER_KEY = "\u0433\u0434\u0435 \u043c\u043e\u0439 \u0437\u0430\u043a\u0430\u0437";
  const HOT_QUESTION_ORDER_KEY_ALT = "\u0433\u0434\u0435 \u0437\u0430\u043a\u0430\u0437";
  const HOT_QUESTION_GUEST_PHONE_REPLY =
    "\u041d\u0435 \u043c\u043e\u0433\u0443 \u043d\u0430\u0439\u0442\u0438 \u0432\u0430\u0441 \u0432 \u0431\u0430\u0437\u0435. " +
    "\u041f\u043e\u0436\u0430\u043b\u0443\u0439\u0441\u0442\u0430, \u043d\u0430\u043f\u0438\u0448\u0438\u0442\u0435 \u0432\u0430\u0448 \u043d\u043e\u043c\u0435\u0440 \u0442\u0435\u043b\u0435\u0444\u043e\u043d\u0430.";
  const HOT_QUESTION_NO_ACTIVE_ORDERS_REPLY =
    "\u041f\u0440\u043e\u0432\u0435\u0440\u0438\u043b: \u0441\u0435\u0439\u0447\u0430\u0441 \u0443 \u0432\u0430\u0441 \u043d\u0435\u0442 " +
    "\u0434\u0435\u0439\u0441\u0442\u0432\u0443\u044e\u0449\u0438\u0445 \u0437\u0430\u043a\u0430\u0437\u043e\u0432.";
  const HOT_QUESTION_NO_ACTIVE_ORDERS_REPLY_FEMALE =
    "\u041f\u0440\u043e\u0432\u0435\u0440\u0438\u043b\u0430: \u0441\u0435\u0439\u0447\u0430\u0441 \u0443 \u0432\u0430\u0441 \u043d\u0435\u0442 " +
    "\u0434\u0435\u0439\u0441\u0442\u0432\u0443\u044e\u0449\u0438\u0445 \u0437\u0430\u043a\u0430\u0437\u043e\u0432.";
  const HOT_QUESTION_ORDER_STATUS_UNKNOWN = "\u0421\u0442\u0430\u0442\u0443\u0441 \u0443\u0442\u043e\u0447\u043d\u044f\u0435\u0442\u0441\u044f";
  const HOT_QUESTION_ORDER_LIST_PREFIX = "\u041d\u0430\u0448\u0435\u043b \u0432\u0430\u0448\u0438 \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u044e\u0449\u0438\u0435 \u0437\u0430\u043a\u0430\u0437\u044b.";
  const HOT_QUESTION_ORDER_LIST_PREFIX_FEMALE = "\u041d\u0430\u0448\u043b\u0430 \u0432\u0430\u0448\u0438 \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u044e\u0449\u0438\u0435 \u0437\u0430\u043a\u0430\u0437\u044b.";
  const ASSISTANT_MESSAGE_ID_PREFIX = "assistant-auto-";
  const HOT_QUESTION_PHONE_PATTERN = /(?:\+?\d[\d\s\-()]{8,}\d)/g;
  const HOT_QUESTION_ORDER_CARD_MESSAGE_RE = /^assistant-auto-(?:where-order|phone-order)-o([0-9_]+)-/;
  const HOT_QUESTION_ORDER_CARD_PHOTOS_MAX = 4;
  const CHAT_ORDER_DETAILS_TITLE = "\u0414\u0435\u0442\u0430\u043b\u0438 \u0437\u0430\u043a\u0430\u0437\u0430";
  const CHAT_ORDER_LOADING_TEXT = "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430\u2026";
  const CHAT_ORDER_LOAD_ERROR_TEXT = "\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044c \u0434\u0435\u0442\u0430\u043b\u0438 \u0437\u0430\u043a\u0430\u0437\u0430.";

  const DEFAULT_CHAT_ASSISTANT_NAME = "\u041d\u044f\u043c-\u041d\u044f\u043c";
  const DEFAULT_CHAT_WELCOME_MESSAGE =
    "\u041f\u0440\u0438\u0432\u0435\u0442! \u042f \u0432\u0438\u0440\u0442\u0443\u0430\u043b\u044c\u043d\u044b\u0439 \u043f\u043e\u043c\u043e\u0449\u043d\u0438\u043a \u041d\u044f\u043c-\u041d\u044f\u043c!\n" +
    "\u0415\u0441\u043b\u0438 \u0432\u0430\u0448 \u0432\u043e\u043f\u0440\u043e\u0441 \u043f\u043e \u0437\u0430\u043a\u0430\u0437\u0443, \u0442\u043e \u0441\u0435\u0433\u043e\u0434\u043d\u044f " +
    "\u0441\u0442\u0430\u043b\u043a\u0438\u0432\u0430\u0435\u043c\u0441\u044f \u0441\u043e \u0441\u043b\u043e\u0436\u043d\u043e\u0441\u0442\u044f\u043c\u0438 \u0438\u0437-\u0437\u0430 " +
    "\u043f\u043e\u0433\u043e\u0434\u043d\u044b\u0445 \u0443\u0441\u043b\u043e\u0432\u0438\u0439: \u043c\u043e\u0436\u0435\u043c \u0432\u0435\u0437\u0442\u0438 \u043f\u043e\u043a\u0443\u043f\u043a\u0443 " +
    "\u0447\u0443\u0442\u044c \u0434\u043e\u043b\u044c\u0448\u0435.";
  const DEFAULT_CHAT_WELCOME_MESSAGE_FEMALE =
    "\u041f\u0440\u0438\u0432\u0435\u0442! \u042f \u0432\u0438\u0440\u0442\u0443\u0430\u043b\u044c\u043d\u0430\u044f \u043f\u043e\u043c\u043e\u0449\u043d\u0438\u0446\u0430 \u041d\u044f\u043c-\u041d\u044f\u043c!\n" +
    "\u0415\u0441\u043b\u0438 \u0432\u0430\u0448 \u0432\u043e\u043f\u0440\u043e\u0441 \u043f\u043e \u0437\u0430\u043a\u0430\u0437\u0443, \u0442\u043e \u0441\u0435\u0433\u043e\u0434\u043d\u044f " +
    "\u0441\u0442\u0430\u043b\u043a\u0438\u0432\u0430\u0435\u043c\u0441\u044f \u0441\u043e \u0441\u043b\u043e\u0436\u043d\u043e\u0441\u0442\u044f\u043c\u0438 \u0438\u0437-\u0437\u0430 " +
    "\u043f\u043e\u0433\u043e\u0434\u043d\u044b\u0445 \u0443\u0441\u043b\u043e\u0432\u0438\u0439: \u043c\u043e\u0436\u0435\u043c \u0432\u0435\u0437\u0442\u0438 \u043f\u043e\u043a\u0443\u043f\u043a\u0443 " +
    "\u0447\u0443\u0442\u044c \u0434\u043e\u043b\u044c\u0448\u0435.";
  const DEFAULT_CHAT_OPTIONS_TEXT =
    "\u0427\u0442\u043e\u0431\u044b \u044f \u0441\u043c\u043e\u0433 \u0432\u0430\u043c \u043f\u043e\u043c\u043e\u0447\u044c, \u0432\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u043a\u0430\u0442\u0435\u0433\u043e\u0440\u0438\u044e \u043d\u0438\u0436\u0435:";
  const chatRuntimeSettings = {
    assistantName: DEFAULT_CHAT_ASSISTANT_NAME,
    assistantGender: DEFAULT_CHAT_ASSISTANT_GENDER,
    welcomeMessage: DEFAULT_CHAT_WELCOME_MESSAGE,
    welcomeEnabled: true,
    optionsText: DEFAULT_CHAT_OPTIONS_TEXT,
    quickQuestions: DEFAULT_CHAT_QUICK_QUESTIONS.slice(),
    quickQuestionsConfig: DEFAULT_CHAT_QUICK_QUESTION_ITEMS.map(function (item) {
      return {
        id: String(item.id || ""),
        type: item.id === CHAT_QUICK_ORDER_ID ? "order" : "custom",
        question: String(item.question || ""),
        answer: String(item.answer || ""),
        enabled: item.enabled !== false,
      };
    }),
    quickQuestionsEnabled: true,
    operatorName: "",
    importantMessagesEnabled: true,
    isEnabled: !openBtn.classList.contains("hidden"),
  };
  const hotQuestionAliases = {
    order: new Set([HOT_QUESTION_ORDER_KEY, HOT_QUESTION_ORDER_KEY_ALT]),
  };

  const baseEntries = [];

  const INITIAL_BATCH = 3;
  const OLDER_BATCH = 4;

  let initialized = false;
  let isLoadingOlder = false;
  let visibleStart = baseEntries.length;
  let liveEntries = [];
  let messageSeq = 0;
  let sharedThreadUpdatedAt = "";
  let chatWidgetDisableLock = false;
  let sharedThreadWaitLoopStarted = false;
  let sharedThreadWaitLoopToken = 0;
  let sharedThreadWaitAbortController = null;
  let sharedThreadEventSource = null;
  let sharedThreadSsePullTimer = 0;
  let sharedThreadSsePullInFlight = false;
  let sharedThreadSsePullPending = false;
  let sharedMutationQueue = Promise.resolve();
  let sharedMutationPendingCount = 0;
  let sharedThreadMutationVersion = 0;
  let chatBodyScrollLockState = null;
  let chatBodyScrollLockY = 0;
  let feedScrollRaf = 0;
  let emojiSheetSettleRaf = 0;
  let emojiSheetSettleTimer = 0;
  let scrollDownComposerOffsetRaf = 0;
  let closeFeedPersistRaf = 0;
  let closeFeedPersistTimerFast = 0;
  let closeFeedPersistTimerSlow = 0;
  let closeFeedPersistToken = 0;
  let mobileKeyboardInsetSyncRaf = 0;
  let mobileKeyboardViewportSyncBound = false;
  let mobileKeyboardViewportBaseBottom = 0;
  let mobileKeyboardLastViewportBottom = 0;
  let mobileKeyboardViewportMotionRaf = 0;
  let mobileKeyboardViewportMotionUntil = 0;
  let mobileKeyboardViewportMotionLastBottom = 0;
  let mobileKeyboardViewportVisualShift = 0;
  let mobilePageScrollRepairRaf = 0;
  let mobilePageScrollRepairUntil = 0;
  let feedEdgeSpringShift = 0;
  let feedEdgeSpringVelocity = 0;
  let feedEdgeSpringRaf = 0;
  let feedEdgeSpringPinRaf = 0;
  let feedEdgeSpringTouchState = null;
  let mobileKeyboardTrackedFeedBottomDistance = null;
  let mobileKeyboardFocusSessionActive = false;
  let sharedPullInFlight = false;
  let sharedHistoryHasMore = false;
  let sharedHistoryNextBeforeId = null;
  let sharedHistoryLoading = false;
  let reactionMessageId = "";
  const reactionRenderSignatures = new Map();
  const pendingReactionPopKeys = new Set();
  const pendingReactionOverrides = new Map();
  let contextMenuMessageId = "";
  let contextMenuEl = null;
  let contextMenuEditBtn = null;
  let contextMenuDeleteBtn = null;
  let contextMenuAnchorPoint = null;
  let mobileContextSceneUi = null;
  let mobileContextSceneState = null;
  let editingMessageId = "";
  let deleteConfirmUi = null;
  let pendingDeleteConfirm = null;
  let deleteConfirmCloseTimer = 0;
  let suppressTapUntil = 0;
  let lastMessageHeartTap = null;
  const CHAT_TOUCH_MENU_INTERACTION_GUARD_MS = 380;
  let hardContextMenuBlockBound = false;
  let touchGesture = null;
  let orderCardMouseDrag = null;
  let orderCardTouchPan = null;
  let replyDraft = null;
  const orderQuestionText = "У меня вопрос по заказу";
  let replyUi = null;
  let attachPreviewItems = [];
  let attachPreviewActiveIndex = 0;
  let attachPreviewSourceFiles = [];
  let attachPreviewObjectUrls = [];
  let attachPreviewSending = false;
  let attachmentDraftDbPromise = null;
  let attachPreviewDraftPersistTimer = 0;
  let attachPreviewDraftRestoreToken = 0;
  let feedDropDragDepth = 0;
  let pendingFeedNewCount = 0;
  let pendingFeedMessageIds = new Set();
  let visibleReadSyncRaf = 0;
  let visibleReadSyncForce = false;
  let visibleReadSyncFlushRemote = false;
  let hasLoadedSharedThreadOnce = false;
  let lastFeedScrollTop = null;
  let lastFeedViewportState = null;
  let pendingFeedRestoreState = null;
  let pendingFeedRestoreMutationVersion = 0;
  let unreadServerTotal = 0;
  let unreadServerRevision = 0;
  let unreadServerUpdatedAt = "";
  let unreadStatePrimed = false;
  let unreadWaitLoopStarted = false;
  let unreadWaitLoopToken = 0;
  let unreadWaitAbortController = null;
  let unreadEventSource = null;
  let unreadSnapshotRefreshPromise = null;
  let peerTypingState = { active: false, text: "", updatedAt: "", expiresAt: "" };
  let peerTypingUpdatedAt = "";
  let peerTypingHideTimer = 0;
  let localTypingHeartbeatTimer = 0;
  let localTypingStopTimer = 0;
  let localTypingWatchTimer = 0;
  let localTypingActive = false;
  let localTypingPhrase = "";
  let localTypingLastActivityAt = 0;
  let localTypingLastText = "";
  let localTypingPushChain = Promise.resolve();
  let assistantHotReplyTimer = 0;
  let assistantHotReplyToken = 0;
  let assistantTypingEmulationUntilMs = 0;
  let pendingOrderPhoneLookupClientId = "";
  let messageAlertAudioCtx = null;
  let messageAlertAudioUnlocked = false;
  let messageAlertUnlockAttempted = false;
  let messageAlertLastAt = 0;
  let suppressIncomingAlertsUntil = 0;
  let webPushPublicKeyCache = "";
  let webPushPublicKeyFetched = false;
  let webPushSyncTimer = 0;
  let webPushSyncInFlight = false;
  let webPushSyncedFingerprint = "";
  let webPushSubscriptionVapidKey = "";
  let webPushSyncRequestedWithPermission = false;
  let webPushSyncForceRequested = false;
  let webPushSyncQueuedClientId = "";
  let notificationPermissionPromptOpen = false;
  let notificationPromptLeaving = false;
  let notificationPromptTimer = 0;
  let notificationChatWait = null;
  let notificationChatTimer = 0;
  let notificationRealTypingUntil = 0;
  let notificationCreatedOrderId = 0;
  let notificationOrderWait = null;
  let notificationOrderTimer = 0;
  let webPushPreferencesCache = null;
  const selectedMessageIds = new Set();
  const hotQuestionOrderCardsCache = new Map();
  const hotQuestionOrderCardsFetchInFlight = new Map();
  let chatOrderDetailsView = null;
  let chatOrderBackBtn = null;
  let chatOrderDetailsActive = false;
  let chatOrderDetailsOpening = false;
  let chatOrderDetailsId = 0;
  let chatOrderDetailsPrevTitle = "";
  let chatBootstrapLoaderEl = null;
  let chatOrderUiSnapshot = null;
  let chatOrderFooterOutsideHandler = null;
  let messageCenterScreen = "closed";
  let importantMessagesItems = [];
  let importantMessagesRevision = "";
  let importantMessagesCount = 0;
  let importantMessagesCacheChecked = false;
  let importantMessagesLoading = false;
  let importantMessagesError = "";
  let importantMessagesLoadPromise = null;
  let importantMessagesEventSource = null;
  let importantMessagesRequestSeq = 0;
  let importantMessagesCacheScopeKey = "";
  let importantMessagesListRenderKey = null;
  let importantMessagesUnreadIds = new Set();
  let importantMessagesUnreadCount = 0;
  let activeImportantMessageId = 0;
  let detachImportantMessageScroll=null;
  let detachPromoScratch=null;
  let importantMessageProducts = new Map();
  let verifiedPromoScope = '';
  let promoLoginPending = false;
  const promoErrors = new Map();
  let importantMessagesStoreId = getActiveStoreId();
  let importantMessagesClaimingIds = new Set();
  let suspendedMessageCenterScreen = "";
  let suspendedImportantMessageId = 0;
  let previousMobileNavButton = null;
  let messageCenterChatPreloadTimer = 0;
  let importantMessageParallaxLayoutFrame = 0;
  let importantMessageParallaxPaintFrame = 0;
  let importantMessageParallaxInertiaFrame = 0;
  let importantMessageParallaxTouch = null;
  let importantMessageParallaxScrollOffset = 0;
  let importantMessageParallaxMaxScroll = 0;
  let importantMessageHeroImage = null;
  let supportChatOpenGeneration = 0;
  const supportsNativeImportantMessageParallax = Boolean(
    window.CSS
    && typeof window.CSS.supports === "function"
    && window.CSS.supports("scroll-timeline: --shop-important-message-details-scroll block")
    && window.CSS.supports("animation-timeline: --shop-important-message-details-scroll")
  );

  const LONG_PRESS_MS = 430;
  const LONG_PRESS_MOVE_CANCEL_PX = 14;
  const MOBILE_CONTEXT_MENU_APPEAR_DELAY_MS = 90;
  const MOBILE_CONTEXT_MENU_OPEN_DELAY_MS = 670;
  const MOBILE_CONTEXT_RELAYOUT_LOCK_MS = 260;
  const MOBILE_CONTEXT_CLONE_OPEN_TRANSITION = "transform .6s cubic-bezier(.22,1,.36,1)";
  const MOBILE_CONTEXT_CLONE_RELAYOUT_TRANSITION = "transform .26s cubic-bezier(.22,.61,.36,1)";
  const SWIPE_REPLY_TRIGGER = 56;
  const HEART_DOUBLE_TAP_MS = 280;
  const HEART_DOUBLE_TAP_MOVE_PX = 24;
  const ORDER_CARD_MOUSE_DRAG_START_PX = 5;
  const ORDER_CARD_TOUCH_PAN_START_PX = 6;
  const ORDER_CARD_MOUSE_DRAG_SUPPRESS_CLICK_MS = 240;
  const ORDER_CARD_MOUSE_DRAG_FACTOR = 1;
  const ORDER_CARD_TOUCH_PAN_FACTOR = 1;
  const ORDER_CARD_WHEEL_FACTOR = 1;

  function ensureUnreadBadge() {
    const existingBadges = getChatUnreadBadges();
    if (existingBadges.length) return existingBadges[0];
    if (unreadBadge && unreadBadge.isConnected) return unreadBadge;

    let firstNode = null;
    getChatOpenButtons().forEach(function (button, index) {
      const node = document.createElement("span");
      node.id = index === 0 ? "shopCompanyChatUnreadBadge" : "shopHeaderCompanyChatUnreadBadge";
      node.className = "shop-company-chat-unread hidden";
      node.setAttribute("aria-live", "polite");
      node.setAttribute("aria-atomic", "true");
      button.appendChild(node);
      if (!firstNode) firstNode = node;
    });
    return firstNode;
  }

  function ensureScrollDownBadge() {
    if (scrollDownBadge && scrollDownBadge.isConnected) return scrollDownBadge;
    const existing = scrollDownBtn.querySelector("#shopCompanyChatScrollDownBadge");
    if (existing) return existing;

    const node = document.createElement("span");
    node.id = "shopCompanyChatScrollDownBadge";
    node.className = "shop-company-chat-scroll-down-badge hidden";
    node.setAttribute("aria-live", "polite");
    node.setAttribute("aria-atomic", "true");
    scrollDownBtn.appendChild(node);
    return node;
  }

  function isFeedPinnedToBottom() {
    return (feed.scrollHeight - feed.clientHeight - feed.scrollTop) <= 28;
  }

  function getFeedMaxScrollTop() {
    if (!feed) return 0;
    return Math.max(0, Number(feed.scrollHeight || 0) - Number(feed.clientHeight || 0));
  }

  function isFeedVerticallyScrollable() {
    return getFeedMaxScrollTop() > 1;
  }

  function hasFeedMessagesForEdgeSpring() {
    return !!(
      thread
      && thread.querySelector
      && thread.querySelector(".shop-company-chat-row[data-message-id]")
    );
  }

  function shouldUseFeedEdgeSpring() {
    if (CHAT_FEED_EDGE_SPRING_ENABLED !== true) return false;
    return !!(
      feed
      && thread
      && overlay
      && isSupportChatOpen()
      && isMobileChatViewport()
      && hasFeedMessagesForEdgeSpring()
    );
  }

  function setFeedEdgeSpringTouchState(active, edge) {
    const nextActive = active === true;
    const nextEdge = nextActive ? String(edge || "") : "";
    if (!feedEdgeSpringTouchState) {
      if (!nextActive) return;
      feedEdgeSpringTouchState = {
        id: null,
        startX: 0,
        startY: 0,
      startedAtTop: false,
      startedAtBottom: false,
      lastAppliedX: 0,
      lastAppliedY: 0,
      locked: false,
      active: nextActive,
      edge: nextEdge,
      };
      return;
    }
    feedEdgeSpringTouchState.active = nextActive;
    feedEdgeSpringTouchState.edge = nextEdge;
  }

  function isFeedEdgeSpringTouchActive(edge) {
    if (!feedEdgeSpringTouchState || feedEdgeSpringTouchState.active !== true) return false;
    if (!edge) return true;
    return feedEdgeSpringTouchState.edge === String(edge || "");
  }

  function isFeedEdgeSpringPositionControlled() {
    return isFeedEdgeSpringTouchActive()
      || Math.abs(Number(feedEdgeSpringShift || 0)) >= 0.1
      || !!feedEdgeSpringRaf;
  }

  function stopFeedEdgeSpringAnimation() {
    if (!feedEdgeSpringRaf) return;
    cancelAnimationFrame(feedEdgeSpringRaf);
    feedEdgeSpringRaf = 0;
  }

  function getFeedEdgeSpringMaxShift() {
    return CHAT_FEED_EDGE_SPRING_MOBILE_MAX_SHIFT_PX;
  }

  function setFeedEdgeSpringShift(valuePx) {
    const maxShift = getFeedEdgeSpringMaxShift();
    const raw = Number(valuePx || 0);
    const next = Number.isFinite(raw)
      ? Math.max(-maxShift, Math.min(maxShift, raw))
      : 0;
    if (Math.abs(next - feedEdgeSpringShift) < 0.01) return feedEdgeSpringShift;
    feedEdgeSpringShift = next;
    if (feed) {
      if (Math.abs(next) < 0.1) {
        feed.style.setProperty("--shop-company-chat-edge-spring-shift", "0px");
      } else {
        feed.style.setProperty(
          "--shop-company-chat-edge-spring-shift",
          String(Number(next.toFixed(3))) + "px"
        );
      }
    }
    return feedEdgeSpringShift;
  }

  function computeFeedEdgeSpringShift(distancePx, direction) {
    const rawDistance = Math.max(0, Number(distancePx || 0));
    if (rawDistance <= 0) return 0;
    const maxShift = getFeedEdgeSpringMaxShift();
    const resisted = maxShift * (
      1 - (1 / (((rawDistance * CHAT_FEED_EDGE_SPRING_DISTANCE_GAIN) / maxShift) + 1))
    );
    return direction === "bottom" ? -resisted : resisted;
  }

  function releaseFeedEdgeSpring(options) {
    const opts = options || {};
    const immediate = opts.immediate === true;
    stopFeedEdgeSpringAnimation();
    stopFeedEdgeSpringPinWatcher();
    setFeedEdgeSpringTouchState(false);
    if (immediate || Math.abs(feedEdgeSpringShift) < 0.1) {
      feedEdgeSpringVelocity = 0;
      setFeedEdgeSpringShift(0);
      return;
    }

    feedEdgeSpringRaf = requestAnimationFrame(function step(now) {
      if (!shouldUseFeedEdgeSpring()) {
        feedEdgeSpringRaf = 0;
        feedEdgeSpringVelocity = 0;
        setFeedEdgeSpringShift(0);
        return;
      }

      const prevNow = Number(step._prevNow || now);
      const dt = Math.max(0.001, Math.min(0.034, (now - prevNow) / 1000));
      step._prevNow = now;

      const displacement = Number(feedEdgeSpringShift || 0);
      const acceleration = (
        (-CHAT_FEED_EDGE_SPRING_RELEASE_STIFFNESS * displacement)
        - (CHAT_FEED_EDGE_SPRING_RELEASE_DAMPING * feedEdgeSpringVelocity)
      );
      feedEdgeSpringVelocity += acceleration * dt;
      const nextDisplacement = displacement + (feedEdgeSpringVelocity * dt);
      if (
        (displacement > 0 && nextDisplacement <= 0)
        || (displacement < 0 && nextDisplacement >= 0)
      ) {
        feedEdgeSpringRaf = 0;
        feedEdgeSpringVelocity = 0;
        setFeedEdgeSpringShift(0);
        return;
      }
      setFeedEdgeSpringShift(nextDisplacement);

      if (Math.abs(feedEdgeSpringShift) < 0.24 && Math.abs(feedEdgeSpringVelocity) < 2.4) {
        feedEdgeSpringRaf = 0;
        feedEdgeSpringVelocity = 0;
        setFeedEdgeSpringShift(0);
        return;
      }

      feedEdgeSpringRaf = requestAnimationFrame(step);
    });
  }

  function pinFeedToEdge(edge) {
    if (!feed) return;
    if (edge === "top") {
      if (Number(feed.scrollTop || 0) > 0) feed.scrollTop = 0;
      return;
    }
    if (edge === "bottom") {
      const maxTop = getFeedMaxScrollTop();
      if (Math.abs(Number(feed.scrollTop || 0) - maxTop) > 0.5) {
        feed.scrollTop = maxTop;
      }
    }
  }

  function stopFeedEdgeSpringPinWatcher() {
    if (!feedEdgeSpringPinRaf) return;
    cancelAnimationFrame(feedEdgeSpringPinRaf);
    feedEdgeSpringPinRaf = 0;
  }

  function startFeedEdgeSpringPinWatcher(edge) {
    const targetEdge = String(edge || "");
    if (targetEdge !== "top" && targetEdge !== "bottom") return;
    stopFeedEdgeSpringPinWatcher();
    const tick = function () {
      feedEdgeSpringPinRaf = 0;
      if (!shouldUseFeedEdgeSpring()) return;
      if (!isFeedEdgeSpringTouchActive(targetEdge)) return;
      pinFeedToEdge(targetEdge);
      feedEdgeSpringPinRaf = requestAnimationFrame(tick);
    };
    feedEdgeSpringPinRaf = requestAnimationFrame(tick);
  }

  function isFeedAtTop() {
    if (!feed) return false;
    return Number(feed.scrollTop || 0) <= CHAT_FEED_EDGE_SPRING_EDGE_EPSILON_PX;
  }

  function isFeedAtBottom() {
    if (!feed) return false;
    const maxTop = getFeedMaxScrollTop();
    if (maxTop <= CHAT_FEED_EDGE_SPRING_EDGE_EPSILON_PX) return true;
    return (maxTop - Number(feed.scrollTop || 0)) <= CHAT_FEED_EDGE_SPRING_EDGE_EPSILON_PX;
  }

  function resolveFeedEdgeSpringTouch(touchList) {
    if (!feedEdgeSpringTouchState || feedEdgeSpringTouchState.id == null || !touchList) return null;
    for (let index = 0; index < touchList.length; index += 1) {
      const touch = touchList[index];
      if (touch && touch.identifier === feedEdgeSpringTouchState.id) return touch;
    }
    return null;
  }

  function beginFeedEdgeSpringTouch(event) {
    if (!shouldUseFeedEdgeSpring()) {
      feedEdgeSpringTouchState = null;
      releaseFeedEdgeSpring({ immediate: true });
      return;
    }
    if (!event || event.touches.length !== 1) {
      feedEdgeSpringTouchState = null;
      return;
    }
    const targetEl = event.target && event.target.closest ? event.target : null;
    if (targetEl && targetEl.closest(".shop-company-chat-order-card-strip")) {
      feedEdgeSpringTouchState = null;
      return;
    }
    stopEmojiSheetBottomDistanceStabilization();
    stopFeedSmoothScroll();
    stopFeedEdgeSpringAnimation();
    stopFeedEdgeSpringPinWatcher();
    feedEdgeSpringVelocity = 0;
    setFeedEdgeSpringShift(0);
    setFeedEdgeSpringTouchState(false);
    const touch = event.touches[0];
    feedEdgeSpringTouchState = {
      id: touch.identifier,
      startX: Number(touch.clientX || 0),
      startY: Number(touch.clientY || 0),
      startedAtTop: isFeedAtTop(),
      startedAtBottom: isFeedAtBottom(),
      lastAppliedX: Number(touch.clientX || 0),
      lastAppliedY: Number(touch.clientY || 0),
      locked: false,
      active: false,
      edge: "",
    };
  }

  function updateFeedEdgeSpringTouch(event) {
    const state = feedEdgeSpringTouchState;
    if (!state) return false;
    if (!shouldUseFeedEdgeSpring()) {
      releaseFeedEdgeSpring({ immediate: true });
      return false;
    }
    if (!event || event.touches.length !== 1) {
      releaseFeedEdgeSpring();
      return false;
    }
    const targetEl = event.target && event.target.closest ? event.target : null;
    if (targetEl && targetEl.closest(".shop-company-chat-order-card-strip")) {
      releaseFeedEdgeSpring({ immediate: true });
      return false;
    }

    const touch = resolveFeedEdgeSpringTouch(event.touches) || resolveFeedEdgeSpringTouch(event.changedTouches);
    if (!touch) return false;
    const touchX = Number(touch.clientX || 0);
    const touchY = Number(touch.clientY || 0);
    const dx = touchX - state.startX;
    const dy = touchY - state.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    let desiredEdge = "";
    const maxTop = getFeedMaxScrollTop();
    if (maxTop <= CHAT_FEED_EDGE_SPRING_EDGE_EPSILON_PX) {
      if (Math.abs(dy) > 0.1) desiredEdge = dy >= 0 ? "top" : "bottom";
    } else if (dy > 0 && (state.startedAtTop === true || isFeedAtTop())) {
      desiredEdge = "top";
    } else if (dy < 0 && (state.startedAtBottom === true || isFeedAtBottom())) {
      desiredEdge = "bottom";
    }

    if (!state.locked) {
      if (absY < CHAT_FEED_EDGE_SPRING_TOUCH_LOCK_PX || absY <= absX) return false;
      if (!desiredEdge) return false;
      state.locked = true;
      state.edge = desiredEdge;
      state.active = true;
      state.lastAppliedX = touchX;
      state.lastAppliedY = touchY;
      setFeedEdgeSpringTouchState(true, desiredEdge);
      startFeedEdgeSpringPinWatcher(desiredEdge);
    }

    if (!state.edge) return false;
    const holdDx = Math.abs(touchX - Number(state.lastAppliedX || state.startX));
    const holdDy = Math.abs(touchY - Number(state.lastAppliedY || state.startY));
    if (
      holdDx < CHAT_FEED_EDGE_SPRING_TOUCH_HOLD_DEADBAND_PX
      && holdDy < CHAT_FEED_EDGE_SPRING_TOUCH_HOLD_DEADBAND_PX
    ) {
      event.preventDefault();
      return true;
    }
    state.lastAppliedX = touchX;
    state.lastAppliedY = touchY;
    pinFeedToEdge(state.edge);

    const outwardDistance = state.edge === "bottom"
      ? Math.max(0, -dy)
      : Math.max(0, dy);
    if (outwardDistance <= 0.1) {
      event.preventDefault();
      setFeedEdgeSpringShift(0);
      return true;
    }

    event.preventDefault();
    stopFeedEdgeSpringAnimation();
    feedEdgeSpringVelocity = 0;
    setFeedEdgeSpringShift(
      computeFeedEdgeSpringShift(outwardDistance, state.edge)
    );
    return true;
  }

  function endFeedEdgeSpringTouch(options) {
    const state = feedEdgeSpringTouchState;
    stopFeedEdgeSpringPinWatcher();
    setFeedEdgeSpringTouchState(false);
    feedEdgeSpringTouchState = null;
    if (!state) return;
    if (options && options.immediate === true) {
      releaseFeedEdgeSpring({ immediate: true });
      return;
    }
    if (state.locked || Math.abs(feedEdgeSpringShift) >= 0.1) {
      releaseFeedEdgeSpring();
      return;
    }
    releaseFeedEdgeSpring({ immediate: true });
  }

  function animateCountBadgeTick(badge) {
    if (!badge) return;
    badge.classList.remove("is-count-tick");
    // Force reflow for repeated animation on each value change.
    // eslint-disable-next-line no-unused-expressions
    badge.offsetWidth;
    badge.classList.add("is-count-tick");
  }

  function getRandomTypingPhrase() {
    if (!Array.isArray(CHAT_TYPING_PHRASES) || !CHAT_TYPING_PHRASES.length) {
      return "\u043f\u0435\u0447\u0430\u0442\u0430\u0435\u0442";
    }
    const idx = Math.floor(Math.random() * CHAT_TYPING_PHRASES.length);
    const phrase = String(CHAT_TYPING_PHRASES[idx] || "").trim();
    return phrase || "\u043f\u0435\u0447\u0430\u0442\u0430\u0435\u0442";
  }

  function buildTypingLabel(name, phrase) {
    const safeName = String(name || "").trim();
    const safePhrase = String(phrase || "").trim() || "\u043f\u0435\u0447\u0430\u0442\u0430\u0435\u0442";
    if (!safeName) return safePhrase;
    if (safePhrase.toLowerCase().indexOf(safeName.toLowerCase()) === 0) return safePhrase;
    return safeName + " " + safePhrase;
  }

  function getAssistantTypingLabel() {
    return buildTypingLabel(
      String(chatRuntimeSettings.assistantName || DEFAULT_CHAT_ASSISTANT_NAME),
      getRandomTypingPhrase()
    );
  }

  function getLocalTypingLabel() {
    const actor = getChatActor();
    if (actor === "out") return buildTypingLabel(getCompanyAuthorName(), getRandomTypingPhrase());
    return getRandomTypingPhrase();
  }

  function normalizePeerTypingInfo(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const active = source.active === true;
    const text = String(source.text || "").trim().slice(0, 120);
    const updatedAt = String(source.updated_at || source.updatedAt || "");
    const expiresAt = String(source.expires_at || source.expiresAt || "");
    return {
      active: active && !!text,
      text: active ? text : "",
      updatedAt: updatedAt,
      expiresAt: expiresAt,
    };
  }

  function getPeerTypingEffectiveUntilMs(rawInfo) {
    const info = normalizePeerTypingInfo(rawInfo);
    const expiresAtMs = new Date(String(info.expiresAt || "")).getTime();
    if (Number.isFinite(expiresAtMs) && expiresAtMs > Date.now()) return expiresAtMs;
    const updatedAtMs = new Date(String(info.updatedAt || "")).getTime();
    if (!Number.isFinite(updatedAtMs)) return expiresAtMs;
    return updatedAtMs + CHAT_TYPING_EXPIRE_GRACE_MS;
  }

  function isPeerTypingInfoActiveNow(rawInfo) {
    const info = normalizePeerTypingInfo(rawInfo);
    if (!info.active || !String(info.text || "").trim()) return false;
    const until = getPeerTypingEffectiveUntilMs(info);
    if (!Number.isFinite(until)) return false;
    return until > Date.now();
  }

  function ensureTypingIndicatorNode() {
    if (typingIndicator && typingIndicator.isConnected) return typingIndicator;
    const existing = thread.querySelector("#shopCompanyChatTypingIndicator");
    if (existing) {
      typingIndicator = existing;
      return typingIndicator;
    }
    const row = document.createElement("div");
    row.id = "shopCompanyChatTypingIndicator";
    row.className = "shop-company-chat-row is-agent shop-company-chat-typing-row is-hidden";
    row.setAttribute("aria-live", "polite");
    row.setAttribute("aria-atomic", "true");

    const textNode = document.createElement("div");
    textNode.className = "shop-company-chat-typing-indicator";
    row.appendChild(textNode);
    thread.appendChild(row);

    typingIndicator = row;
    return typingIndicator;
  }

  function renderTypingIndicator() {
    const keepBottom = shouldKeepFeedPinnedToBottom();
    const node = ensureTypingIndicatorNode();
    if (!node) return;
    const info = normalizePeerTypingInfo(peerTypingState);
    const activeNow = isPeerTypingInfoActiveNow(info);
    const canShow = isSupportChatOpen() && activeNow;
    const textNode = node.querySelector(".shop-company-chat-typing-indicator");
    if (!canShow) {
      if (textNode) textNode.textContent = "";
      node.classList.add("is-hidden");
      if (keepBottom) {
        scrollToBottom(false);
      } else {
        updateScrollDownButton();
      }
      return;
    }
    if (textNode) textNode.textContent = String(info.text || "").trim();
    node.classList.remove("is-hidden");
    if (keepBottom) {
      scrollToBottom(false);
    } else {
      updateScrollDownButton();
    }
  }

  function clearPeerTypingHideTimer() {
    if (!peerTypingHideTimer) return;
    window.clearTimeout(peerTypingHideTimer);
    peerTypingHideTimer = 0;
  }

  function schedulePeerTypingAutoHide() {
    clearPeerTypingHideTimer();
    const until = getPeerTypingEffectiveUntilMs(peerTypingState);
    if (!Number.isFinite(until)) return;
    const delay = Math.max(0, until - Date.now() + 80);
    peerTypingHideTimer = window.setTimeout(function () {
      peerTypingHideTimer = 0;
      const currentInfo = normalizePeerTypingInfo(peerTypingState);
      if (!currentInfo.active) return;
      const currentUntil = getPeerTypingEffectiveUntilMs(currentInfo);
      if (Number.isFinite(currentUntil) && currentUntil > Date.now()) {
        schedulePeerTypingAutoHide();
        return;
      }
      peerTypingState = {
        active: false,
        text: "",
        updatedAt: String(currentInfo.updatedAt || ""),
        expiresAt: "",
      };
      renderTypingIndicator();
    }, delay);
  }

  function applyPeerTypingState(rawTyping, options) {
    const opts = options || {};
    const info = normalizePeerTypingInfo(rawTyping);
    const nowMs = Date.now();
    const fromEmulation = opts.source === "assistant-emulation";
    if (!fromEmulation) {
      notificationRealTypingUntil = isPeerTypingInfoActiveNow(info) && !opts.forceInactive ? getPeerTypingEffectiveUntilMs(info) : 0;
      updateNotificationChatWait();
    }
    const emulationActive = assistantTypingEmulationUntilMs > nowMs;
    if (!fromEmulation && !opts.forceInactive && emulationActive) {
      return;
    }
    const nextUpdatedAt = String(info.updatedAt || peerTypingUpdatedAt || "");
    if (nextUpdatedAt) peerTypingUpdatedAt = nextUpdatedAt;
    if (opts.forceInactive === true) {
      peerTypingState = {
        active: false,
        text: "",
        updatedAt: nextUpdatedAt,
        expiresAt: "",
      };
      clearPeerTypingHideTimer();
      renderTypingIndicator();
      return;
    }

    peerTypingState = info;
    if (info.active) schedulePeerTypingAutoHide();
    else clearPeerTypingHideTimer();
    renderTypingIndicator();
  }

  function clearLocalTypingTimers() {
    if (localTypingHeartbeatTimer) {
      window.clearTimeout(localTypingHeartbeatTimer);
      localTypingHeartbeatTimer = 0;
    }
    if (localTypingStopTimer) {
      window.clearTimeout(localTypingStopTimer);
      localTypingStopTimer = 0;
    }
    if (localTypingWatchTimer) {
      window.clearTimeout(localTypingWatchTimer);
      localTypingWatchTimer = 0;
    }
  }

  function scheduleLocalTypingWatch() {
    if (!localTypingActive) return;
    if (localTypingWatchTimer) window.clearTimeout(localTypingWatchTimer);
    localTypingWatchTimer = window.setTimeout(function () {
      localTypingWatchTimer = 0;
      if (!localTypingActive) return;
      if (!isSupportChatOpen()) {
        stopLocalTypingSession({ flush: true });
        return;
      }
      const currentText = normalizeComposerText(input.value);
      if (!currentText) {
        stopLocalTypingSession({ flush: true });
        return;
      }
      if (currentText !== String(localTypingLastText || "")) {
        localTypingLastText = currentText;
        localTypingLastActivityAt = Date.now();
      }
      scheduleLocalTypingWatch();
    }, 120);
  }

  async function remoteSetTypingState(active, phrase, options) {
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) return;
    const opts = options || {};
    const payload = active === true
      ? { typing: true, text: String(phrase || "").trim().slice(0, 120) }
      : { typing: false };
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/typing",
      {
        method: "POST",
        keepalive: opts.keepalive === true,
        body: payload,
      }
    );
    const peerTyping = json && json.data ? json.data.peer_typing : null;
    if (peerTyping && typeof peerTyping === "object") {
      applyPeerTypingState(peerTyping);
    }
  }

  function queueLocalTypingStatePush(active, phrase, options) {
    const chain = localTypingPushChain && typeof localTypingPushChain.then === "function"
      ? localTypingPushChain
      : Promise.resolve();
    const next = chain
      .then(function () {
        return remoteSetTypingState(active, phrase, options);
      })
      .catch(function () {});
    localTypingPushChain = next;
    return next;
  }

  function scheduleLocalTypingHeartbeat() {
    if (!localTypingActive) return;
    if (localTypingHeartbeatTimer) window.clearTimeout(localTypingHeartbeatTimer);
    localTypingHeartbeatTimer = window.setTimeout(function () {
      if (!localTypingActive) return;
      if (!isSupportChatOpen()) {
        stopLocalTypingSession({ flush: true });
        return;
      }
      const currentText = normalizeComposerText(input.value);
      if (!currentText) {
        stopLocalTypingSession({ flush: true });
        return;
      }
      if (currentText !== String(localTypingLastText || "")) {
        localTypingLastText = currentText;
        localTypingLastActivityAt = Date.now();
      }
      const lastActivityAt = Number(localTypingLastActivityAt || 0);
      if (
        Number.isFinite(CHAT_TYPING_IDLE_STOP_MS)
        && CHAT_TYPING_IDLE_STOP_MS > 0
        && lastActivityAt > 0
        && (Date.now() - lastActivityAt) >= CHAT_TYPING_IDLE_STOP_MS
      ) {
        stopLocalTypingSession({ flush: true });
        return;
      }
      queueLocalTypingStatePush(true, localTypingPhrase);
      scheduleLocalTypingHeartbeat();
    }, CHAT_TYPING_HEARTBEAT_MS);
  }

  function scheduleLocalTypingStop(delayMs) {
    if (localTypingStopTimer) window.clearTimeout(localTypingStopTimer);
    const rawTimeout = Number(delayMs ?? CHAT_TYPING_IDLE_STOP_MS);
    if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) return;
    const timeout = Math.max(80, rawTimeout);
    localTypingStopTimer = window.setTimeout(function () {
      if (localTypingLastActivityAt > 0 && (Date.now() - localTypingLastActivityAt) < timeout) {
        scheduleLocalTypingStop(timeout);
        return;
      }
      stopLocalTypingSession({ flush: true });
    }, timeout);
  }

  function stopLocalTypingSession(options) {
    const opts = options || {};
    const wasActive = localTypingActive === true;
    clearLocalTypingTimers();
    localTypingActive = false;
    localTypingPhrase = "";
    localTypingLastActivityAt = 0;
    localTypingLastText = "";
    if (opts.flush !== false && wasActive) {
      queueLocalTypingStatePush(false, "", { keepalive: opts.keepalive === true });
    }
  }

  function handleComposerTypingActivity(options) {
    const opts = options || {};
    if (!isSupportChatOpen()) return;
    const currentText = normalizeComposerText(input.value);
    const hasText = !!currentText;
    if (!hasText && opts.allowEmpty !== true) {
      stopLocalTypingSession({ flush: true });
      return;
    }
    if (!localTypingActive) {
      localTypingActive = true;
      localTypingPhrase = getLocalTypingLabel();
      queueLocalTypingStatePush(true, localTypingPhrase);
    }
    localTypingLastText = currentText;
    localTypingLastActivityAt = Date.now();
    scheduleLocalTypingHeartbeat();
    scheduleLocalTypingWatch();
    scheduleLocalTypingStop(CHAT_TYPING_IDLE_STOP_MS);
  }

  function isTypingKeyEvent(event) {
    if (!event) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.isComposing === true) return true;
    const key = String(event.key || "");
    if (!key) return false;
    if (key === "Backspace" || key === "Delete" || key === "Process" || key === "Unidentified") return true;
    if (String(event.code || "") === "Space") return true;
    return key.length === 1;
  }

  function addPendingFeedMessageIds(ids) {
    const list = Array.isArray(ids) ? ids : [];
    if (!list.length) return;
    let changed = false;
    list.forEach(function (id) {
      const value = String(id || "");
      if (!value || pendingFeedMessageIds.has(value)) return;
      pendingFeedMessageIds.add(value);
      changed = true;
    });
    if (!changed) return;
    pendingFeedNewCount = pendingFeedMessageIds.size;
    syncPendingFeedCountByViewport();
    updateScrollDownButton();
    renderUnreadBadge(liveEntries);
  }

  function clearPendingFeedNewCount() {
    if (pendingFeedMessageIds.size <= 0 && pendingFeedNewCount <= 0) return;
    pendingFeedMessageIds.clear();
    pendingFeedNewCount = 0;
    updateScrollDownButton();
    renderUnreadBadge(liveEntries);
  }

  function syncPendingFeedCountByViewport() {
    if (!pendingFeedMessageIds.size) return;
    const topEdge = feed.getBoundingClientRect().top + 6;
    const bottomEdge = feed.getBoundingClientRect().bottom - 6;
    if (bottomEdge <= topEdge) return;

    let changed = false;
    const nodeById = new Map();
    thread.querySelectorAll(".shop-company-chat-row[data-message-id]").forEach(function (row) {
      const id = String(row.getAttribute("data-message-id") || "");
      if (!id) return;
      nodeById.set(id, row);
    });

    Array.from(pendingFeedMessageIds).forEach(function (id) {
      const node = nodeById.get(id);
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const isVisible = rect.bottom > topEdge && rect.top < bottomEdge;
      if (!isVisible) return;
      pendingFeedMessageIds.delete(id);
      changed = true;
    });

    if (!changed) return;
    pendingFeedNewCount = pendingFeedMessageIds.size;
    updateScrollDownButton();
    renderUnreadBadge(liveEntries);
  }

  function collectUnreadAgentBelowViewportMessageIds(entries) {
    if (!feed || !thread) return [];
    const unreadIds = new Set(collectUnreadAgentMessageIds(entries));
    if (!unreadIds.size) return [];

    const bottomEdge = feed.getBoundingClientRect().bottom - 6;
    if (!Number.isFinite(bottomEdge)) return [];

    const belowIds = [];
    thread.querySelectorAll(".shop-company-chat-row[data-message-id]").forEach(function (row) {
      const id = String(row.getAttribute("data-message-id") || "").trim();
      if (!id || !unreadIds.has(id)) return;
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= bottomEdge) return;
      unreadIds.delete(id);
      belowIds.push(id);
    });

    return belowIds;
  }

  function getFeedScrollDownBadgeCount(entries) {
    const ids = new Set();
    pendingFeedMessageIds.forEach(function (id) {
      const value = String(id || "").trim();
      if (value) ids.add(value);
    });
    collectUnreadAgentBelowViewportMessageIds(entries).forEach(function (id) {
      const value = String(id || "").trim();
      if (value) ids.add(value);
    });
    return ids.size;
  }

  function getFeedViewportStateSnapshot() {
    if (!feed) return null;
    const top = normalizePersistedFeedTop(Number(feed.scrollTop || 0));
    if (!Number.isFinite(top)) return null;
    const snapshot = {
      top: top,
      anchorId: "",
      anchorOffset: 0,
    };
    if (!thread) return snapshot;
    const feedRect = feed.getBoundingClientRect();
    const topEdge = feedRect.top + 1;
    const rows = thread.querySelectorAll(".shop-company-chat-row[data-message-id]");
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= topEdge) continue;
      const id = String(row.getAttribute("data-message-id") || "");
      if (!id) break;
      snapshot.anchorId = id;
      snapshot.anchorOffset = rect.top - feedRect.top;
      break;
    }
    return snapshot;
  }

  function clampFeedScrollTop(value) {
    const maxTop = Math.max(0, feed.scrollHeight - feed.clientHeight);
    return Math.max(0, Math.min(Number(value || 0), maxTop));
  }

  function getFeedBottomDistanceSnapshot() {
    if (!feed) return null;
    const distance = Number(feed.scrollHeight || 0) - Number(feed.clientHeight || 0) - Number(feed.scrollTop || 0);
    if (!Number.isFinite(distance)) return null;
    return Math.max(0, distance);
  }

  function applyFeedBottomDistanceSnapshot(distance) {
    if (!feed) return false;
    if (isFeedEdgeSpringPositionControlled()) return false;
    const raw = Number(distance);
    if (!Number.isFinite(raw)) return false;
    const nextTop = Number(feed.scrollHeight || 0) - Number(feed.clientHeight || 0) - Math.max(0, raw);
    feed.scrollTop = clampFeedScrollTop(nextTop);
    updateScrollDownButton();
    return true;
  }

  function scheduleMessageAttachmentBottomPin(messageId, options) {
    if (!feed || !thread || !isSupportChatOpen()) return false;
    const id = String(messageId || "").trim();
    if (!id) return false;
    const opts = options || {};
    const rawBottomDistance = Number(opts.bottomDistance);
    const targetBottomDistance = Number.isFinite(rawBottomDistance) && rawBottomDistance >= 0
      ? rawBottomDistance
      : 0;
    const timeoutMs = Math.max(180, Number(opts.timeoutMs || CHAT_ATTACHMENT_BOTTOM_PIN_MS));
    const row = thread.querySelector(
      '.shop-company-chat-row[data-message-id="' + cssEscape(id) + '"]'
    );
    const applyPinnedBottom = function () {
      if (!isSupportChatOpen()) return;
      applyFeedBottomDistanceSnapshot(targetBottomDistance);
      saveFeedScrollPosition({ force: true });
    };
    const scheduleApply = function () {
      requestAnimationFrame(function () {
        applyPinnedBottom();
        requestAnimationFrame(applyPinnedBottom);
      });
    };

    scheduleApply();
    if (!row) return true;

    const pendingImages = Array.from(
      row.querySelectorAll(".shop-company-chat-attachment-image")
    ).filter(function (img) {
      return img instanceof HTMLImageElement && !img.complete;
    });
    if (!pendingImages.length) return true;

    window.setTimeout(scheduleApply, timeoutMs);
    pendingImages.forEach(function (img) {
      const handleDone = function () {
        scheduleApply();
      };
      img.addEventListener("load", handleDone, { once: true });
      img.addEventListener("error", handleDone, { once: true });
    });
    return true;
  }

  function stopEmojiSheetBottomDistanceStabilization() {
    if (emojiSheetSettleRaf) {
      cancelAnimationFrame(emojiSheetSettleRaf);
      emojiSheetSettleRaf = 0;
    }
    if (emojiSheetSettleTimer) {
      clearTimeout(emojiSheetSettleTimer);
      emojiSheetSettleTimer = 0;
    }
  }

  function stabilizeFeedBottomDistance(distance, durationMs) {
    const target = Number(distance);
    if (!Number.isFinite(target) || target < 0) return;
    if (isFeedEdgeSpringPositionControlled()) return;
    const duration = Math.max(120, Number(durationMs || CHAT_EMOJI_SHEET_SETTLE_MS));
    stopEmojiSheetBottomDistanceStabilization();

    const startedAt = typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();

    const step = function (now) {
      applyFeedBottomDistanceSnapshot(target);
      const current = typeof now === "number" ? now : Date.now();
      if ((current - startedAt) < duration) {
        emojiSheetSettleRaf = requestAnimationFrame(step);
        return;
      }
      emojiSheetSettleRaf = 0;
      applyFeedBottomDistanceSnapshot(target);
    };

    emojiSheetSettleRaf = requestAnimationFrame(step);
    emojiSheetSettleTimer = window.setTimeout(function () {
      stopEmojiSheetBottomDistanceStabilization();
      applyFeedBottomDistanceSnapshot(target);
    }, duration + 90);
  }

  function normalizePersistedFeedTop(value) {
    const top = Number(value || 0);
    if (!Number.isFinite(top) || top <= 0) return 0;
    if (isMobileChatViewport() && top <= 24) return 0;
    return top;
  }

  function applyFeedViewportStateSnapshot(snapshot) {
    if (!feed || !snapshot || typeof snapshot !== "object") return false;
    const rawTop = Number(snapshot.top);
    if (!Number.isFinite(rawTop)) return false;

    feed.scrollTop = clampFeedScrollTop(normalizePersistedFeedTop(rawTop));

    const anchorId = String(snapshot.anchorId || "");
    if (anchorId && thread) {
      const anchorNode = thread.querySelector(
        '.shop-company-chat-row[data-message-id="' + cssEscape(anchorId) + '"]'
      );
      if (anchorNode) {
        const feedRect = feed.getBoundingClientRect();
        const rect = anchorNode.getBoundingClientRect();
        const targetOffset = Number(snapshot.anchorOffset);
        const safeTargetOffset = Number.isFinite(targetOffset) ? targetOffset : 0;
        const delta = (rect.top - feedRect.top) - safeTargetOffset;
        if (Math.abs(delta) > 0.5) {
          feed.scrollTop = clampFeedScrollTop(feed.scrollTop + delta);
        }
      }
    }

    const appliedTop = clampFeedScrollTop(feed.scrollTop);
    feed.scrollTop = appliedTop;
    lastFeedScrollTop = appliedTop;
    lastFeedViewportState = {
      top: appliedTop,
      anchorId: anchorId,
      anchorOffset: Number(snapshot.anchorOffset) || 0,
    };
    updateScrollDownButton();
    return true;
  }

  function scheduleFeedViewportRestoreStabilization(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return;
    const stableSnapshot = {
      top: Number(snapshot.top) || 0,
      anchorId: String(snapshot.anchorId || ""),
      anchorOffset: Number(snapshot.anchorOffset) || 0,
    };

    if (!isMobileChatViewport()) {
      window.setTimeout(function () {
        if (!isSupportChatOpen()) return;
        applyFeedViewportStateSnapshot(stableSnapshot);
      }, 120);
    }

    const attachmentImages = Array.from(
      thread.querySelectorAll(".shop-company-chat-attachment-image")
    ).filter(function (img) {
      return !(img && img.complete);
    });
    if (!attachmentImages.length) return;

    let left = attachmentImages.length;
    let done = false;
    const finish = function () {
      if (done) return;
      done = true;
      if (!isSupportChatOpen()) return;
      applyFeedViewportStateSnapshot(stableSnapshot);
    };
    const timer = window.setTimeout(finish, 1000);
    const onImgDone = function () {
      if (done) return;
      left -= 1;
      if (left <= 0) {
        clearTimeout(timer);
        finish();
      }
    };
    attachmentImages.forEach(function (img) {
      img.addEventListener("load", onImgDone, { once: true });
      img.addEventListener("error", onImgDone, { once: true });
    });
  }

  function isFeedViewportRestoreSatisfied(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || !feed) return true;

    const desiredTop = Number(snapshot.top);
    if (Number.isFinite(desiredTop)) {
      const maxTop = Math.max(0, feed.scrollHeight - feed.clientHeight);
      if (desiredTop > maxTop + 2) return false;
    }

    const anchorId = String(snapshot.anchorId || "");
    if (!anchorId || !thread) return true;
    const anchorNode = thread.querySelector(
      '.shop-company-chat-row[data-message-id="' + cssEscape(anchorId) + '"]'
    );
    if (!anchorNode) return false;

    const feedRect = feed.getBoundingClientRect();
    const rect = anchorNode.getBoundingClientRect();
    const expectedOffset = Number(snapshot.anchorOffset);
    const targetOffset = Number.isFinite(expectedOffset) ? expectedOffset : 0;
    const delta = (rect.top - feedRect.top) - targetOffset;
    return Math.abs(delta) <= 3;
  }

  function tryApplyPendingFeedRestoreState() {
    if (!isSupportChatOpen()) return false;
    if (!pendingFeedRestoreState || typeof pendingFeedRestoreState !== "object") return false;
    if (pendingFeedRestoreMutationVersion !== sharedThreadMutationVersion) {
      pendingFeedRestoreState = null;
      pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
      return false;
    }
    applyFeedViewportStateSnapshot(pendingFeedRestoreState);
    if (!isFeedViewportRestoreSatisfied(pendingFeedRestoreState)) return false;
    pendingFeedRestoreState = null;
    pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
    saveFeedScrollPosition({ force: true, persist: true });
    syncPendingFeedCountByViewport();
    updateScrollDownButton();
    renderUnreadBadge(liveEntries);
    scheduleVisibleChatReadSync();
    return true;
  }

  function clearPendingFeedRestoreState() {
    pendingFeedRestoreState = null;
    pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
  }

  function clearPendingPushMessageFocusRetry() {
    if (!pendingPushMessageFocusRetryTimer) return;
    window.clearTimeout(pendingPushMessageFocusRetryTimer);
    pendingPushMessageFocusRetryTimer = 0;
  }

  function cancelDeferredClosedFeedPersist() {
    closeFeedPersistToken += 1;
    if (closeFeedPersistRaf) {
      cancelAnimationFrame(closeFeedPersistRaf);
      closeFeedPersistRaf = 0;
    }
    if (closeFeedPersistTimerFast) {
      clearTimeout(closeFeedPersistTimerFast);
      closeFeedPersistTimerFast = 0;
    }
    if (closeFeedPersistTimerSlow) {
      clearTimeout(closeFeedPersistTimerSlow);
      closeFeedPersistTimerSlow = 0;
    }
  }

  function persistFeedViewportAfterClose() {
    if (overlay.classList.contains("is-open")) return;
    saveFeedScrollPosition({ force: true, persist: true });
    persistFeedScrollPositionSnapshot();
  }

  function scheduleDeferredClosedFeedPersist() {
    cancelDeferredClosedFeedPersist();
    const token = closeFeedPersistToken;
    const persistIfCurrent = function () {
      if (token !== closeFeedPersistToken) return;
      persistFeedViewportAfterClose();
    };

    closeFeedPersistRaf = requestAnimationFrame(function () {
      closeFeedPersistRaf = 0;
      persistIfCurrent();
    });

    closeFeedPersistTimerFast = window.setTimeout(function () {
      closeFeedPersistTimerFast = 0;
      persistIfCurrent();
    }, 90);

    closeFeedPersistTimerSlow = window.setTimeout(function () {
      closeFeedPersistTimerSlow = 0;
      persistIfCurrent();
    }, 240);
  }

  function saveFeedScrollPosition(options) {
    const opts = options || {};
    const isOpen = isSupportChatOpen();
    if (!isOpen && opts.force !== true) return;
    if (!feed) return;
    const nextTop = normalizePersistedFeedTop(Number(feed.scrollTop || 0));
    lastFeedScrollTop = nextTop;

    if (!lastFeedViewportState || typeof lastFeedViewportState !== "object") {
      lastFeedViewportState = { top: nextTop, anchorId: "", anchorOffset: 0 };
    } else {
      lastFeedViewportState.top = nextTop;
    }

    if (opts.persist === true) {
      const clientId = String(opts.clientId || getActiveChatClientId() || "");
      const snapshot = getFeedViewportStateSnapshot() || {
        top: nextTop,
        anchorId: "",
        anchorOffset: 0,
      };
      lastFeedViewportState = snapshot;
      if (clientId) savePersistedFeedViewportState(clientId, snapshot);
    }
  }

  function restoreFeedScrollPosition(options) {
    const opts = options || {};
    const clientId = String(opts.clientId || getActiveChatClientId() || "");

    let snapshot = lastFeedViewportState && typeof lastFeedViewportState === "object"
      ? { ...lastFeedViewportState }
      : null;

    if (opts.preferPersisted === true || !snapshot || !Number.isFinite(Number(snapshot.top))) {
      const persistedState = loadPersistedFeedViewportState(clientId);
      if (persistedState) snapshot = persistedState;
    }

    if (!snapshot || !Number.isFinite(Number(snapshot.top))) {
      const fallbackTop = Number(lastFeedScrollTop);
      if (!Number.isFinite(fallbackTop)) return false;
      snapshot = {
        top: fallbackTop,
        anchorId: "",
        anchorOffset: 0,
      };
    }

    pendingFeedRestoreState = { ...snapshot };
    pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
    const applied = applyFeedViewportStateSnapshot(snapshot);
    if (!applied) return false;
    scheduleFeedViewportRestoreStabilization(snapshot);
    if (isFeedViewportRestoreSatisfied(snapshot)) {
      if (!isMobileChatViewport()) {
        pendingFeedRestoreState = null;
        pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
      }
    }
    return true;
  }

  function getUnreadAgentCount(entries) {
    const list = Array.isArray(entries) ? entries : [];
    let count = 0;
    list.forEach(function (entry) {
      if (!entry || entry.type !== "message") return;
      if (entry.role !== "agent") return;
      const status = String(entry.deliveryStatus || "").toLowerCase();
      if (entry.read === true || entry.readAt || status === "read") return;
      count += 1;
    });
    return count;
  }

  function renderUnreadBadge(entries) {
    const badge = ensureUnreadBadge();
    if (!badge) return;

    const localUnreadCount = getUnreadAgentCount(entries);
    const isSupportOpen = isSupportChatOpen();
    if (isSupportOpen) {
      unreadServerTotal = localUnreadCount;
      unreadStatePrimed = true;
    }
    const serverUnreadCount = Math.max(0, Number(unreadServerTotal || 0));
    const supportUnreadCount = unreadStatePrimed ? serverUnreadCount : localUnreadCount;
    const displayCount = Math.max(0, supportUnreadCount) + Math.max(0, importantMessagesUnreadCount);
    const badges = getChatUnreadBadges();
    const buttons = getChatOpenButtons();
    importantMessagesUnreadDot.classList.toggle("hidden", importantMessagesUnreadCount <= 0);
    supportChatUnreadDot.classList.toggle("hidden", supportUnreadCount <= 0);

    if (displayCount <= 0) {
      badges.forEach(function (item) {
        item.textContent = "";
        item.removeAttribute("aria-label");
        item.classList.add("hidden");
      });
      buttons.forEach(function (button) {
        button.removeAttribute("data-unread-count");
      });
      return;
    }

    const value = displayCount > 99 ? "99+" : String(displayCount);
    badges.forEach(function (item) {
      item.textContent = !isAdminClientChatMode && item.id === "shopCompanyChatUnreadBadge" ? "" : value;
      item.setAttribute("aria-label", "Непрочитанных сообщений: " + value);
      item.classList.remove("hidden");
    });
    buttons.forEach(function (button) {
      button.setAttribute("data-unread-count", value);
    });
  }

  function syncOpenButtonActiveState() {
    const isOpen = overlay.classList.contains("is-open");
    getChatOpenButtons().forEach(function (button) {
      button.classList.toggle("is-active", isOpen);
      button.setAttribute("aria-expanded", isOpen ? "true" : "false");
    });
    const mobileNav = mobileOpenBtn ? mobileOpenBtn.closest(".shop-nav") : null;
    if (!mobileNav) return;
    if (isOpen) {
      if (!previousMobileNavButton || !previousMobileNavButton.isConnected) {
        previousMobileNavButton = mobileNav.querySelector(".shop-nav-btn.is-active:not(#shopCompanyChatOpenBtn)");
      }
      mobileNav.querySelectorAll(".shop-nav-btn").forEach(function (button) {
        const active = button === mobileOpenBtn;
        button.classList.toggle("is-active", active);
        if (active) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      return;
    }
    mobileOpenBtn.classList.remove("is-active");
    mobileOpenBtn.removeAttribute("aria-current");
    const activeOther = mobileNav.querySelector(".shop-nav-btn.is-active:not(#shopCompanyChatOpenBtn)");
    if (!activeOther && previousMobileNavButton && previousMobileNavButton.isConnected) {
      previousMobileNavButton.classList.add("is-active");
      previousMobileNavButton.setAttribute("aria-current", "page");
    }
    previousMobileNavButton = null;
  }

  function isChatTabActiveForRead() {
    if (typeof document === "undefined") return true;
    if (document.visibilityState && document.visibilityState !== "visible") return false;
    return true;
  }

  function isTabForegroundActive() {
    if (!isChatTabActiveForRead()) return false;
    if (typeof document.hasFocus === "function" && !document.hasFocus()) return false;
    return true;
  }

  function ensureMessageAlertAudioContext() {
    if (messageAlertAudioCtx) return messageAlertAudioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      messageAlertAudioCtx = new Ctx();
    } catch {
      messageAlertAudioCtx = null;
    }
    return messageAlertAudioCtx;
  }

  function getTenantMessageSoundUrl() {
    try {
      const raw = localStorage.getItem("tenant");
      if (!raw) return "";
      const tenant = JSON.parse(raw);
      const url = String(tenant && tenant.sound_new_message_url || "").trim();
      return url || "";
    } catch {
      return "";
    }
  }

  function requestMessageAlertNotificationPermission() {
    if (!("Notification" in window)) return Promise.resolve("unsupported");
    if (Notification.permission !== "default") {
      return Promise.resolve(String(Notification.permission || "default"));
    }
    try {
      const result = Notification.requestPermission();
      if (result && typeof result.then === "function") {
        return result
          .then(function (permission) {
            return String(permission || Notification.permission || "default");
          })
          .catch(function () {
            return String(Notification.permission || "default");
          });
      }
    } catch {}
    return Promise.resolve(String(Notification.permission || "default"));
  }

  function notificationPromptLocalDay() {
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  }

  function shouldOfferNotificationPermissionPrompt() {
    if (notificationPermissionPromptOpen || notificationPromptLeaving || document.visibilityState !== 'visible') return false;
    if (!isWebPushSupported() || !isWebPushSecureContext() || !('Notification' in window)) return false;
    try {
      const declined = localStorage.getItem(webPushPermissionPromptStorageKey);
      if (declined === notificationPromptLocalDay()) return false;
      if (declined === '1') localStorage.removeItem(webPushPermissionPromptStorageKey);
    } catch {}
    return Notification.permission === 'default';
  }

  function maybeShowNotificationPermissionPrompt(context) {
    if (!['chat-close', 'chat-wait', 'order-view', 'order-close'].includes(context)) return false;
    const orderHost = context === 'order-view' && notificationOrderWait?.visible()
      ? notificationOrderWait.host?.() : null;
    if (!shouldOfferNotificationPermissionPrompt() || !window.AppModal?.confirm
        || (window.AppModal.isOpen?.() && !orderHost)) return false;
    if (isSupportChatOpen() && context !== 'chat-wait') return false;
    if (document.querySelector('.app-modal-confirmation') || pendingDeleteConfirm
        || (attachPreviewOverlay && !attachPreviewOverlay.classList.contains('hidden'))
        || (imageViewerOverlay && !imageViewerOverlay.classList.contains('hidden'))) return false;
    const chatContext = context.startsWith('chat-');
    notificationPermissionPromptOpen = true;
    notificationCreatedOrderId = 0;
    if (notificationChatWait) { notificationChatWait.offered = true; notificationChatWait.offeredDay = notificationPromptLocalDay(); }
    pauseNotificationChatWait();
    clearTimeout(notificationPromptTimer);
    notificationPromptTimer = 0;
    clearNotificationOrderWait();
    window.AppModal.confirm({
      host: isSupportChatOpen() ? modal : orderHost,
      title: chatContext ? 'Не пропустите ответ на сообщение' : 'Следите за статусом заказа',
      cancelText: 'Не сейчас', saveText: 'Уведомлять', actionsLayout: 'split',
      onSave: function () { return setChatNotificationsEnabled(true, { preservePreferences: true }).then(function () { return true; }); },
      onCancel: function () {
        try { localStorage.setItem(webPushPermissionPromptStorageKey, notificationPromptLocalDay()); } catch {}
      },
    }).finally(function () { notificationPermissionPromptOpen = false; });
    return true;
  }

  function scheduleNotificationPermissionPrompt(context) {
    clearTimeout(notificationPromptTimer);
    notificationPromptTimer = window.setTimeout(function () {
      notificationPromptTimer = 0;
      if (context === 'chat-close' && (!notificationChatWait || notificationChatWait.clientId !== getActiveChatClientId() || (notificationChatWait.offered && notificationChatWait.offeredDay === notificationPromptLocalDay()) || notificationChatHasReply(notificationChatWait.message))) return;
      if (context === 'order-view' && (!notificationOrderWait || !notificationOrderWait.visible())) return;
      if (context === 'chat-wait' && (!notificationChatWait || notificationChatWait.clientId !== getActiveChatClientId() || notificationChatWait.offered || !isSupportChatOpen() || notificationRealTypingUntil > Date.now() || notificationChatHasReply(notificationChatWait.message))) return;
      maybeShowNotificationPermissionPrompt(context);
    }, 0);
  }

  function notificationChatHasReply(message, entries = liveEntries) {
    const index = entries.findIndex(entry => String(entry.id) === String(message.id));
    return entries.some(function (entry, i) {
      return entry.type === 'message' && entry.role === 'agent' && !isAssistantMessageId(entry.id)
        && (index >= 0 ? i > index : compareIsoDates(String(entry.createdAt || ''), String(message.createdAt || '')) >= 0);
    });
  }

  function pauseNotificationChatWait() {
    clearTimeout(notificationChatTimer);
    notificationChatTimer = 0;
    if (notificationChatWait?.runningSince) {
      notificationChatWait.remaining = Math.max(0, notificationChatWait.remaining - (Date.now() - notificationChatWait.runningSince));
      notificationChatWait.runningSince = 0;
    }
  }

  function updateNotificationChatWait() {
    pauseNotificationChatWait();
    const wait = notificationChatWait;
    if (!wait) return;
    if (wait.clientId !== getActiveChatClientId() || notificationChatHasReply(wait.message)) { notificationChatWait = null; return; }
    if (wait.offered || !shouldOfferNotificationPermissionPrompt() || !isSupportChatOpen()) return;
    const typingDelay = notificationRealTypingUntil - Date.now();
    if (typingDelay > 0) {
      notificationChatTimer = window.setTimeout(updateNotificationChatWait, typingDelay);
      return;
    }
    wait.runningSince = Date.now();
    notificationChatTimer = window.setTimeout(function () {
      pauseNotificationChatWait();
      scheduleNotificationPermissionPrompt('chat-wait');
    }, wait.remaining);
  }

  function beginNotificationChatWait(message) {
    if (notificationChatWait?.offered && notificationChatWait.offeredDay !== notificationPromptLocalDay()) { notificationChatWait.offered = false; notificationChatWait.remaining = 30000; }
    updateNotificationChatWait();
    if (notificationChatHasReply(message)) return;
    if (!notificationChatWait) notificationChatWait = { message, clientId: getActiveChatClientId(), remaining: 30000, runningSince: 0, offered: false };
    updateNotificationChatWait();
  }

  function clearNotificationOrderWait() {
    clearTimeout(notificationOrderTimer);
    notificationOrderTimer = 0;
    notificationOrderWait = null;
  }

  function notificationOrderDetailsShown(orderId, visible, host) {
    if (Number(orderId) !== notificationCreatedOrderId || notificationOrderWait) return;
    if (notificationPromptLeaving || !visible()) return;
    notificationOrderWait = { id: Number(orderId), visible, host };
    resumeNotificationOrderWait();
  }

  function resumeNotificationOrderWait() {
    if (!notificationOrderWait || notificationOrderTimer || document.visibilityState !== 'visible') return;
    notificationOrderTimer = window.setTimeout(function () {
      notificationOrderTimer = 0;
      const wait = notificationOrderWait;
      if (wait && wait.visible()) scheduleNotificationPermissionPrompt('order-view');
    }, 3000);
  }

  function notificationOrderDetailsClosed(orderId) {
    if (!notificationOrderWait || (orderId && Number(orderId) !== notificationOrderWait.id)) return;
    clearNotificationOrderWait();
    notificationCreatedOrderId = 0;
    scheduleNotificationPermissionPrompt('order-close');
  }

  function suppressIncomingAlertsFor(ms) {
    const durationMs = Math.max(0, Number(ms || 0));
    if (!durationMs) return;
    const until = Date.now() + durationMs;
    if (until > suppressIncomingAlertsUntil) {
      suppressIncomingAlertsUntil = until;
    }
  }

  function shouldSuppressIncomingAlertsNow() {
    return Date.now() < suppressIncomingAlertsUntil;
  }

  function unlockMessageAlertsOnce(event) {
    if (!event.isTrusted || navigator.userActivation?.isActive === false) return;
    if (messageAlertUnlockAttempted) return;
    for (const type of ["click", "pointerup", "keydown"]) {
      document.removeEventListener(type, unlockMessageAlertsOnce, true);
    }
    messageAlertUnlockAttempted = true;

    // Preload tenant sound asset without playback to avoid false "incoming" dings on first tap.
    const soundUrl = getTenantMessageSoundUrl();
    if (soundUrl) {
      try {
        const audio = new Audio(soundUrl);
        audio.preload = "auto";
        audio.load();
      } catch {}
    }
    const ctx = ensureMessageAlertAudioContext();
    if (ctx) {
      if (ctx.state === "running") {
        messageAlertAudioUnlocked = true;
      } else {
        ctx.resume()
          .then(function () { messageAlertAudioUnlocked = true; })
          .catch(function () {});
      }
    }
  }

  function playFallbackMessageAlertTone() {
    if (!messageAlertAudioUnlocked) return;
    const ctx = ensureMessageAlertAudioContext();
    if (!ctx) return;
    if (ctx.state !== "running") return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(920, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.07, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.16);
    } catch {}
  }

  function playMessageAlertSound() {
    if (!isChatNotificationAlertsEnabled()) return;
    const soundUrl = getTenantMessageSoundUrl();
    if (soundUrl) {
      try {
        const audio = new Audio(soundUrl);
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(function () {
            playFallbackMessageAlertTone();
          });
        }
        return;
      } catch {}
    }
    playFallbackMessageAlertTone();
  }

  function playOutgoingMessageSendTone() {
    if (!messageAlertAudioUnlocked && navigator.userActivation?.isActive === false) return;
    const ctx = ensureMessageAlertAudioContext();
    if (!ctx) return;

    const scheduleTone = function () {
      try {
        const startAt = ctx.currentTime + 0.002;
        const master = ctx.createGain();
        master.gain.setValueAtTime(0.0001, startAt);
        master.gain.exponentialRampToValueAtTime(0.095, startAt + 0.012);
        master.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.17);
        master.connect(ctx.destination);

        const oscA = ctx.createOscillator();
        const gainA = ctx.createGain();
        oscA.type = "triangle";
        oscA.frequency.setValueAtTime(1320, startAt);
        oscA.frequency.exponentialRampToValueAtTime(1680, startAt + 0.08);
        gainA.gain.setValueAtTime(1, startAt);
        gainA.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.11);
        oscA.connect(gainA);
        gainA.connect(master);
        oscA.start(startAt);
        oscA.stop(startAt + 0.12);

        const oscB = ctx.createOscillator();
        const gainB = ctx.createGain();
        oscB.type = "sine";
        oscB.frequency.setValueAtTime(1760, startAt + 0.05);
        oscB.frequency.exponentialRampToValueAtTime(1480, startAt + 0.145);
        gainB.gain.setValueAtTime(0.0001, startAt + 0.045);
        gainB.gain.exponentialRampToValueAtTime(0.85, startAt + 0.072);
        gainB.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.17);
        oscB.connect(gainB);
        gainB.connect(master);
        oscB.start(startAt + 0.045);
        oscB.stop(startAt + 0.18);
      } catch {}
    };

    try {
      if (ctx.state === "running") {
        messageAlertAudioUnlocked = true;
        scheduleTone();
        return;
      }
      const resumePromise = ctx.resume();
      if (resumePromise && typeof resumePromise.then === "function") {
        resumePromise
          .then(function () {
            messageAlertAudioUnlocked = true;
            scheduleTone();
          })
          .catch(function () {});
      }
    } catch {}
  }

  function showIncomingMessageBrowserNotification(title, body) {
    if (!isChatNotificationAlertsEnabled()) return;
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    try {
      const n = new Notification(String(title || "\u041d\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435"), {
        body: String(body || "\u041e\u0442\u043a\u0440\u043e\u0439\u0442\u0435 \u0447\u0430\u0442, \u0447\u0442\u043e\u0431\u044b \u043e\u0442\u0432\u0435\u0442\u0438\u0442\u044c."),
        silent: false,
      });
      n.onclick = function () {
        window.focus();
        n.close();
      };
    } catch {}
  }

  function shouldSuppressLocalBrowserNotification() {
    if (!isChatNotificationAlertsEnabled()) return true;
    if (!isWebPushSupported() || !isWebPushSecureContext()) return false;
    if (Notification.permission !== "granted") return false;
    if (String(webPushSyncedFingerprint || "").trim()) return true;
    if (String(webPushSubscriptionVapidKey || "").trim()) return true;
    return webPushSyncInFlight === true;
  }

  function maybeNotifyIncomingAgentMessage(entry) {
    if (shouldSuppressIncomingAlertsNow()) return;
    const isOpen = isSupportChatOpen();
    const tabVisible = isChatTabActiveForRead();
    const tabFocused = typeof document.hasFocus !== "function" || document.hasFocus();
    const tabActive = tabVisible && tabFocused;
    const keepBottom = isOpen ? shouldKeepFeedPinnedToBottom() : false;
    const isMessageVisibleNow = isOpen && tabActive && keepBottom;
    if (isMessageVisibleNow) return;

    const now = Date.now();
    if (now - messageAlertLastAt < CHAT_MESSAGE_ALERT_COOLDOWN_MS) return;
    messageAlertLastAt = now;

    playMessageAlertSound();
    if (!tabActive || !isOpen) {
      if (shouldSuppressLocalBrowserNotification()) return;
      showIncomingMessageBrowserNotification(
        getCompanyAuthorName(),
        getEntryPreviewText(entry) || "\u041e\u0442\u043a\u0440\u043e\u0439\u0442\u0435 \u0447\u0430\u0442, \u0447\u0442\u043e\u0431\u044b \u043e\u0442\u0432\u0435\u0442\u0438\u0442\u044c."
      );
    }
  }

  function initMessageAlerts() {
    for (const type of ["click", "pointerup", "keydown"]) {
      document.addEventListener(type, unlockMessageAlertsOnce, { passive: true, capture: true });
    }
  }

  function isWebPushSupported() {
    if (typeof window === "undefined") return false;
    if (!("serviceWorker" in navigator)) return false;
    if (!("PushManager" in window)) return false;
    if (!("Notification" in window)) return false;
    return true;
  }

  function isWebPushSecureContext() {
    if (window.isSecureContext === true) return true;
    const host = String(window.location && window.location.hostname || "").toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost")) return true;
    if (host === "127.0.0.1" || host === "[::1]") return true;
    if (/^127(?:\.\d{1,3}){3}$/.test(host)) return true;
    return false;
  }

  function webPushArrayBufferToBase64(raw) {
    if (!raw) return "";
    try {
      const bytes = new Uint8Array(raw);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      return window.btoa(binary);
    } catch {
      return "";
    }
  }

  function webPushUrlBase64ToUint8Array(base64String) {
    const value = String(base64String || "").trim();
    if (!value) return new Uint8Array();
    const padding = "=".repeat((4 - (value.length % 4)) % 4);
    const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
    const binary = window.atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  function normalizeWebPushSubscriptionForApi(subscription) {
    if (!subscription) return null;
    const source = typeof subscription.toJSON === "function"
      ? subscription.toJSON()
      : subscription;
    const endpoint = String(source && source.endpoint || "").trim();
    if (!endpoint) return null;

    let p256dh = "";
    let auth = "";
    if (source && source.keys && typeof source.keys === "object") {
      p256dh = String(source.keys.p256dh || "").trim();
      auth = String(source.keys.auth || "").trim();
    }

    if ((!p256dh || !auth) && typeof subscription.getKey === "function") {
      p256dh = p256dh || webPushArrayBufferToBase64(subscription.getKey("p256dh"));
      auth = auth || webPushArrayBufferToBase64(subscription.getKey("auth"));
    }

    if (!p256dh || !auth) return null;
    return {
      endpoint: endpoint,
      keys: {
        p256dh: p256dh,
        auth: auth,
      },
    };
  }

  function buildWebPushSubscriptionFingerprint(clientId, normalizedSubscription) {
    const payload = normalizedSubscription && typeof normalizedSubscription === "object"
      ? normalizedSubscription
      : {};
    const endpoint = String(payload.endpoint || "").trim();
    const keys = payload.keys && typeof payload.keys === "object" ? payload.keys : {};
    const p256dh = String(keys.p256dh || "");
    const auth = String(keys.auth || "");
    const safeClientId = String(clientId || "").trim();
    return [safeClientId, String(getActiveStoreId()), endpoint, p256dh, auth].join("|");
  }

  async function getWebPushServiceWorkerRegistration() {
    if (!isWebPushSupported()) return null;
    try {
      const byScope = await navigator.serviceWorker.getRegistration("/");
      if (byScope && byScope.active) return byScope;
      if (byScope) {
        try {
          const ready = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise(function (resolve) { window.setTimeout(function () { resolve(null); }, 2400); }),
          ]);
          return ready || byScope;
        } catch {
          return byScope;
        }
      }
    } catch {}
    try {
      const fallback = await navigator.serviceWorker.getRegistration();
      if (fallback && fallback.active) return fallback;
      if (fallback) return fallback;
    } catch {}
    try {
      const registered = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      if (registered && registered.active) return registered;
      try {
        const ready = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise(function (resolve) { window.setTimeout(function () { resolve(null); }, 2600); }),
        ]);
        return ready || registered || null;
      } catch {
        return registered || null;
      }
    } catch {}
    return null;
  }

  async function fetchWebPushPublicKey(options) {
    const opts = options || {};
    if (!opts.forceRefresh && webPushPublicKeyFetched) {
      return webPushPublicKeyCache;
    }
    const json = await chatApiJson(CHAT_TEMP_API_BASE + "/push/public-key");
    const data = json && json.data ? json.data : {};
    const enabled = data.enabled === true;
    const key = enabled ? String(data.public_key || "").trim() : "";
    webPushPublicKeyFetched = true;
    webPushPublicKeyCache = key;
    return webPushPublicKeyCache;
  }

  async function remoteUnsubscribeWebPushByEndpoint(endpoint) {
    const safeEndpoint = String(endpoint || "").trim();
    if (!safeEndpoint) return;
    await chatApiJson(CHAT_TEMP_API_BASE + "/push/unsubscribe", {
      method: "POST",
      body: {
        endpoint: safeEndpoint,
      },
    }).catch(function () {});
  }

  async function unsubscribeWebPushNotifications() {
    if (webPushSyncTimer) {
      window.clearTimeout(webPushSyncTimer);
      webPushSyncTimer = 0;
    }
    webPushSyncRequestedWithPermission = false;
    webPushSyncForceRequested = false;
    webPushSyncQueuedClientId = "";

    const registration = await getWebPushServiceWorkerRegistration();
    const subscription = registration && registration.pushManager
      ? await registration.pushManager.getSubscription().catch(function () { return null; })
      : null;
    const endpoint = String(subscription && subscription.endpoint || "");
    if (endpoint) {
      await remoteUnsubscribeWebPushByEndpoint(endpoint);
      try { await subscription.unsubscribe(); } catch {}
    }
    webPushSyncedFingerprint = "";
    webPushSubscriptionVapidKey = "";
    try { localStorage.removeItem(webPushVapidStorageKey); } catch {}
  }

  function queueWebPushSubscriptionSync(options) {
    const opts = options || {};
    if (!isChatNotificationsEnabled()) return;
    if (opts.requestPermission === true) webPushSyncRequestedWithPermission = true;
    if (opts.force === true) webPushSyncForceRequested = true;
    const nextClientId = String(opts.clientId || "");
    if (nextClientId) webPushSyncQueuedClientId = nextClientId;

    if (webPushSyncTimer) {
      window.clearTimeout(webPushSyncTimer);
      webPushSyncTimer = 0;
    }
    const delay = opts.immediate === true ? 0 : CHAT_PUSH_SYNC_DEBOUNCE_MS;
    webPushSyncTimer = window.setTimeout(function () {
      webPushSyncTimer = 0;
      const runOptions = {
        requestPermission: webPushSyncRequestedWithPermission === true,
        force: webPushSyncForceRequested === true,
        clientId: String(webPushSyncQueuedClientId || ""),
      };
      webPushSyncRequestedWithPermission = false;
      webPushSyncForceRequested = false;
      webPushSyncQueuedClientId = "";
      syncWebPushSubscription(runOptions).catch(function () {});
    }, delay);
  }

  async function syncWebPushSubscription(options) {
    const opts = options || {};
    if (!isChatNotificationsEnabled()) return;
    const requestClientId = String(opts.clientId || getActiveChatClientId() || "").trim();
    if (!requestClientId) {
      webPushSyncedFingerprint = "";
      return;
    }

    if (!isWebPushSupported()) return;
    if (!isWebPushSecureContext()) return;
    if (webPushSyncInFlight) {
      queueWebPushSubscriptionSync(opts);
      return;
    }

    webPushSyncInFlight = true;
    try {
      const registration = await getWebPushServiceWorkerRegistration();
      if (!registration || !registration.pushManager) return;

      const publicKey = await fetchWebPushPublicKey();
      if (!publicKey) {
        webPushSyncedFingerprint = "";
        webPushSubscriptionVapidKey = "";
        try { localStorage.removeItem(webPushVapidStorageKey); } catch {}
        return;
      }

      let permission = String(Notification.permission || "default");
      if (permission === "default" && opts.requestPermission === true) {
        try {
          permission = String(await Notification.requestPermission());
        } catch {
          permission = String(Notification.permission || "default");
        }
      }

      let subscription = await registration.pushManager.getSubscription().catch(function () { return null; });

      if (!isChatNotificationsEnabled()) {
        await unsubscribeWebPushNotifications();
        return;
      }

      if (permission !== "granted") {
        const staleEndpoint = String(subscription && subscription.endpoint || "");
        if (staleEndpoint) {
          await remoteUnsubscribeWebPushByEndpoint(staleEndpoint);
        }
        webPushSyncedFingerprint = "";
        return;
      }

      const applicationServerKey = webPushUrlBase64ToUint8Array(publicKey);
      const boundKey = subscription?.options?.applicationServerKey;
      const matchesKey = boundKey
        ? boundKey.byteLength === applicationServerKey.byteLength &&
          new Uint8Array(boundKey).every((byte, index) => byte === applicationServerKey[index])
        : webPushSubscriptionVapidKey === publicKey;
      if (subscription && !matchesKey) {
        const staleEndpoint = String(subscription.endpoint || "");
        try { await subscription.unsubscribe(); } catch {}
        if (staleEndpoint) {
          await remoteUnsubscribeWebPushByEndpoint(staleEndpoint);
        }
        subscription = null;
        webPushSyncedFingerprint = "";
      }

      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
      }

      if (!isChatNotificationsEnabled()) {
        await unsubscribeWebPushNotifications();
        return;
      }

      const normalizedSubscription = normalizeWebPushSubscriptionForApi(subscription);
      if (!normalizedSubscription) return;

      const fingerprint = buildWebPushSubscriptionFingerprint(requestClientId, normalizedSubscription);
      if (!opts.force && fingerprint === webPushSyncedFingerprint) {
        webPushSubscriptionVapidKey = publicKey;
        try { localStorage.setItem(webPushVapidStorageKey, publicKey); } catch {}
        return;
      }

      await chatApiJson(CHAT_TEMP_API_BASE + "/push/subscribe", {
        method: "POST",
        body: {
          client_id: Number(requestClientId),
          subscription: normalizedSubscription,
        },
      });
      webPushSyncedFingerprint = fingerprint;
      webPushSubscriptionVapidKey = publicKey;
      try { localStorage.setItem(webPushVapidStorageKey, publicKey); } catch {}
    } catch {
      // noop
    } finally {
      webPushSyncInFlight = false;
    }
  }

  function shouldMarkAgentMessagesRead(options) {
    const opts = options || {};
    if (opts.force === true) return true;
    return isSupportChatOpen() && isChatTabActiveForRead();
  }

  function isAgentEntryRead(entry) {
    const rawStatus = String(entry && entry.deliveryStatus || "").toLowerCase();
    return !!(entry && (entry.read === true || entry.readAt || rawStatus === "read"));
  }

  function collectUnreadAgentMessageIds(entries) {
    return (Array.isArray(entries) ? entries : [])
      .filter(function (entry) {
        return entry && entry.role === "agent" && !isAgentEntryRead(entry);
      })
      .map(function (entry) { return String(entry && entry.id || "").trim(); })
      .filter(Boolean);
  }

  function collectVisibleUnreadAgentMessageIds(entries) {
    if (!feed || !thread) return [];
    const unreadIds = new Set(collectUnreadAgentMessageIds(entries));
    if (!unreadIds.size) return [];

    const feedRect = feed.getBoundingClientRect();
    const topEdge = feedRect.top + 6;
    const bottomEdge = feedRect.bottom - 6;
    if (bottomEdge <= topEdge) return [];

    const visibleIds = [];
    thread.querySelectorAll(".shop-company-chat-row[data-message-id]").forEach(function (row) {
      const id = String(row.getAttribute("data-message-id") || "").trim();
      if (!id || !unreadIds.has(id)) return;
      const rect = row.getBoundingClientRect();
      const isVisible = rect.bottom > topEdge && rect.top < bottomEdge;
      if (!isVisible) return;
      unreadIds.delete(id);
      visibleIds.push(id);
    });

    return visibleIds;
  }

  function applyReadReceiptsToAgentEntries(entries, options) {
    const list = Array.isArray(entries) ? entries : [];
    const opts = options || {};
    const shouldMarkRead = shouldMarkAgentMessagesRead(opts);
    const targetReadIds = opts.force === true
      ? null
      : new Set(
          (Array.isArray(opts.messageIds) ? opts.messageIds : [])
            .map(function (id) { return String(id || "").trim(); })
            .filter(Boolean)
        );
    const nowIso = new Date().toISOString();
    let changed = false;
    const readIds = [];

    list.forEach(function (entry) {
      if (!entry || entry.role !== "agent") return;

      const rawStatus = String(entry.deliveryStatus || "").toLowerCase();
      const isRead = isAgentEntryRead(entry);
      const isDelivered = !!entry.deliveredAt || rawStatus === "delivered" || isRead;
      const messageId = String(entry.id || "").trim();

      if (!isDelivered) {
        entry.deliveryStatus = "delivered";
        entry.deliveredAt = entry.deliveredAt || nowIso;
        changed = true;
      }

      if (!shouldMarkRead) return;
      if (opts.force !== true && (!messageId || !targetReadIds || !targetReadIds.has(messageId))) return;

      if (!isRead) {
        entry.read = true;
        entry.deliveryStatus = "read";
        entry.deliveredAt = entry.deliveredAt || nowIso;
        entry.readAt = entry.readAt || nowIso;
        if (messageId) readIds.push(messageId);
        changed = true;
        return;
      }

      if (rawStatus !== "read") {
        entry.deliveryStatus = "read";
        if (!entry.readAt) entry.readAt = nowIso;
        changed = true;
      }
    });

    return { changed, readIds };
  }

  function scheduleVisibleChatReadSync(options) {
    const opts = options || {};
    if (opts.force === true) visibleReadSyncForce = true;
    if (opts.flushRemote === true) visibleReadSyncFlushRemote = true;
    if (visibleReadSyncRaf) return;
    visibleReadSyncRaf = requestAnimationFrame(function () {
      const force = visibleReadSyncForce;
      const flushRemote = visibleReadSyncFlushRemote;
      visibleReadSyncRaf = 0;
      visibleReadSyncForce = false;
      visibleReadSyncFlushRemote = false;
      syncVisibleChatReadState({
        force: force,
        flushRemote: flushRemote,
        preserveViewport: true,
      });
    });
  }

  function getTenantId() {
    const meta = document.querySelector('meta[name="tenant_id"]');
    if (meta && meta.content) {
      const n = Number(meta.content);
      if (Number.isFinite(n) && n > 0) return n;
    }
    try {
      const raw = localStorage.getItem("tenant");
      if (raw) {
        const tenant = JSON.parse(raw);
        const id = Number(tenant && tenant.id);
        if (Number.isFinite(id) && id > 0) return Math.trunc(id);
      }
    } catch {}
    return 1;
  }

  function getActiveStoreId() {
    const n = Number(localStorage.getItem("activeStoreId") || "1");
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  const tenantId = getTenantId();
  const customerTokenKey = "shop_customer_token_t" + tenantId;
  const customerCacheKey = "shop_customer_cache_t" + tenantId;
  let chatIdentity = null;
  const privateChatImages = new Map();
  let chatIdentityRequest = null;
  let chatIdentityGeneration = 0;

  const webPushVapidStorageKey = "shop_company_chat_push_vapid_t" + tenantId;
  const chatNotificationsStorageKey = "shop_company_chat_notifications_enabled_t" + tenantId;
  const webPushPermissionPromptStorageKey = "shop_push_permission_prompted_t" + tenantId;
  function isChatNotificationsEnabled() {
    try {
      if (localStorage.getItem(chatNotificationsStorageKey) !== "1") return false;
      return "Notification" in window && String(Notification.permission || "default") === "granted";
    } catch {
      return false;
    }
  }

  async function setChatNotificationsEnabled(enabled, options = {}) {
    const nextEnabled = enabled === true;
    if (!nextEnabled) {
      try { localStorage.setItem(chatNotificationsStorageKey, "0"); } catch {}
      await unsubscribeWebPushNotifications();
      window.invalidateShopSubscriptionInterestCache?.();
      return false;
    }

    if (!isWebPushSupported() || !isWebPushSecureContext()) {
      if (options.preservePreferences) return false;
      try { localStorage.setItem(chatNotificationsStorageKey, "0"); } catch {}
      await unsubscribeWebPushNotifications();
      return false;
    }

    const permission = await requestMessageAlertNotificationPermission();
    const allowed = permission === "granted";
    if (!allowed && options.preservePreferences) return false;
    try { localStorage.setItem(chatNotificationsStorageKey, allowed ? "1" : "0"); } catch {}
    if (!allowed) {
      await unsubscribeWebPushNotifications();
      return false;
    }
    queueWebPushSubscriptionSync({
      clientId: getActiveChatClientId(),
      force: true,
      immediate: true,
    });
    return true;
  }
  let pendingPushChatOpenRequest = null;
  let pendingPushMessageFocus = null;
  let pendingPushMessageFocusRetryTimer = 0;

  function getTenantFromLocalStorage() {
    try {
      const raw = localStorage.getItem("tenant");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function createChatDisabledAbortError() {
    const disabledErr = new Error("CHAT_DISABLED");
    disabledErr.name = "AbortError";
    return disabledErr;
  }

  function canUseAttachmentDraftStorage() {
    return typeof window !== "undefined" && !!window.indexedDB;
  }

  function openAttachmentDraftDb() {
    if (!canUseAttachmentDraftStorage()) return Promise.resolve(null);
    if (attachmentDraftDbPromise) return attachmentDraftDbPromise;

    attachmentDraftDbPromise = new Promise(function (resolve, reject) {
      try {
        const request = window.indexedDB.open(
          CHAT_ATTACHMENT_DRAFT_DB_NAME,
          CHAT_ATTACHMENT_DRAFT_DB_VERSION
        );
        request.onupgradeneeded = function () {
          const db = request.result;
          if (!db.objectStoreNames.contains(CHAT_ATTACHMENT_DRAFT_STORE)) {
            db.createObjectStore(CHAT_ATTACHMENT_DRAFT_STORE, { keyPath: "key" });
          }
        };
        request.onsuccess = function () {
          const db = request.result;
          db.onversionchange = function () {
            try { db.close(); } catch {}
            attachmentDraftDbPromise = null;
          };
          resolve(db);
        };
        request.onerror = function () {
          attachmentDraftDbPromise = null;
          reject(request.error || new Error("ATTACHMENT_DRAFT_DB_OPEN_FAILED"));
        };
      } catch (err) {
        attachmentDraftDbPromise = null;
        reject(err);
      }
    }).catch(function () { return null; });

    return attachmentDraftDbPromise;
  }

  async function readAttachmentDraftRecord(key) {
    const draftKey = String(key || "").trim();
    if (!draftKey) return null;
    const db = await openAttachmentDraftDb();
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        const tx = db.transaction(CHAT_ATTACHMENT_DRAFT_STORE, "readonly");
        const store = tx.objectStore(CHAT_ATTACHMENT_DRAFT_STORE);
        const request = store.get(draftKey);
        request.onsuccess = function () {
          const result = request.result;
          resolve(result && typeof result === "object" ? result : null);
        };
        request.onerror = function () { resolve(null); };
      } catch {
        resolve(null);
      }
    });
  }

  async function writeAttachmentDraftRecord(record) {
    const payload = record && typeof record === "object" ? record : null;
    const draftKey = String(payload && payload.key || "").trim();
    if (!draftKey) return false;
    const db = await openAttachmentDraftDb();
    if (!db) return false;
    return new Promise(function (resolve) {
      try {
        const tx = db.transaction(CHAT_ATTACHMENT_DRAFT_STORE, "readwrite");
        const store = tx.objectStore(CHAT_ATTACHMENT_DRAFT_STORE);
        const request = store.put({
          key: draftKey,
          updatedAt: Number(payload.updatedAt || Date.now()),
          caption: String(payload.caption || ""),
          files: Array.isArray(payload.files) ? payload.files : [],
        });
        request.onsuccess = function () { resolve(true); };
        request.onerror = function () { resolve(false); };
      } catch {
        resolve(false);
      }
    });
  }

  async function deleteAttachmentDraftRecord(key) {
    const draftKey = String(key || "").trim();
    if (!draftKey) return false;
    const db = await openAttachmentDraftDb();
    if (!db) return false;
    return new Promise(function (resolve) {
      try {
        const tx = db.transaction(CHAT_ATTACHMENT_DRAFT_STORE, "readwrite");
        const store = tx.objectStore(CHAT_ATTACHMENT_DRAFT_STORE);
        const request = store.delete(draftKey);
        request.onsuccess = function () { resolve(true); };
        request.onerror = function () { resolve(false); };
      } catch {
        resolve(false);
      }
    });
  }

  function normalizeStoredAttachmentDraftFile(file, fallbackIndex) {
    if (typeof File !== "undefined" && file instanceof File) return file;
    if (typeof File === "undefined" || !(file instanceof Blob)) return null;
    const fileName = "chat-image-" + String(Math.max(1, Number(fallbackIndex) + 1)) + ".bin";
    try {
      return new File([file], fileName, {
        type: String(file.type || "application/octet-stream"),
        lastModified: Date.now(),
      });
    } catch {
      return null;
    }
  }

  function buildAttachPreviewDraftKey(clientId) {
    const activeClientId = String(clientId || getActiveChatClientId() || "").trim();
    if (!tenantId || !activeClientId) return "";
    return "public:" + String(tenantId) + ":" + activeClientId;
  }

  function clearAttachPreviewDraftPersistTimer() {
    if (!attachPreviewDraftPersistTimer) return;
    window.clearTimeout(attachPreviewDraftPersistTimer);
    attachPreviewDraftPersistTimer = 0;
  }

  async function clearPersistedAttachPreviewDraft(options) {
    const opts = options || {};
    clearAttachPreviewDraftPersistTimer();
    const key = String(opts.key || buildAttachPreviewDraftKey()).trim();
    if (!key) return false;
    return deleteAttachmentDraftRecord(key);
  }

  async function persistCurrentAttachPreviewDraft() {
    clearAttachPreviewDraftPersistTimer();
    const key = buildAttachPreviewDraftKey();
    if (!key) return false;
    const files = Array.isArray(attachPreviewSourceFiles)
      ? attachPreviewSourceFiles.filter(function (file) { return file instanceof File; })
      : [];
    if (!files.length) {
      await deleteAttachmentDraftRecord(key).catch(function () {});
      return false;
    }
    return writeAttachmentDraftRecord({
      key: key,
      updatedAt: Date.now(),
      caption: String(attachPreviewCaption.value || ""),
      files: files,
    });
  }

  function schedulePersistAttachPreviewDraft(delayMs) {
    clearAttachPreviewDraftPersistTimer();
    const key = buildAttachPreviewDraftKey();
    if (!key) return;
    attachPreviewDraftPersistTimer = window.setTimeout(function () {
      attachPreviewDraftPersistTimer = 0;
      persistCurrentAttachPreviewDraft().catch(function () {});
    }, Math.max(0, Number(delayMs || 0)));
  }

  async function restorePersistedAttachPreviewDraft(clientId) {
    const key = buildAttachPreviewDraftKey(clientId);
    if (!key || chatRuntimeSettings.isEnabled === false) return false;
    if (!overlay.classList.contains("is-open")) return false;
    if (!attachPreviewOverlay.classList.contains("hidden")) return false;

    const restoreToken = ++attachPreviewDraftRestoreToken;
    const record = await readAttachmentDraftRecord(key);
    if (!record || restoreToken !== attachPreviewDraftRestoreToken) return false;
    if (!isSupportChatOpen()) return false;
    if (buildAttachPreviewDraftKey(clientId) !== key) return false;

    const files = (Array.isArray(record.files) ? record.files : [])
      .map(function (file, index) {
        return normalizeStoredAttachmentDraftFile(file, index);
      })
      .filter(function (file) { return file instanceof File; });
    if (!files.length) {
      await deleteAttachmentDraftRecord(key).catch(function () {});
      return false;
    }
    if (!isSupportChatOpen() || restoreToken !== attachPreviewDraftRestoreToken) return false;

    return openAttachPreviewFromFiles(files, {
      caption: String(record.caption || ""),
      focusCaption: true,
    });
  }

  function cloneDefaultChatQuickQuestionItems() {
    return DEFAULT_CHAT_QUICK_QUESTION_ITEMS.map(function (item) {
      return {
        id: String(item.id || ""),
        type: item.id === CHAT_QUICK_ORDER_ID ? "order" : "custom",
        question: String(item.question || ""),
        answer: String(item.answer || ""),
        enabled: item.enabled !== false,
      };
    });
  }

  function normalizeChatQuickQuestionText(value) {
    return String(value === undefined || value === null ? "" : value)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
  }

  function normalizeChatQuickQuestionAnswer(value) {
    return String(value === undefined || value === null ? "" : value)
      .replace(/\s+\n/g, "\n")
      .trim()
      .slice(0, 1200);
  }

  function normalizeChatQuickQuestionEnabled(value, fallback) {
    if (value === undefined || value === null || value === "") return fallback !== false;
    if (typeof value === "boolean") return value;
    const normalized = String(value).trim().toLowerCase();
    if (!normalized) return fallback !== false;
    if (normalized === "1" || normalized === "true" || normalized === "on" || normalized === "yes") return true;
    if (normalized === "0" || normalized === "false" || normalized === "off" || normalized === "no") return false;
    const numeric = Number(normalized);
    if (Number.isFinite(numeric)) return numeric !== 0;
    return fallback !== false;
  }

  function normalizeChatQuickQuestionId(value, index) {
    const source = String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "")
      .slice(0, 48);
    if (source && source !== CHAT_QUICK_ORDER_ID) return source;
    return "custom-" + String(index + 1);
  }

  function isOrderQuickQuestionLike(value) {
    const normalized = normalizeHotQuestionKey(value);
    if (!normalized) return false;
    return normalized.includes(HOT_QUESTION_ORDER_KEY) || normalized.includes(HOT_QUESTION_ORDER_KEY_ALT);
  }

  function normalizeChatQuickQuestionConfigList(rawValue) {
    let parsed = [];
    if (Array.isArray(rawValue)) {
      parsed = rawValue;
    } else if (typeof rawValue === "string") {
      const trimmed = rawValue.trim();
      if (!trimmed) {
        parsed = [];
      } else {
        try {
          const next = JSON.parse(trimmed);
          parsed = Array.isArray(next) ? next : [];
        } catch {
          parsed = [];
        }
      }
    } else if (rawValue && typeof rawValue === "object" && Array.isArray(rawValue.items)) {
      parsed = rawValue.items;
    }

    if (!parsed.length) return cloneDefaultChatQuickQuestionItems();

    const maxCustomItems = Math.max(0, CHAT_QUICK_QUESTIONS_MAX - 1);
    const customCandidates = [];
    let orderEnabled = true;
    let orderDefined = false;

    parsed.forEach(function (item, index) {
      if (customCandidates.length >= maxCustomItems) return;

      if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
        const question = normalizeChatQuickQuestionText(item);
        if (!question) return;
        if (index === 0 && isOrderQuickQuestionLike(question)) {
          orderDefined = true;
          orderEnabled = true;
          return;
        }
        customCandidates.push({
          id: "",
          question: question,
          answer: "",
          enabled: true,
        });
        return;
      }

      if (!item || typeof item !== "object") return;
      const source = item;
      const question = normalizeChatQuickQuestionText(
        source.question ?? source.label ?? source.title ?? source.text ?? ""
      );
      const rawId = String(source.id ?? source.key ?? source.code ?? "").trim();
      const rawType = String(source.type ?? "").trim().toLowerCase();
      const isOrder = (
        rawId === CHAT_QUICK_ORDER_ID
        || rawType === CHAT_QUICK_ORDER_ID
        || normalizeChatQuickQuestionEnabled(source.is_order, false)
        || (index === 0 && isOrderQuickQuestionLike(question))
      );

      if (isOrder) {
        orderDefined = true;
        orderEnabled = normalizeChatQuickQuestionEnabled(
          source.enabled ?? source.is_enabled ?? source.active,
          true
        );
        return;
      }

      if (!question) return;
      let answer = normalizeChatQuickQuestionAnswer(
        source.answer ?? source.reply ?? source.response ?? source.message ?? ""
      );
      customCandidates.push({
        id: rawId,
        question: question,
        answer: answer,
        enabled: normalizeChatQuickQuestionEnabled(
          source.enabled ?? source.is_enabled ?? source.active,
          true
        ),
      });
    });

    const usedIds = new Set([CHAT_QUICK_ORDER_ID]);
    const customItems = [];
    customCandidates.slice(0, maxCustomItems).forEach(function (item, index) {
      let id = normalizeChatQuickQuestionId(item.id, index);
      if (usedIds.has(id)) {
        let seq = index + 1;
        while (usedIds.has("custom-" + String(seq))) seq += 1;
        id = "custom-" + String(seq);
      }
      usedIds.add(id);
      customItems.push({
        id: id,
        type: "custom",
        question: normalizeChatQuickQuestionText(item.question),
        answer: normalizeChatQuickQuestionAnswer(item.answer),
        enabled: item.enabled !== false,
      });
    });

    return [
      {
        id: CHAT_QUICK_ORDER_ID,
        type: "order",
        question: CHAT_QUICK_ORDER_QUESTION,
        answer: "",
        enabled: orderDefined ? orderEnabled !== false : true,
      },
      ...customItems,
    ];
  }

  function buildEnabledQuickQuestions(configList) {
    return (Array.isArray(configList) ? configList : [])
      .filter(function (item) { return item && item.enabled !== false; })
      .map(function (item) { return normalizeChatQuickQuestionText(item.question); })
      .filter(Boolean)
      .slice(0, CHAT_QUICK_QUESTIONS_MAX);
  }

  function applyAliasSet(setRef, values) {
    setRef.clear();
    values.forEach(function (value) {
      const text = String(value || "");
      if (!text) return;
      setRef.add(text);
    });
  }

  function rebuildHotQuestionAliases() {
    const orderItem = getEnabledOrderQuickQuestionConfig();
    const orderAliases = [HOT_QUESTION_ORDER_KEY, HOT_QUESTION_ORDER_KEY_ALT];

    const addNormalizedAlias = function (target, value) {
      const normalized = normalizeHotQuestionKey(value);
      if (!normalized) return;
      target.push(normalized);
    };

    addNormalizedAlias(orderAliases, CHAT_QUICK_ORDER_QUESTION);
    if (orderItem) addNormalizedAlias(orderAliases, orderItem.question);

    applyAliasSet(hotQuestionAliases.order, orderItem ? orderAliases : []);
  }

  function getEnabledOrderQuickQuestionConfig() {
    if (chatRuntimeSettings.quickQuestionsEnabled === false) return null;
    const quickConfig = Array.isArray(chatRuntimeSettings.quickQuestionsConfig)
      ? chatRuntimeSettings.quickQuestionsConfig
      : cloneDefaultChatQuickQuestionItems();
    return quickConfig.find(function (item) {
      if (!item || item.enabled === false) return false;
      const id = String(item.id || "").toLowerCase();
      const type = String(item.type || "").toLowerCase();
      return id === CHAT_QUICK_ORDER_ID || type === "order";
    }) || null;
  }

  function isOrderQuickQuestionEnabled() {
    return !!getEnabledOrderQuickQuestionConfig();
  }

  function normalizeAssistantGenderValue(rawValue) {
    const normalized = String(rawValue == null ? "" : rawValue).trim().toLowerCase();
    if (normalized === CHAT_ASSISTANT_GENDER_FEMALE || normalized === "female" || normalized === "\u0436") {
      return CHAT_ASSISTANT_GENDER_FEMALE;
    }
    return DEFAULT_CHAT_ASSISTANT_GENDER;
  }

  function getDefaultChatWelcomeMessageByGender(rawGender) {
    return normalizeAssistantGenderValue(rawGender) === CHAT_ASSISTANT_GENDER_FEMALE
      ? DEFAULT_CHAT_WELCOME_MESSAGE_FEMALE
      : DEFAULT_CHAT_WELCOME_MESSAGE;
  }

  function getGenderedAssistantText(maleText, femaleText) {
    if (normalizeAssistantGenderValue(chatRuntimeSettings.assistantGender) === CHAT_ASSISTANT_GENDER_FEMALE) {
      return String(femaleText || maleText || "");
    }
    return String(maleText || "");
  }

  function normalizeTenantChatSettings(rawSettings) {
    const source = rawSettings && typeof rawSettings === "object" ? rawSettings : {};
    const rawEnabledValue =
      source.is_enabled
      ?? source.chat_widget_enabled
      ?? source.chat_enabled;
    const normalizedEnabled = String(rawEnabledValue == null ? "" : rawEnabledValue).trim().toLowerCase();
    const isEnabled = !(
      rawEnabledValue === false
      || rawEnabledValue === 0
      || normalizedEnabled === "0"
      || normalizedEnabled === "false"
    );
    const rawImportantMessagesEnabled = source.important_messages_enabled ?? source.importantMessagesEnabled;
    const normalizedImportantMessagesEnabled = String(rawImportantMessagesEnabled == null ? "" : rawImportantMessagesEnabled).trim().toLowerCase();
    const importantMessagesEnabled = !(
      rawImportantMessagesEnabled === false
      || rawImportantMessagesEnabled === 0
      || normalizedImportantMessagesEnabled === "0"
      || normalizedImportantMessagesEnabled === "false"
    );
    const assistantName = String(
      source.assistant_name ?? source.chat_assistant_name ?? ""
    ).trim() || DEFAULT_CHAT_ASSISTANT_NAME;
    const assistantGender = normalizeAssistantGenderValue(
      source.assistant_gender ?? source.chat_assistant_gender ?? DEFAULT_CHAT_ASSISTANT_GENDER
    );
    const welcomeMessageRaw = String(
      source.welcome_message ?? source.chat_welcome_message ?? ""
    ).trim();
    const welcomeMessage = welcomeMessageRaw || getDefaultChatWelcomeMessageByGender(assistantGender);
    const welcomeEnabledRaw =
      source.welcome_enabled
      ?? source.chat_welcome_enabled;
    const welcomeEnabledNorm = String(welcomeEnabledRaw == null ? "" : welcomeEnabledRaw).trim().toLowerCase();
    const welcomeEnabled = !(
      welcomeEnabledRaw === false
      || welcomeEnabledRaw === 0
      || welcomeEnabledNorm === "0"
      || welcomeEnabledNorm === "false"
    );
    const operatorName = String(
      source.operator_name
      ?? source.chat_operator_name
      ?? source.site_name
      ?? source.name
      ?? ""
    ).trim();
    const quickQuestionsConfig = normalizeChatQuickQuestionConfigList(
      source.quick_questions_config
      ?? source.quick_questions
      ?? source.chat_quick_questions_json
    );
    const quickQuestions = buildEnabledQuickQuestions(quickQuestionsConfig);
    const quickQuestionsEnabledRaw =
      source.quick_questions_enabled
      ?? source.chat_quick_questions_enabled;
    const quickQuestionsEnabledNorm = String(quickQuestionsEnabledRaw == null ? "" : quickQuestionsEnabledRaw).trim().toLowerCase();
    const quickQuestionsEnabled = !(
      quickQuestionsEnabledRaw === false
      || quickQuestionsEnabledRaw === 0
      || quickQuestionsEnabledNorm === "0"
      || quickQuestionsEnabledNorm === "false"
    );
    return {
      assistantName: assistantName,
      assistantGender: assistantGender,
      welcomeMessage: welcomeMessage,
      welcomeEnabled: welcomeEnabled,
      optionsText: DEFAULT_CHAT_OPTIONS_TEXT,
      quickQuestions: quickQuestions,
      quickQuestionsConfig: quickQuestionsConfig,
      quickQuestionsEnabled: quickQuestionsEnabled,
      operatorName: operatorName,
      importantMessagesEnabled: importantMessagesEnabled,
      isEnabled: isEnabled,
    };
  }

  let chatRuntimeSettingsSyncAt = 0;
  let chatRuntimeSettingsSyncInFlight = false;
  const CHAT_SETTINGS_SYNC_MIN_INTERVAL_MS = 2500;

  function syncRuntimeDecoratedEntries(list) {
    const entries = Array.isArray(list) ? list : [];
    entries.forEach(function (entry) {
      if (!entry || entry.type !== "message" || entry.role !== "agent") return;
      const messageId = String(entry.id || "");
      if (isAssistantMessageId(messageId)) {
        entry.author = String(chatRuntimeSettings.assistantName || DEFAULT_CHAT_ASSISTANT_NAME);
        if (/^daily-welcome-\d{4}-\d{2}-\d{2}$/.test(messageId)) {
          entry.text = String(
            chatRuntimeSettings.welcomeMessage
            || getDefaultChatWelcomeMessageByGender(chatRuntimeSettings.assistantGender)
          );
        }
      } else {
        entry.author = getCompanyAuthorName();
      }
    });
  }

  function refreshChatRuntimeDecoratedView() {
    syncRuntimeDecoratedEntries(baseEntries);
    syncRuntimeDecoratedEntries(liveEntries);
    renderThread();
    updateScrollDownButton();
    renderUnreadBadge(liveEntries);
  }

  function syncTenantChatWidgetEnabledToStorage(enabled) {
    try {
      const tenant = getTenantFromLocalStorage();
      const nextTenant = tenant && typeof tenant === "object" ? tenant : {};
      nextTenant.chat_widget_enabled = enabled !== false ? 1 : 0;
      localStorage.setItem("tenant", JSON.stringify(nextTenant));
    } catch {}
  }

  function applyLiveChatWidgetEnabledPatch(enabled) {
    const normalizedEnabled = enabled !== false;
    chatWidgetDisableLock = !normalizedEnabled;
    syncTenantChatWidgetEnabledToStorage(normalizedEnabled);
    const localSettings = getLocalTenantChatSettings() || {};
    localSettings.chat_widget_enabled = normalizedEnabled ? 1 : 0;
    localSettings.is_enabled = normalizedEnabled;
    applyChatRuntimeSettings(localSettings, { refreshUi: true });
  }

  function applyMessageCenterBranchVisibility() {
    if (isAdminClientChatMode) return;
    [
      {
        element: importantMessagesOpenBtn,
        enabled: chatRuntimeSettings.importantMessagesEnabled !== false,
      },
      {
        element: supportChatOpenBtn,
        enabled: chatRuntimeSettings.isEnabled !== false,
      },
    ].forEach(function (entry) {
      entry.element.classList.toggle("hidden", !entry.enabled);
      if (entry.enabled) {
        entry.element.removeAttribute("aria-hidden");
        entry.element.removeAttribute("tabindex");
      } else {
        entry.element.setAttribute("aria-hidden", "true");
        entry.element.setAttribute("tabindex", "-1");
      }
    });
  }

  function applyChatWidgetEnabledState(isEnabled) {
    const enabled = isEnabled !== false;
    const buttons = getChatOpenButtons();
    if (isAdminClientChatMode) {
      buttons.forEach(function (button) {
        button.classList.toggle("hidden", !enabled);
        if (enabled) {
          button.removeAttribute("aria-hidden");
          button.removeAttribute("tabindex");
        } else {
          button.setAttribute("aria-hidden", "true");
          button.setAttribute("tabindex", "-1");
          button.removeAttribute("data-unread-count");
        }
      });
      if (enabled) {
        syncOpenButtonActiveState();
        if (!isSupportChatOpen()) startUnreadPolling();
      } else {
        getChatUnreadBadges().forEach(function (badge) {
          badge.textContent = "";
          badge.classList.add("hidden");
        });
        if (overlay.classList.contains("is-open")) closeCompanyChat();
        stopSharedThreadPolling();
        stopUnreadPolling();
      }
      return;
    }
    buttons.forEach(function (button) {
      button.classList.remove("hidden");
      button.removeAttribute("aria-hidden");
      button.removeAttribute("tabindex");
      button.dataset.supportChatEnabled = enabled ? "1" : "0";
    });
    if (enabled) {
      syncOpenButtonActiveState();
      if (!isSupportChatOpen()) {
        startUnreadPolling();
      }
      return;
    }
    if (isSupportChatOpen()) {
      leaveSupportChatForMessages();
      setMessageCenterView("support-unavailable");
    }
    stopSharedThreadPolling();
    stopUnreadPolling();
    unreadServerTotal = 0;
    unreadStatePrimed = true;
    renderUnreadBadge(liveEntries);
  }

  function isChatNotificationAlertsEnabled() {
    return isChatNotificationsEnabled()
      && (!webPushPreferencesCache || webPushPreferencesCache.chat !== false);
  }

  function handleChatFeatureDisabledByServer() {
    chatWidgetDisableLock = true;
    applyLiveChatWidgetEnabledPatch(false);
  }

  function applyChatRuntimeSettings(rawSettings, options) {
    const opts = options || {};
    const prevStateKey = [
      String(chatRuntimeSettings.assistantName || ""),
      String(chatRuntimeSettings.assistantGender || ""),
      String(chatRuntimeSettings.welcomeMessage || ""),
      String(chatRuntimeSettings.welcomeEnabled !== false ? "1" : "0"),
      String(chatRuntimeSettings.optionsText || ""),
      String(chatRuntimeSettings.operatorName || ""),
      JSON.stringify(chatRuntimeSettings.quickQuestions || []),
      JSON.stringify(chatRuntimeSettings.quickQuestionsConfig || []),
      String(chatRuntimeSettings.quickQuestionsEnabled !== false ? "1" : "0"),
      String(chatRuntimeSettings.importantMessagesEnabled !== false ? "1" : "0"),
      String(chatRuntimeSettings.isEnabled !== false ? "1" : "0"),
    ].join("|");

    const next = normalizeTenantChatSettings(rawSettings);
    if (chatWidgetDisableLock && next.isEnabled !== false) {
      next.isEnabled = false;
    }
    chatRuntimeSettings.assistantName = next.assistantName;
    chatRuntimeSettings.assistantGender = normalizeAssistantGenderValue(next.assistantGender);
    chatRuntimeSettings.welcomeMessage = next.welcomeMessage;
    chatRuntimeSettings.welcomeEnabled = next.welcomeEnabled !== false;
    chatRuntimeSettings.optionsText = next.optionsText;
    chatRuntimeSettings.quickQuestions = next.quickQuestions.slice();
    chatRuntimeSettings.quickQuestionsConfig = Array.isArray(next.quickQuestionsConfig)
      ? next.quickQuestionsConfig.slice()
      : cloneDefaultChatQuickQuestionItems();
    chatRuntimeSettings.quickQuestionsEnabled = next.quickQuestionsEnabled !== false;
    chatRuntimeSettings.operatorName = next.operatorName;
    chatRuntimeSettings.importantMessagesEnabled = next.importantMessagesEnabled !== false;
    chatRuntimeSettings.isEnabled = next.isEnabled !== false;
    rebuildHotQuestionAliases();
    applyChatWidgetEnabledState(chatRuntimeSettings.isEnabled);
    applyMessageCenterBranchVisibility();

    const nextStateKey = [
      String(chatRuntimeSettings.assistantName || ""),
      String(chatRuntimeSettings.assistantGender || ""),
      String(chatRuntimeSettings.welcomeMessage || ""),
      String(chatRuntimeSettings.welcomeEnabled !== false ? "1" : "0"),
      String(chatRuntimeSettings.optionsText || ""),
      String(chatRuntimeSettings.operatorName || ""),
      JSON.stringify(chatRuntimeSettings.quickQuestions || []),
      JSON.stringify(chatRuntimeSettings.quickQuestionsConfig || []),
      String(chatRuntimeSettings.quickQuestionsEnabled !== false ? "1" : "0"),
      String(chatRuntimeSettings.importantMessagesEnabled !== false ? "1" : "0"),
      String(chatRuntimeSettings.isEnabled !== false ? "1" : "0"),
    ].join("|");
    if (opts.refreshUi === true && prevStateKey !== nextStateKey) {
      refreshChatRuntimeDecoratedView();
    }
    return next;
  }

  function getLocalTenantChatSettings() {
    const tenant = getTenantFromLocalStorage();
    if (!tenant || typeof tenant !== "object") return null;
    return {
      chat_assistant_name: tenant.chat_assistant_name,
      chat_assistant_gender: tenant.chat_assistant_gender,
      chat_welcome_message: tenant.chat_welcome_message,
      chat_welcome_enabled: tenant.chat_welcome_enabled,
      chat_operator_name: tenant.chat_operator_name,
      chat_quick_questions_json: tenant.chat_quick_questions_json,
      chat_quick_questions_enabled: tenant.chat_quick_questions_enabled,
      quick_questions_config: tenant.quick_questions_config,
      chat_widget_enabled: tenant.chat_widget_enabled,
      important_messages_enabled: tenant.important_messages_enabled,
      site_name: tenant.site_name,
      name: tenant.name,
    };
  }

  async function fetchTenantChatSettingsFromApi() {
    const qs = new URLSearchParams({
      tenant_id: String(tenantId),
      _ts: String(Date.now()),
    });
    const json = await chatApiJson(CHAT_SETTINGS_API_URL + "?" + qs.toString());
    return json && json.settings ? json.settings : null;
  }

  async function initChatRuntimeSettings(options) {
    const opts = options && typeof options === "object" ? options : {};
    const refreshUi = opts.refreshUi === true;
    const fetchRemote = opts.fetchRemote !== false;
    const forceRemote = opts.force === true;

    applyChatRuntimeSettings(getLocalTenantChatSettings(), { refreshUi: refreshUi });
    if (!fetchRemote) return;

    const now = Date.now();
    if (
      !forceRemote
      && chatRuntimeSettingsSyncAt
      && (now - chatRuntimeSettingsSyncAt) < CHAT_SETTINGS_SYNC_MIN_INTERVAL_MS
    ) {
      return;
    }
    if (chatRuntimeSettingsSyncInFlight) return;

    chatRuntimeSettingsSyncInFlight = true;
    try {
      const remoteSettings = await fetchTenantChatSettingsFromApi();
      if (remoteSettings) applyChatRuntimeSettings(remoteSettings, { refreshUi: refreshUi });
    } catch {
      // fallback to local/default settings
    } finally {
      chatRuntimeSettingsSyncAt = Date.now();
      chatRuntimeSettingsSyncInFlight = false;
    }
  }

  rebuildHotQuestionAliases();

  try {
    webPushSubscriptionVapidKey = String(localStorage.getItem(webPushVapidStorageKey) || "");
  } catch {
    webPushSubscriptionVapidKey = "";
  }

  function getCustomerToken() {
    if (window.ShopMiniApp?.active) return window.ShopMiniApp.token;
    try { return String(localStorage.getItem(customerTokenKey) || ""); } catch { return ""; }
  }

  function getCustomerCache() {
    if (window.ShopMiniApp?.active) return window.ShopMiniApp.customer;
    try {
      const raw = localStorage.getItem(customerCacheKey);
      const cached = raw ? JSON.parse(raw) : null;
      return cached?.is_guest ? { ...cached, name: 'Гость', photo: null } : cached;
    } catch {
      return null;
    }
  }

  function normalizePhoneIdentity(value) {
    const digits = String(value || "").replace(/\D+/g, "");
    return digits.length >= 10 ? digits : "";
  }

  function normalizeNameIdentity(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/\u0451/g, "\u0435")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isGuestLikeName(value) {
    const normalized = normalizeNameIdentity(value);
    if (!normalized) return false;
    return /^\u0433\u043e\u0441\u0442\u044c\b/.test(normalized);
  }

  function stableSerialize(value) {
    try {
      return JSON.stringify(value || [], function (key, currentValue) {
        return key && key.charAt(0) === "_" ? undefined : currentValue;
      });
    } catch {
      return "[]";
    }
  }

  function markSharedThreadMutated() {
    persistDeferredChatMessages();
    sharedThreadMutationVersion += 1;
  }

  function compareIsoDates(a, b) {
    const ta = a ? new Date(String(a)).getTime() : 0;
    const tb = b ? new Date(String(b)).getTime() : 0;
    const safeA = Number.isFinite(ta) ? ta : 0;
    const safeB = Number.isFinite(tb) ? tb : 0;
    if (safeA > safeB) return 1;
    if (safeA < safeB) return -1;
    return 0;
  }

  function markLocalOutgoingEntryRemotePending(entry, pending) {
    if (!entry || entry.type !== "message" || entry.role !== "user") return false;
    if (pending === true) {
      entry._localPendingRemoteCreate = true;
    } else {
      delete entry._localPendingRemoteCreate;
    }
    return true;
  }

  function protectLocalOutgoingEntry(entry, durationMs) {
    if (!entry || entry.type !== "message" || entry.role !== "user") return false;
    const duration = Math.max(1200, Number(durationMs || CHAT_LOCAL_OUTGOING_VISUAL_STABLE_MS));
    entry._localVisualStableUntil = Date.now() + duration;
    return true;
  }

  function isProtectedLocalOutgoingEntry(entry) {
    if (!entry || entry.type !== "message" || entry.role !== "user") return false;
    if (entry._localPendingRemoteCreate === true) return true;
    const stableUntil = Number(entry._localVisualStableUntil || 0);
    return Number.isFinite(stableUntil) && stableUntil > Date.now();
  }

  function getEntryCreatedAtEpochMs(entry) {
    const raw = entry && entry.createdAt ? new Date(String(entry.createdAt)).getTime() : 0;
    return Number.isFinite(raw) ? raw : 0;
  }

  function mergeProtectedLocalOutgoingEntries(remoteEntries, currentEntries) {
    const out = Array.isArray(remoteEntries) ? remoteEntries.slice() : [];
    const seenIds = new Set(out.map(function (entry) {
      return String(entry && entry.id || "").trim();
    }).filter(Boolean));
    let changed = false;

    (Array.isArray(currentEntries) ? currentEntries : []).forEach(function (entry) {
      const id = String(entry && entry.id || "").trim();
      if (!id || seenIds.has(id) || !isProtectedLocalOutgoingEntry(entry)) return;
      seenIds.add(id);
      out.push(entry);
      changed = true;
    });

    if (!changed) return out;
    out.sort(function (a, b) {
      const diff = getEntryCreatedAtEpochMs(a) - getEntryCreatedAtEpochMs(b);
      if (diff !== 0) return diff;
      return String(a && a.id || "").localeCompare(String(b && b.id || ""), "ru");
    });
    return out;
  }

  function deferredChatStorageKey(){return 'shop_chat_deferred_t'+tenantId+'_c'+getActiveChatClientId();}
  function persistDeferredChatMessages(){
    if(isAdminClientChatMode || !getActiveChatClientId())return;
    const entries=liveEntries.filter(entry=>entry._localAuto===true);
    try{
      if(entries.length)localStorage.setItem(deferredChatStorageKey(),JSON.stringify(entries));
      else localStorage.removeItem(deferredChatStorageKey());
    }catch(error){console.warn('CHAT_DEFERRED_STORAGE_FAILED',error.name);}
  }
  function readDeferredChatMessages(){
    try{const entries=JSON.parse(localStorage.getItem(deferredChatStorageKey()) || '[]');
      return Array.isArray(entries)?entries.filter(entry=>entry && entry._localAuto===true && entry.id):[];
    }catch(error){console.warn('CHAT_DEFERRED_STORAGE_FAILED',error.name);return [];}
  }

  function syncServerChatIdentity() {
    if (isAdminClientChatMode) return;
    const token = getCustomerToken();
    if (chatIdentity?.token === token) return;
    if (chatIdentityRequest?.token === token) return chatIdentityRequest.pending;
    const generation = ++chatIdentityGeneration;
    const previous = chatIdentity;
    const pendingSourceId=Number(chatClientProfile?.id || 0);
    const pendingCandidates=mergeSharedEntryLists(readDeferredChatMessages(),liveEntries)
      .filter(entry=>entry?._localPendingRemoteCreate===true || entry?._localAuto===true);
    const drain = previous?.isVisitor ? sharedMutationQueue : Promise.resolve();
    const request = async () => {
      await drain;
      if (generation !== chatIdentityGeneration || token !== getCustomerToken()) return;
      const result = await chatApiJson(CHAT_TEMP_API_BASE + "/identity", {
        method: "POST", customerToken: token, signal: AbortSignal.timeout(15000),
      });
      if (generation !== chatIdentityGeneration || token !== getCustomerToken()) return;
      const mergedFrom = Number(result.data.merged_from || 0);
      const pendingMessages = mergedFrom && pendingSourceId===mergedFrom
        ? pendingCandidates.filter(entry=>entry._localPendingRemoteCreate===true || entry._localAuto===true) : [];
      if (mergedFrom) {
        const draft = Number(chatClientProfile?.id) === mergedFrom ? input?.value : undefined;
        transferPersistedComposerDraft(mergedFrom, result.data.client_id, draft);
      }
      chatIdentity = { id: Number(result.data.client_id), isVisitor: result.data.is_visitor, token,
        sessionStarted:result.data.is_visitor===false || result.data.session_started===true };
      window.ShopPresence?.refresh?.();
      const open = isSupportChatOpen();
      if (!refreshChatClientProfileIfNeeded({ pull: open })) {
        stopSharedThreadSseConnection();
        stopUnreadSseConnection();
        if (open) startSharedThreadPolling();
        else startUnreadPolling();
      }
      for(const entry of pendingMessages){
        entry._mergedGuestOrigin=mergedFrom;
        if(!findMessageEntry(entry.id))liveEntries.push(entry);
        enqueueSharedMutation(()=>remoteCreateSharedMessage(entry));
      }
      flushPendingPushChatOpenRequest();
    };
    // Bootstrap is serialized across tabs before a new HttpOnly cookie is issued.
    const pending = lockChatIdentityBootstrap(request);
    chatIdentityRequest = { token, pending };
    void pending.catch(error => {
      if (error.name !== "AbortError") console.warn("CHAT_IDENTITY_UNAVAILABLE", error.message);
    }).finally(() => {
      if (chatIdentityRequest?.pending === pending) chatIdentityRequest = null;
    });
    return pending;
  }

  async function lockChatIdentityBootstrap(request) {
    const name = "shop-chat-identity:" + tenantId;
    if (navigator.locks) return navigator.locks.request(name, request);
    const draftDb = await openAttachmentDraftDb();
    if (!draftDb) throw new Error("CHAT_IDENTITY_STORAGE_UNAVAILABLE");
    return new Promise((resolve,reject) => {
      const transaction = draftDb.transaction(CHAT_ATTACHMENT_DRAFT_STORE,"readwrite");
      const store = transaction.objectStore(CHAT_ATTACHMENT_DRAFT_STORE);
      let running = false;
      let finished = false;
      let failure;
      transaction.oncomplete = () => failure ? reject(failure) : resolve();
      transaction.onabort = () => reject(transaction.error || new Error("CHAT_IDENTITY_LOCK_ABORTED"));
      const keepAlive = () => {
        const lock = store.get(name);
        lock.onsuccess = () => {
          if (!running) {
            running = true;
            void request().catch(error => { failure=error; }).finally(() => { finished=true; });
          }
          if (!finished) keepAlive();
        };
      };
      keepAlive();
    });
  }

  function resolveChatClientProfile() {
    const forced = isAdminClientChatMode ? window.__shopCompanyChatClientProfile : null;
    if (forced && typeof forced === "object") {
      const forcedId = Number(forced.id);
      if (Number.isFinite(forcedId) && forcedId > 0) {
        return {
          id: Math.trunc(forcedId),
          name: String(forced.name || "\u041a\u043b\u0438\u0435\u043d\u0442"),
          phone: String(forced.phone || ""),
          isGuest: false,
        };
      }
    }
    const token = getCustomerToken();
    const customer = getCustomerCache();
    const identity = chatIdentity?.token === token
      || chatIdentity?.isVisitor && (!token || token.startsWith("g_") || chatIdentityRequest?.token === token)
      ? chatIdentity : null;
    const ownsCustomer = identity && !identity.isVisitor && Number(customer?.id) === identity.id;
    const isGuestProfile = identity?.isVisitor && token.startsWith("g_") && customer?.is_guest === true;
    return {
      id: identity?.id || 0,
      name: String((ownsCustomer || isGuestProfile ? customer?.name : "") || (identity?.isVisitor ? "Гость" : "")),
      phone: ownsCustomer || isGuestProfile ? String(customer?.phone || "") : "",
      isGuest: identity?.isVisitor !== false,
    };
  }

  function buildLocalHiddenMessagesKey(clientId) {
    const id = Number(clientId);
    const safeId = Number.isFinite(id) && id > 0 ? Math.trunc(id) : 0;
    return "shop_company_chat_hidden_messages_t" + tenantId + "_c" + String(safeId);
  }

  function buildFeedScrollTopStorageKey(clientId) {
    const id = Number(clientId);
    const safeId = Number.isFinite(id) && id > 0 ? Math.trunc(id) : 0;
    return "shop_company_chat_feed_scroll_t" + tenantId + "_c" + String(safeId);
  }

  function buildComposerDraftStorageKey(clientId) {
    const id = Number(clientId);
    const safeId = Number.isFinite(id) && id > 0 ? Math.trunc(id) : 0;
    return "shop_company_chat_composer_draft_t" + tenantId + "_c" + String(safeId);
  }

  function normalizeComposerDraftValue(value) {
    const raw = String(value ?? "").replace(/\r/g, "");
    if (!raw) return "";
    return raw.slice(0, CHAT_COMPOSER_DRAFT_MAX_LENGTH);
  }

  function readPersistedComposerDraft(clientId) {
    const key = buildComposerDraftStorageKey(clientId);
    try {
      return normalizeComposerDraftValue(localStorage.getItem(key) || "");
    } catch {
      return "";
    }
  }

  function persistComposerDraft(clientId, rawValue) {
    const id = Number(clientId || getActiveChatClientId() || 0);
    if (!Number.isFinite(id) || id <= 0) return "";
    const key = buildComposerDraftStorageKey(id);
    const nextValue = normalizeComposerDraftValue(
      rawValue !== undefined ? rawValue : (input && typeof input.value === "string" ? input.value : "")
    );
    try {
      if (nextValue) localStorage.setItem(key, nextValue);
      else localStorage.removeItem(key);
    } catch {}
    return nextValue;
  }

  function restorePersistedComposerDraft(clientId) {
    const draft = readPersistedComposerDraft(clientId);
    if (input.value !== draft) input.value = draft;
    syncComposerRichPreview({});
    return draft;
  }

  function clearPersistedComposerDraft(clientId) {
    const id = Number(clientId || getActiveChatClientId() || 0);
    if (!Number.isFinite(id) || id <= 0) return;
    const key = buildComposerDraftStorageKey(id);
    try { localStorage.removeItem(key); } catch {}
  }

  function transferPersistedComposerDraft(fromClientId, toClientId, rawValue) {
    const fromId = Number(fromClientId || 0);
    const toId = Number(toClientId || 0);
    if (!Number.isFinite(fromId) || fromId <= 0) return;
    if (!Number.isFinite(toId) || toId <= 0 || toId === fromId) return;
    const sourceDraft = normalizeComposerDraftValue(
      rawValue !== undefined ? rawValue : readPersistedComposerDraft(fromId)
    );
    if (!sourceDraft) {
      clearPersistedComposerDraft(fromId);
      return;
    }
    const targetDraft = readPersistedComposerDraft(toId);
    if (!targetDraft) {
      persistComposerDraft(toId, sourceDraft);
    }
    clearPersistedComposerDraft(fromId);
  }

  function normalizeFeedViewportState(rawState) {
    if (!rawState || typeof rawState !== "object") return null;
    const top = normalizePersistedFeedTop(Number(rawState.top));
    if (!Number.isFinite(top) || top < 0) return null;
    return {
      top: top,
      anchorId: String(rawState.anchorId || ""),
      anchorOffset: Number(rawState.anchorOffset) || 0,
    };
  }

  function loadPersistedFeedViewportState(clientId) {
    const key = buildFeedScrollTopStorageKey(clientId);
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsedObj = JSON.parse(raw);
      const normalizedObj = normalizeFeedViewportState(parsedObj);
      if (normalizedObj) return normalizedObj;
    } catch {
      // noop
    }
    try {
      const rawNumber = Number(localStorage.getItem(key));
      if (!Number.isFinite(rawNumber) || rawNumber < 0) return null;
      return {
        top: rawNumber,
        anchorId: "",
        anchorOffset: 0,
      };
    } catch {
      return null;
    }
  }

  function savePersistedFeedViewportState(clientId, snapshot) {
    const key = buildFeedScrollTopStorageKey(clientId);
    const normalized = normalizeFeedViewportState(snapshot);
    if (!normalized) return;
    try { localStorage.setItem(key, JSON.stringify(normalized)); } catch {}
  }

  function persistFeedScrollPositionSnapshot(clientId) {
    const activeId = String(clientId || getActiveChatClientId() || "");
    if (!activeId) return;
    let snapshot = normalizeFeedViewportState(lastFeedViewportState);
    if (!snapshot) snapshot = getFeedViewportStateSnapshot();
    if (!snapshot) return;
    lastFeedViewportState = snapshot;
    lastFeedScrollTop = Number(snapshot.top);
    savePersistedFeedViewportState(activeId, snapshot);
  }

  function normalizeChatClientProfile(profile) {
    const source = profile && typeof profile === "object" ? profile : {};
    const id = Number(source.id);
    return {
      id: Number.isFinite(id) && id > 0 ? Math.trunc(id) : 0,
      name: String(source.name || "\u041a\u043b\u0438\u0435\u043d\u0442"),
      phone: String(source.phone || ""),
      isGuest: source.isGuest === true,
    };
  }

  function getActiveChatClientId() {
    return String(chatClientProfile && chatClientProfile.id || "");
  }

  function isSupportChatOpen() {
    return overlay.classList.contains("is-open") && messageCenterScreen === "support";
  }

  function setPendingOrderPhoneLookup(clientId) {
    pendingOrderPhoneLookupClientId = String(clientId || getActiveChatClientId() || "").trim();
  }

  function clearPendingOrderPhoneLookup(clientId) {
    const activeClientId = String(clientId || "").trim();
    if (!activeClientId || pendingOrderPhoneLookupClientId === activeClientId) {
      pendingOrderPhoneLookupClientId = "";
    }
  }

  function isPendingOrderPhoneLookup(clientId) {
    const activeClientId = String(clientId || getActiveChatClientId() || "").trim();
    return !!activeClientId && pendingOrderPhoneLookupClientId === activeClientId;
  }

  function isSameChatClientProfile(left, right) {
    return (
      Number(left && left.id || 0) === Number(right && right.id || 0)
      && !!(left && left.isGuest) === !!(right && right.isGuest)
    );
  }

  let chatClientProfile = normalizeChatClientProfile(resolveChatClientProfile());
  let localHiddenMessagesKey = buildLocalHiddenMessagesKey(chatClientProfile.id);
  let localHiddenMessageIds = loadLocalHiddenMessageIds();
  lastFeedViewportState = loadPersistedFeedViewportState(chatClientProfile.id);
  lastFeedScrollTop = Number(lastFeedViewportState && lastFeedViewportState.top);
  let sharedThreadMeta = {
    name: String(chatClientProfile.name || "\u041a\u043b\u0438\u0435\u043d\u0442"),
    phone: String(chatClientProfile.phone || ""),
    lastWelcomeDay: "",
  };

  function refreshChatClientProfileIfNeeded(options) {
    const opts = options || {};
    const currentProfile = normalizeChatClientProfile(chatClientProfile);
    syncServerChatIdentity();
    const nextProfile = normalizeChatClientProfile(resolveChatClientProfile());

    if (isSameChatClientProfile(currentProfile, nextProfile)) {
      chatClientProfile = nextProfile;
      syncModalTitleWithActiveProfile();
      const profileNameChanged = normalizeNameIdentity(currentProfile.name) !== normalizeNameIdentity(nextProfile.name);
      const profilePhoneChanged = normalizePhoneIdentity(currentProfile.phone) !== normalizePhoneIdentity(nextProfile.phone);
      if (profileNameChanged || profilePhoneChanged) {
        sharedThreadMeta = sanitizeSharedThreadMeta({
          ...sharedThreadMeta,
          name: String(nextProfile.name || sharedThreadMeta.name || ""),
          phone: String(nextProfile.phone || sharedThreadMeta.phone || ""),
        });
        if (nextProfile.isGuest !== true) {
          const nextMetaSnapshot = sanitizeSharedThreadMeta(sharedThreadMeta);
          enqueueSharedMutation(function () {
            return remotePatchSharedMeta({
              name: String(nextMetaSnapshot.name || ""),
              phone: String(nextMetaSnapshot.phone || ""),
              lastWelcomeDay: String(nextMetaSnapshot.lastWelcomeDay || ""),
            });
          });
        }
      }
      queueWebPushSubscriptionSync({
        clientId: String(nextProfile.id || ""),
      });
      return false;
    }

    persistComposerDraft(currentProfile.id);
    stopLocalTypingSession({ flush: true });
    pauseNotificationChatWait();
    notificationChatWait = null;
    notificationRealTypingUntil = 0;
    clearPeerTypingHideTimer();
    peerTypingState = { active: false, text: "", updatedAt: "", expiresAt: "" };
    peerTypingUpdatedAt = "";
    renderTypingIndicator();

    chatClientProfile = nextProfile;
    clearPendingOrderPhoneLookup();
    syncModalTitleWithActiveProfile();
    localHiddenMessagesKey = buildLocalHiddenMessagesKey(chatClientProfile.id);
    localHiddenMessageIds = loadLocalHiddenMessageIds();

    sharedThreadUpdatedAt = "";
    sharedThreadMutationVersion = 0;
    hasLoadedSharedThreadOnce = false;
    sharedHistoryHasMore = false;
    sharedHistoryNextBeforeId = null;
    sharedHistoryLoading = false;
    pendingFeedRestoreState = null;
    pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
    sharedPullInFlight = false;
    sharedMutationQueue = Promise.resolve();
    sharedMutationPendingCount = 0;
    unreadServerTotal = 0;
    unreadServerRevision = 0;
    unreadServerUpdatedAt = "";
    unreadStatePrimed = false;
    lastFeedViewportState = loadPersistedFeedViewportState(nextProfile.id);
    lastFeedScrollTop = Number(lastFeedViewportState && lastFeedViewportState.top);
    clearPendingFeedNewCount();
    stopSharedThreadSseConnection();
    stopUnreadSseConnection();

    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    if (isMessageImageViewerOpen()) closeMessageImageViewer();
    for (const image of privateChatImages.values()) {
      image.controller.abort();
      if (image.url) URL.revokeObjectURL(image.url);
    }
    privateChatImages.clear();
    closeAttachPreview({
      focusComposer: false,
      clearItems: true,
      clearCaption: true,
      clearPersistedDraft: false,
    });

    if (selectedMessageIds.size > 0) selectedMessageIds.clear();
    cancelEditingMessage();
    const pendingOrder = replyDraft?.orderIdentityGeneration === chatIdentityGeneration
      && chatIdentity?.token === getCustomerToken() && isSupportChatOpen();
    if (pendingOrder) {
      delete replyDraft.orderIdentityGeneration;
      if (input.value === orderQuestionText && readPersistedComposerDraft(nextProfile.id)) {
        restorePersistedComposerDraft(nextProfile.id);
      }
    } else {
      if (replyDraft) clearReplyDraft();
      restorePersistedComposerDraft(nextProfile.id);
    }

    liveEntries = [];
    visibleStart = baseEntries.length;
    loadOlderMessages(INITIAL_BATCH, false);
    sharedThreadMeta = {
      name: String(chatClientProfile.name || "\u041a\u043b\u0438\u0435\u043d\u0442"),
      phone: String(chatClientProfile.phone || ""),
      lastWelcomeDay: "",
    };

    renderThread();
    updateScrollDownButton();
    renderUnreadBadge(liveEntries);
    if (isSupportChatOpen()) {
      startSharedThreadPolling();
    } else {
      startUnreadPolling();
    }

    const activeClientIdAfterSwitch = String(chatClientProfile.id || "");
    queueWebPushSubscriptionSync({
      clientId: activeClientIdAfterSwitch,
      force: true,
      immediate: true,
    });
    const continueWithPull = function () {
      if (opts.pull === false) return;
      if (String(chatClientProfile.id || "") !== activeClientIdAfterSwitch) return;
      pullSharedThreadFromServer({ force: true }).catch(function () {});
    };
    const syncProfileMetaWithServer = function () {
      if (nextProfile.isGuest === true) return Promise.resolve();
      if (String(chatClientProfile.id || "") !== activeClientIdAfterSwitch) return Promise.resolve();
      sharedThreadMeta = sanitizeSharedThreadMeta({
        ...sharedThreadMeta,
        name: String(nextProfile.name || sharedThreadMeta.name || ""),
        phone: String(nextProfile.phone || sharedThreadMeta.phone || ""),
      });
      const syncMetaSnapshot = sanitizeSharedThreadMeta(sharedThreadMeta);
      return enqueueSharedMutation(function () {
        if (String(chatClientProfile.id || "") !== activeClientIdAfterSwitch) return Promise.resolve();
        return remotePatchSharedMeta({
          name: String(syncMetaSnapshot.name || ""),
          phone: String(syncMetaSnapshot.phone || ""),
          lastWelcomeDay: String(syncMetaSnapshot.lastWelcomeDay || ""),
        });
      });
    };
    const finalizeProfileSwitch = function () {
      syncProfileMetaWithServer()
        .catch(function () {})
        .finally(function () {
          continueWithPull();
          restorePersistedAttachPreviewDraft(activeClientIdAfterSwitch).catch(function () {});
        });
    };

    if (nextProfile.id) finalizeProfileSwitch();
    return true;
  }

  function normalizePushChatOpenRequest(rawRequest) {
    const source = rawRequest && typeof rawRequest === "object" ? rawRequest : {};
    const openRaw = source.open_chat ?? source.openChat ?? source.open;
    const shouldOpen = (
      openRaw === true
      || openRaw === 1
      || String(openRaw || "").trim().toLowerCase() === "1"
      || String(openRaw || "").trim().toLowerCase() === "true"
    );
    const sourceValue = String(
      source.chat_source
      ?? source.chatSource
      ?? source.source
      ?? ""
    ).trim().toLowerCase();
    if (!shouldOpen && sourceValue !== "push") return null;
    const clientIdRaw = Number(
      source.chat_client_id
      ?? source.client_id
      ?? source.clientId
      ?? 0
    );
    const clientId = Number.isFinite(clientIdRaw) && clientIdRaw > 0
      ? String(Math.trunc(clientIdRaw))
      : "";
    const messageId = String(
      source.chat_message_id
      ?? source.message_id
      ?? source.messageId
      ?? ""
    ).trim().slice(0, 120);
    return {
      open: true,
      source: sourceValue || "push",
      clientId: clientId,
      messageId: messageId,
    };
  }

  function readPushChatOpenRequestFromLocation() {
    try {
      const currentUrl = new URL(window.location.href);
      return normalizePushChatOpenRequest({
        open_chat: currentUrl.searchParams.get(CHAT_AUTO_OPEN_QUERY_PARAM),
        chat_source: currentUrl.searchParams.get(CHAT_AUTO_OPEN_SOURCE_PARAM),
        chat_client_id: currentUrl.searchParams.get(CHAT_AUTO_OPEN_CLIENT_ID_PARAM),
        chat_message_id: currentUrl.searchParams.get(CHAT_AUTO_OPEN_MESSAGE_ID_PARAM),
      });
    } catch {
      return null;
    }
  }

  function clearPushChatOpenRequestFromLocation() {
    try {
      const currentUrl = new URL(window.location.href);
      let changed = false;
      [
        CHAT_AUTO_OPEN_QUERY_PARAM,
        CHAT_AUTO_OPEN_SOURCE_PARAM,
        CHAT_AUTO_OPEN_CLIENT_ID_PARAM,
        CHAT_AUTO_OPEN_MESSAGE_ID_PARAM,
      ].forEach(function (key) {
        if (!currentUrl.searchParams.has(key)) return;
        currentUrl.searchParams.delete(key);
        changed = true;
      });
      if (!changed) return;
      const nextUrl = currentUrl.pathname + currentUrl.search + currentUrl.hash;
      window.history.replaceState(window.history.state, "", nextUrl);
    } catch {}
  }

  function flushPendingPushChatOpenRequest() {
    const request = normalizePushChatOpenRequest(pendingPushChatOpenRequest);
    if (!request) return false;
    if (!getActiveChatClientId()) return false;
    if (chatRuntimeSettings.isEnabled === false) return false;
    pendingPushChatOpenRequest = null;
    clearPushChatOpenRequestFromLocation();
    if (request.clientId && request.clientId !== getActiveChatClientId()) return false;
    if (request.messageId) {
      queuePendingPushMessageFocus(request.messageId, request.clientId || getActiveChatClientId());
    }
    suppressIncomingAlertsFor(1800);
    if (isSupportChatOpen()) {
      pullSharedThreadFromServer({ force: true }).catch(function () {});
      return true;
    }
    openCompanyChat();
    return true;
  }

  function queuePushChatOpenRequest(rawRequest, options) {
    const normalized = normalizePushChatOpenRequest(rawRequest);
    if (!normalized) return false;
    pendingPushChatOpenRequest = normalized;
    const opts = options || {};
    if (opts.clearLocation === true) {
      clearPushChatOpenRequestFromLocation();
    }
    if (opts.defer === true) return true;
    flushPendingPushChatOpenRequest();
    return true;
  }

  function loadLocalHiddenMessageIds() {
    try {
      const raw = localStorage.getItem(localHiddenMessagesKey);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.map(function (id) { return String(id || ""); }).filter(Boolean));
    } catch {
      return new Set();
    }
  }

  function saveLocalHiddenMessageIds() {
    try {
      localStorage.setItem(localHiddenMessagesKey, JSON.stringify(Array.from(localHiddenMessageIds)));
    } catch {}
  }

  function isMessageHiddenLocally(messageId) {
    const id = String(messageId || "");
    if (!id) return false;
    return localHiddenMessageIds.has(id);
  }

  function setMessageHiddenLocally(messageId, hidden, options) {
    const id = String(messageId || "");
    if (!id) return false;
    const opts = options || {};
    const wantHidden = hidden === true;
    const has = localHiddenMessageIds.has(id);
    if (wantHidden === has) return false;

    if (wantHidden) localHiddenMessageIds.add(id);
    else localHiddenMessageIds.delete(id);

    if (opts.persist !== false) saveLocalHiddenMessageIds();
    return true;
  }

  function pruneLocalHiddenMessageIds(entries) {
    const list = Array.isArray(entries) ? entries : [];
    if (!localHiddenMessageIds.size) return false;
    const existing = new Set(
      list.map(function (entry) { return String(entry && entry.id || ""); }).filter(Boolean)
    );
    let changed = false;
    Array.from(localHiddenMessageIds).forEach(function (id) {
      if (existing.has(id)) return;
      localHiddenMessageIds.delete(id);
      changed = true;
    });
    if (changed) saveLocalHiddenMessageIds();
    return changed;
  }

  function withChatActorQuery(url, actorValue) {
    const rawUrl = String(url || "");
    if (!rawUrl || rawUrl.indexOf(CHAT_TEMP_API_BASE) !== 0) return rawUrl;
    const actor = String(actorValue || "").trim().toLowerCase();
    if (!actor) return rawUrl;
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      if (!parsed.searchParams.has("chat_actor")) {
        parsed.searchParams.set("chat_actor", actor);
      }
      return parsed.pathname + parsed.search + parsed.hash;
    } catch {
      const hasQuery = rawUrl.indexOf("?") !== -1;
      const already = rawUrl.indexOf("chat_actor=") !== -1;
      if (already) return rawUrl;
      return rawUrl + (hasQuery ? "&" : "?") + "chat_actor=" + encodeURIComponent(actor);
    }
  }

  function buildChatSseUrl(url, actorValue, extraParams) {
    const rawUrl = withChatActorQuery(url, actorValue);
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      if (tenantId) parsed.searchParams.set("tenant_id", String(tenantId));
      Object.entries(extraParams || {}).forEach(function ([key, value]) {
        if (value === undefined || value === null || value === "") return;
        parsed.searchParams.set(String(key), String(value));
      });
      return parsed.pathname + parsed.search + parsed.hash;
    } catch {
      return rawUrl;
    }
  }

  function closeChatEventSource(source) {
    if (!source) return;
    try {
      source.onopen = null;
      source.onerror = null;
      source.onmessage = null;
      if (typeof source.close === "function") source.close();
    } catch {}
  }

  function parseChatSsePayload(event) {
    if (!event || typeof event.data !== "string" || !event.data) return null;
    try {
      const parsed = JSON.parse(event.data);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  async function chatApiJson(url, opts) {
    const options = opts || {};
    const isFormDataBody = (
      typeof FormData !== "undefined"
      && options.body instanceof FormData
    );
    const headers = {
      "x-tenant-id": String(tenantId),
      "x-store-id": String(getActiveStoreId()),
      "x-chat-actor": getChatActor(),
      ...(options.body && !isFormDataBody ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    };
    const requestUrl = withChatActorQuery(url, getChatActor());
    const isChatSettingsRequest = requestUrl.indexOf(CHAT_SETTINGS_API_URL) === 0;
    const isPushSettingsRequest = requestUrl.indexOf(CHAT_TEMP_API_BASE + "/push/") === 0;
    if (!isChatSettingsRequest && !isPushSettingsRequest && chatRuntimeSettings.isEnabled === false) {
      throw createChatDisabledAbortError();
    }
    const accountPreferencesRequest = isPushSettingsRequest && requestUrl.split('?')[0].endsWith('/preferences') && !!getCustomerToken() && !getCustomerToken().startsWith('g_');
    const customerToken = options.customerToken ?? (isAdminClientChatMode || accountPreferencesRequest ? getCustomerToken() : chatIdentity?.token);
    if (customerToken) headers["x-customer-token"] = customerToken;
    const clientId = getActiveChatClientId();
    const isIdentityRequest = requestUrl.startsWith(CHAT_TEMP_API_BASE + "/identity");
    if (!isAdminClientChatMode && !accountPreferencesRequest && !isIdentityRequest && requestUrl.startsWith(CHAT_TEMP_API_BASE) && !clientId) {
      throw new DOMException("Chat identity is not loaded", "AbortError");
    }

    const res = await fetch(requestUrl, {
      method: options.method || "GET",
      headers: headers,
      keepalive: options.keepalive === true,
      signal: options.signal,
      body: options.body
        ? (isFormDataBody ? options.body : JSON.stringify(options.body))
        : undefined,
    });

    const json = await res.json().catch(function () { return null; });
    if (accountPreferencesRequest && customerToken !== getCustomerToken()) throw new DOMException('Customer identity changed', 'AbortError');
    if (!isAdminClientChatMode && !accountPreferencesRequest && !isIdentityRequest && requestUrl.startsWith(CHAT_TEMP_API_BASE)) {
      if (clientId !== getActiveChatClientId() || customerToken !== chatIdentity?.token) {
        throw new DOMException("Chat identity changed", "AbortError");
      }
      if (["CHAT_IDENTITY_CHANGED", "CHAT_THREAD_FORBIDDEN"].includes(json?.error)) {
        chatIdentity = null;
        refreshChatClientProfileIfNeeded({ pull: isSupportChatOpen() });
        throw new DOMException("Chat identity changed", "AbortError");
      }
    }
    if (!json || json.ok !== true) {
      const errorCode = String((json && json.error) || ("API_ERROR (" + res.status + ")"));
      if (errorCode === "CHAT_DISABLED") {
        handleChatFeatureDisabledByServer();
        throw createChatDisabledAbortError();
      }
      throw new Error(errorCode);
    }
    return json;
  }

  function promoViewerToken(){
    let value=localStorage.getItem('shop_promo_viewer');
    if(!/^[a-f0-9]{64}$/.test(value || '')){value=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');localStorage.setItem('shop_promo_viewer',value);}
    return value;
  }
  async function promoCommand(type,id,body={}){
    if(!window.shopRealtime)return Promise.reject(new Error('PROMO_SOCKET_UNAVAILABLE'));
    const token = getCustomerToken() || "";
    const storeId = getActiveStoreId();
    window.shopRealtime.sync();
    if (type === "promo.claim") {
      await window.shopRealtime.waitUntilReady();
      if (token !== getCustomerToken() || storeId !== getActiveStoreId()) throw new Error("PROMO_SCOPE_CHANGED");
    }
    return window.shopRealtime.request({type,request_id:newShopSubmissionId(),customer_token:token,viewer_token:promoViewerToken(),body:{message_id:Number(id),...body}});
  }
  async function importantMessagesApiJson(url, opts) {
    const options = opts || {};
    if (typeof apiJson !== "function") throw new Error("STOREFRONT_API_UNAVAILABLE");
    const parsedUrl = new URL(String(url || ""), window.location.origin);
    parsedUrl.searchParams.set("tenant_id", String(tenantId));
    parsedUrl.searchParams.set("store_id", String(getActiveStoreId()));
    parsedUrl.searchParams.set("chat_actor", "in");
    return apiJson(parsedUrl.pathname + parsedUrl.search + parsedUrl.hash, {
      ...options,
      headers: {
        "x-chat-actor": "in",
        "x-promo-viewer":promoViewerToken(),
        ...(options.headers || {}),
      },
    });
  }

  function formatDayLabelFromIso(isoValue) {
    const date = new Date(String(isoValue || ""));
    if (Number.isNaN(date.getTime())) return "";

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);

    if (diffDays === 0) return "\u0421\u0435\u0433\u043e\u0434\u043d\u044f";
    if (diffDays === -1) return "\u0412\u0447\u0435\u0440\u0430";

    const dd = String(date.getDate()).padStart(2, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const yyyy = String(date.getFullYear());
    return dd + "." + mm + "." + yyyy;
  }

  function formatTimeFromIso(isoValue) {
    const date = new Date(String(isoValue || ""));
    if (Number.isNaN(date.getTime())) return "";
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return hh + ":" + mm;
  }

  function getCompanyAuthorName() {
    const configured = String(chatRuntimeSettings.operatorName || "").trim();
    if (configured) return configured;
    try {
      const tenant = getTenantFromLocalStorage();
      if (tenant) {
        const preferred = String(tenant.chat_operator_name || "").trim();
        if (preferred) return preferred;
        const name = String(
          (tenant && (tenant.site_name || tenant.name || tenant.brand_name)) || ""
        ).trim();
        if (name) return name;
      }
    } catch {}
    return "\u041a\u043e\u043c\u043f\u0430\u043d\u0438\u044f";
  }

  function isAssistantMessageId(messageId) {
    const id = String(messageId || "");
    if (!id) return false;
    if (id.indexOf(ASSISTANT_MESSAGE_ID_PREFIX) === 0) return true;
    if (/^daily-welcome-\d{4}-\d{2}-\d{2}$/.test(id)) return true;
    if (/^daily-welcome-options-\d{4}-\d{2}-\d{2}$/.test(id)) return true;
    return false;
  }

  function makeAssistantMessageId(suffix) {
    const tail = String(suffix || "msg").replace(/[^\w-]+/g, "").slice(0, 80) || "msg";
    return ASSISTANT_MESSAGE_ID_PREFIX + tail + "-" + Date.now() + "-"
      + Math.random().toString(36).slice(2, 7);
  }

  function resolveAgentAuthorNameByMessageId(messageId) {
    return isAssistantMessageId(messageId)
      ? String(chatRuntimeSettings.assistantName || DEFAULT_CHAT_ASSISTANT_NAME)
      : getCompanyAuthorName();
  }

  function mapSharedMessageToEntry(message) {
    if (!message || typeof message !== "object") return null;
    const messageId = String(message.id || "");
    const isDailyWelcome = /^daily-welcome-\d{4}-\d{2}-\d{2}$/.test(messageId);
    const direction = String(message.direction || "").toLowerCase() === "out" ? "out" : "in";
    const createdAt = String(message.createdAt || new Date().toISOString());
    const role = (function resolveRoleByDirection() {
      const actor = getChatActor();
      if (actor === "out") return direction === "out" ? "user" : "agent";
      return direction === "in" ? "user" : "agent";
    })();
    const editedAt = String(message.editedAt || "");
    const reactions = sanitizeReactionsMap(message.reactions);
    const legacyReaction = String(message.reaction || "").trim();
    if (!reactions.in && !reactions.out && legacyReaction) reactions[direction] = legacyReaction;

    return {
      id: messageId,
      type: "message",
      role: role,
      day: formatDayLabelFromIso(createdAt),
      time: formatTimeFromIso(createdAt) + (editedAt ? " \u00b7 \u0438\u0437\u043c." : ""),
      text: isDailyWelcome
        ? String(
            chatRuntimeSettings.welcomeMessage
            || getDefaultChatWelcomeMessageByGender(chatRuntimeSettings.assistantGender)
          )
        : String(message.text || ""),
      author: direction === "out" ? resolveAgentAuthorNameByMessageId(messageId) : "",
      replyTo: message.replyTo && typeof message.replyTo === "object"
        ? {
            id: String(message.replyTo.id || ""),
            ...( message.replyTo.story ? {story:message.replyTo.story} : {}),
            sender: String(message.replyTo.sender || ""),
            text: String(message.replyTo.text || ""),
          }
        : null,
      attachment: isImageAttachment(message.attachment)
        ? {
            kind: "image",
            name: String(message.attachment.name || ""),
            mime: String(message.attachment.mime || ""),
            dataUrl: String(message.attachment.dataUrl || ""),
            url: String(message.attachment.url || ""),
            width: Number(message.attachment.width || 0),
            height: Number(message.attachment.height || 0),
            size: Number(message.attachment.size || 0),
          }
        : null,
      reaction: String(reactions[CHAT_REACTION_ACTOR] || ""),
      reactions: reactions,
      deliveryStatus: String(message.deliveryStatus || ""),
      createdAt: createdAt,
      editedAt: editedAt,
      read: message.read === true,
      deliveredAt: String(message.deliveredAt || ""),
      readAt: String(message.readAt || ""),
      orderCards: isAdminClientChatMode ? cacheHotQuestionOrderPreviews(message.orderCards) : (Array.isArray(message.orderCards) ? message.orderCards : []).map(card => ({id:toPositiveOrderId(card.id)})).filter(card => card.id),
    };
  }

  function sanitizeSharedThreadMeta(meta) {
    const source = meta && typeof meta === "object" ? meta : {};
    const profile = chatClientProfile && typeof chatClientProfile === "object"
      ? chatClientProfile
      : null;
    const profileName = String(profile && profile.name || "").trim();
    const profilePhone = String(profile && profile.phone || "").trim();
    const profileIsGuest = !!(profile && profile.isGuest === true);
    const sourceName = String(source.name || "").trim();
    const sourcePhone = String(source.phone || "").trim();
    const profilePhoneIdentity = normalizePhoneIdentity(profilePhone);
    const sourcePhoneIdentity = normalizePhoneIdentity(sourcePhone);
    const rawLastWelcomeDay = String(source.last_welcome_day || source.lastWelcomeDay || "").trim();
    const normalizedLastWelcomeDay = /^\d{4}-\d{2}-\d{2}$/.test(rawLastWelcomeDay) ? rawLastWelcomeDay : "";
    const preferProfileName = (
      !profileIsGuest
      && !!profileName
      && (!sourceName || isGuestLikeName(sourceName))
    );
    const preferProfilePhone = (
      !profileIsGuest
      && !!profilePhone
      && (!sourcePhone || sourcePhoneIdentity !== profilePhoneIdentity)
    );
    return {
      name: String(
        preferProfileName
          ? profileName
          : (sourceName || profileName || "\u041a\u043b\u0438\u0435\u043d\u0442")
      ),
      phone: String(
        preferProfilePhone
          ? profilePhone
          : (sourcePhone || profilePhone || "")
      ),
      lastWelcomeDay: normalizedLastWelcomeDay,
    };
  }

  function mapEntryToSharedMessage(entry) {
    if (!entry || typeof entry !== "object") return null;
    const id = String(entry.id || "").trim();
    if (!id) return null;
    const direction = getDirectionForRole(entry.role);
    const status = (function resolveStatus() {
      if (direction === "in") return getOutgoingDeliveryStatus(entry);
      const raw = String(entry.deliveryStatus || "").toLowerCase();
      if (entry.read === true || entry.readAt || raw === "read") return "read";
      if (entry.deliveredAt || raw === "delivered") return "delivered";
      if (raw === "sent") return "sent";
      return "sent";
    })();
    const reactions = ensureEntryReactions(entry);
    const senderReaction = String(reactions[direction] || "");
    return {
      id: id,
      direction: direction,
      text: String(entry.text || ""),
      attachment: isImageAttachment(entry.attachment)
        ? {
            kind: "image",
            name: String(entry.attachment.name || ""),
            mime: String(entry.attachment.mime || ""),
            dataUrl: String(entry.attachment.dataUrl || ""),
            url: String(entry.attachment.url || ""),
            width: Number(entry.attachment.width || 0),
            height: Number(entry.attachment.height || 0),
            size: Number(entry.attachment.size || 0),
          }
        : null,
      createdAt: String(entry.createdAt || new Date().toISOString()),
      editedAt: String(entry.editedAt || ""),
      read: entry.read === true || status === "read",
      pinned: false,
      reaction: senderReaction,
      reactions: {
        in: String(reactions.in || ""),
        out: String(reactions.out || ""),
      },
      replyTo: entry.replyTo && typeof entry.replyTo === "object"
        ? {
            id: String(entry.replyTo.id || ""),
            ...( entry.replyTo.story ? {story:entry.replyTo.story} : {}),
            sender: String(entry.replyTo.sender || ""),
            text: String(entry.replyTo.text || ""),
          }
        : null,
      deliveryStatus: status,
      deliveredAt: String(entry.deliveredAt || ""),
      readAt: String(entry.readAt || ""),
      orderCards: isAdminClientChatMode ? cacheHotQuestionOrderPreviews(entry.orderCards) : (Array.isArray(entry.orderCards) ? entry.orderCards : []).map(card => ({id:toPositiveOrderId(card.id)})).filter(card => card.id),
    };
  }

  function buildSharedMessagesPayload() {
    return liveEntries
      .filter(function (entry) { return entry && entry.type === "message"; })
      .map(mapEntryToSharedMessage)
      .filter(Boolean)
      .sort(function (a, b) {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
  }

  function sleepMs(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, Math.max(0, Number(ms || 0)));
    });
  }

  function isAbortRequestError(err) {
    if (!err) return false;
    if (err.name === "AbortError") return true;
    const message = String(err && err.message || "");
    return /aborted|aborterror/i.test(message);
  }

  function stopSharedThreadSseConnection() {
    closeChatEventSource(sharedThreadEventSource);
    sharedThreadEventSource = null;
    if (sharedThreadSsePullTimer) {
      clearTimeout(sharedThreadSsePullTimer);
      sharedThreadSsePullTimer = 0;
    }
    sharedThreadSsePullPending = false;
    sharedThreadSsePullInFlight = false;
  }

  function stopUnreadSseConnection() {
    closeChatEventSource(unreadEventSource);
    unreadEventSource = null;
  }

  function scheduleSharedThreadSsePull(clientId) {
    const activeClientId = String(clientId || "").trim();
    if (!activeClientId) return;
    sharedThreadSsePullPending = true;
    if (sharedThreadSsePullTimer) return;
    sharedThreadSsePullTimer = setTimeout(function () {
      sharedThreadSsePullTimer = 0;
      if (sharedThreadSsePullInFlight) return;
      if (String(getActiveChatClientId() || "") !== activeClientId) return;

      sharedThreadSsePullInFlight = true;
      sharedThreadSsePullPending = false;
      pullSharedThreadFromServerIfChanged({ force: false, signalHint: true })
        .catch(function () {})
        .finally(function () {
          sharedThreadSsePullInFlight = false;
          if (sharedThreadSsePullPending && String(getActiveChatClientId() || "") === activeClientId) {
            scheduleSharedThreadSsePull(activeClientId);
          }
        });
    }, CHAT_THREAD_SSE_PULL_DEBOUNCE_MS);
  }

  function openChatEventSource(url) {
    if (isAdminClientChatMode) return new EventSource(url);
    const identity = chatIdentity;
    const controller = new AbortController();
    const listeners = new EventTarget();
    const source = {
      addEventListener: listeners.addEventListener.bind(listeners),
      close() { controller.abort(); },
    };
    const stillCurrent = () => !controller.signal.aborted && identity === chatIdentity
      && identity?.token === getCustomerToken();
    void (async function connect() {
      while (stillCurrent()) {
        try {
          const response = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: "text/event-stream", "x-customer-token": identity.token },
          });
          if (response.status === 401 || response.status === 403) {
            const error = await response.json();
            if (!stillCurrent()) return;
            if (error.error === "CHAT_DISABLED") handleChatFeatureDisabledByServer();
            else {
              chatIdentity = null;
              refreshChatClientProfileIfNeeded({ pull: isSupportChatOpen() });
            }
            return;
          }
          if (!response.ok || !response.body) throw new Error("CHAT_STREAM_UNAVAILABLE");
          const reader = response.body.getReader();
          listeners.dispatchEvent(new Event("open"));
          const decoder = new TextDecoder();
          let buffer = "";
          try {
            while (stillCurrent()) {
              const { value, done } = await reader.read();
              if (done || !stillCurrent()) break;
              buffer += decoder.decode(value, { stream: true });
              let boundary;
              while ((boundary = buffer.indexOf("\n\n")) >= 0) {
                const frame = buffer.slice(0, boundary);
                buffer = buffer.slice(boundary + 2);
                const type = frame.match(/^event: (.+)$/m)?.[1];
                const data = frame.match(/^data: (.+)$/m)?.[1];
                if (type && data && stillCurrent()) listeners.dispatchEvent(new MessageEvent(type, { data }));
              }
            }
          } finally { void reader.cancel().catch(() => {}); }
        } catch (error) {
          if (stillCurrent()) console.warn("CHAT_STREAM_UNAVAILABLE", error.message);
        }
        if (stillCurrent()) await sleepMs(1500);
      }
    })();
    return source;
  }

  function startSharedThreadSseConnection() {
    if (!CHAT_SSE_ENABLED) return false;
    if (!isSupportChatOpen()) return false;
    const activeClientId = getActiveChatClientId();
    if (!activeClientId) return false;
    if (
      sharedThreadEventSource
      && String(sharedThreadEventSource.__clientId || "") === String(activeClientId)
    ) {
      return true;
    }

    stopSharedThreadSseConnection();

    const source = openChatEventSource(
      buildChatSseUrl(
        CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(activeClientId) + "/stream",
        getChatActor()
      )
    );
    source.__clientId = String(activeClientId);
    sharedThreadEventSource = source;
    if (!isAdminClientChatMode) source.addEventListener("open", () => scheduleSharedThreadSsePull(activeClientId));

    source.addEventListener("thread", function (event) {
      const payload = parseChatSsePayload(event);
      if (!payload || sharedThreadEventSource !== source) return;
      const currentClientId = getActiveChatClientId();
      if (!currentClientId || String(currentClientId) !== String(activeClientId)) return;
      if (payload.typing && typeof payload.typing === "object") {
        applyPeerTypingState(payload.typing);
      }
      if (payload.changed !== true && payload.message_changed !== true) return;
      const knownUpdatedAt = String(sharedThreadUpdatedAt || "");
      const messageChanged = payload.message_changed === true
        || (
          payload.changed === true
          && payload.typing_changed !== true
        )
        || (
          payload.changed === true
          && payload.updated_at
          && payload.updated_at !== knownUpdatedAt
        );
      const shouldPullThread = messageChanged
        || (payload.changed === true && payload.typing_changed !== true);
      if (shouldPullThread) {
        scheduleSharedThreadSsePull(activeClientId);
      }
    });

    source.addEventListener("disabled", function () {
      if (sharedThreadEventSource !== source) return;
      handleChatFeatureDisabledByServer();
      stopSharedThreadSseConnection();
    });

    source.onerror = function () {
      if (sharedThreadEventSource !== source) return;
    };

    return true;
  }

  function startUnreadSseConnection() {
    if (!CHAT_SSE_ENABLED) return false;
    if (isSupportChatOpen()) return false;
    const activeClientId = getActiveChatClientId();
    if (!activeClientId) return false;
    if (
      unreadEventSource
      && String(unreadEventSource.__clientId || "") === String(activeClientId)
    ) {
      return true;
    }

    stopUnreadSseConnection();

    const source = openChatEventSource(
      buildChatSseUrl(
        CHAT_TEMP_API_BASE + "/unread/stream",
        getChatActor(),
        { client_id: activeClientId }
      )
    );
    source.__clientId = String(activeClientId);
    unreadEventSource = source;

    source.addEventListener("unread", function (event) {
      const payload = parseChatSsePayload(event);
      if (!payload || unreadEventSource !== source) return;
      applyUnreadSnapshot(payload, { notify: true });
    });

    source.addEventListener("disabled", function () {
      if (unreadEventSource !== source) return;
      handleChatFeatureDisabledByServer();
      stopUnreadSseConnection();
    });

    source.onerror = function () {
      if (unreadEventSource !== source) return;
    };

    return true;
  }

  function enqueueSharedMutation(mutator) {
    if (typeof mutator !== "function") return Promise.resolve();
    const scope = chatIdentity;
    const clientId = getActiveChatClientId();
    sharedMutationPendingCount += 1;
    sharedMutationQueue = sharedMutationQueue
      .catch(function () {})
      .then(function () {
        if (!isAdminClientChatMode && (!clientId || scope !== chatIdentity || clientId !== getActiveChatClientId())) return;
        return mutator();
      })
      .catch(function (err) { console.error(err); })
      .finally(function () {
        sharedMutationPendingCount = Math.max(0, sharedMutationPendingCount - 1);
      });
    return sharedMutationQueue;
  }

  async function remoteCreateSharedMessage(entry) {
    const requestClientId = getActiveChatClientId();
    const notificationIdentity = chatIdentityGeneration;
    if (!requestClientId || !entry) return;
    if(!isAdminClientChatMode && chatIdentity?.isVisitor && !chatIdentity.sessionStarted && (entry.role==='agent' || entry._localAuto)){
      entry._localAuto=true;markLocalOutgoingEntryRemotePending(entry,false);persistDeferredChatMessages();return;
    }
    const payload = mapEntryToSharedMessage(entry);
    if (!payload || !payload.id) return;
    const metaState = sanitizeSharedThreadMeta(sharedThreadMeta);
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/messages",
      {
        method: "POST",
        body: {
          message: payload,
          ...(entry._mergedGuestOrigin ? {origin_client_id:entry._mergedGuestOrigin} : {}),
          meta: {
            name: String(metaState.name || "\u041a\u043b\u0438\u0435\u043d\u0442"),
            phone: String(metaState.phone || ""),
            last_welcome_day: String(metaState.lastWelcomeDay || ""),
          },
        },
      }
    );
    if(json?.data?.deferred){entry._localAuto=true;markLocalOutgoingEntryRemotePending(entry,false);persistDeferredChatMessages();return;}
    if(chatIdentity?.isVisitor && requestClientId===getActiveChatClientId())chatIdentity.sessionStarted=true;
    const wasDeferred=entry._localAuto===true;
    delete entry._localAuto;
    const savedId=String(json?.data?.message?.id || '');
    if(entry._mergedGuestOrigin && savedId && savedId!==payload.id){
      const index=liveEntries.indexOf(entry);
      if(index>=0){
        if(liveEntries.some(other=>other!==entry && String(other.id)===savedId))liveEntries.splice(index,1);
        else entry.id=savedId;
      }
      payload.id=savedId;
    }
    if (entry.role === "user" && !wasDeferred && notificationIdentity === chatIdentityGeneration && requestClientId === getActiveChatClientId()) beginNotificationChatWait(entry);
    const updatedAt = String(json && json.data && json.data.updated_at || "");
    if (updatedAt) sharedThreadUpdatedAt = updatedAt;
    const currentEntry = findMessageEntry(payload.id);
    if (currentEntry) {
      delete currentEntry._localAuto;
      markLocalOutgoingEntryRemotePending(currentEntry, false);
      protectLocalOutgoingEntry(currentEntry);
    }
    if(wasDeferred)persistDeferredChatMessages();
    if(!wasDeferred && chatIdentity?.sessionStarted){
      for(const deferred of liveEntries.filter(item=>item._localAuto===true)){
        await remoteCreateSharedMessage(deferred);
      }
    }
  }

  async function remotePatchSharedMessage(messageId, patch) {
    if(findMessageEntry(messageId)?._localAuto){persistDeferredChatMessages();return;}
    const requestClientId = getActiveChatClientId();
    const id = String(messageId || "").trim();
    if (!requestClientId || !id || !patch || typeof patch !== "object") return;
    const metaState = sanitizeSharedThreadMeta(sharedThreadMeta);
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/messages/" + encodeURIComponent(id),
      {
        method: "PATCH",
        body: {
          patch: patch,
          meta: {
            name: String(metaState.name || "\u041a\u043b\u0438\u0435\u043d\u0442"),
            phone: String(metaState.phone || ""),
            last_welcome_day: String(metaState.lastWelcomeDay || ""),
          },
        },
      }
    );
    const updatedAt = String(json && json.data && json.data.updated_at || "");
    if (updatedAt) sharedThreadUpdatedAt = updatedAt;
  }

  async function remoteDeleteSharedMessage(messageId) {
    const requestClientId = getActiveChatClientId();
    const id = String(messageId || "").trim();
    if (!requestClientId || !id) return;
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/messages/" + encodeURIComponent(id),
      {
        method: "DELETE",
      }
    );
    const updatedAt = String(json && json.data && json.data.updated_at || "");
    if (updatedAt) sharedThreadUpdatedAt = updatedAt;
  }

  async function remotePatchSharedMeta(metaPatch) {
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) return false;
    const nextMeta = sanitizeSharedThreadMeta(metaPatch);
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/meta",
      {
        method: "PATCH",
        body: {
          meta: {
            name: String(nextMeta.name || ""),
            phone: String(nextMeta.phone || ""),
            last_welcome_day: String(nextMeta.lastWelcomeDay || ""),
          },
        },
      }
    );
    const data = json && json.data ? json.data : {};
    const updatedAt = String(data.updated_at || "");
    if (updatedAt) sharedThreadUpdatedAt = updatedAt;
    if (data.meta && typeof data.meta === "object") {
      sharedThreadMeta = sanitizeSharedThreadMeta(data.meta);
    }
    return true;
  }

  async function remoteMarkSharedMessagesRead(messageIds, options) {
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) return;
    const ids = (Array.isArray(messageIds) ? messageIds : [])
      .map(function (id) { return String(id || "").trim(); })
      .filter(Boolean);
    const opts = options || {};
    const metaState = sanitizeSharedThreadMeta(sharedThreadMeta);
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/messages/read",
      {
        method: "POST",
        keepalive: opts.keepalive === true,
        body: {
          message_ids: ids,
          meta: {
            name: String(metaState.name || "\u041a\u043b\u0438\u0435\u043d\u0442"),
            phone: String(metaState.phone || ""),
            last_welcome_day: String(metaState.lastWelcomeDay || ""),
          },
        },
      }
    );
    const updatedAt = String(json && json.data && json.data.updated_at || "");
    if (updatedAt) sharedThreadUpdatedAt = updatedAt;
  }

  async function uploadSharedImageAttachment(file) {
    const requestClientId = getActiveChatClientId();
    if (!requestClientId || !(file instanceof File)) return null;
    const uploadFile = await convertImageFileToWebpForChatUpload(file);
    const fd = new FormData();
    fd.append("client_id", String(requestClientId));
    fd.append(
      "file",
      uploadFile,
      String(uploadFile && uploadFile.name || toWebpFileName(file.name))
    );
    const json = await chatApiJson(CHAT_TEMP_API_BASE + "/attachment", {
      method: "POST",
      body: fd,
    });
    const attachment = json && json.data ? json.data.attachment : null;
    return isImageAttachment(attachment) ? attachment : null;
  }

  async function waitSharedThreadUpdate(sinceUpdatedAt, typingSinceUpdatedAt, timeoutMs, options) {
    const opts = options || {};
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) {
      return {
        changed: false,
        updatedAt: "",
        timeout: true,
        messageChanged: false,
        typingChanged: false,
        typing: null,
      };
    }
    const qs = new URLSearchParams({
      since: String(sinceUpdatedAt || ""),
      typing_since: String(typingSinceUpdatedAt || ""),
      timeout_ms: String(Math.max(1000, Number(timeoutMs || CHAT_THREAD_WAIT_TIMEOUT_MS))),
      _ts: String(Date.now()),
    });
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/wait?" + qs.toString(),
      { signal: opts.signal }
    );
    const data = json && json.data ? json.data : {};
    return {
      changed: data.changed === true,
      updatedAt: String(data.updated_at || ""),
      timeout: data.timeout === true,
      messageChanged: data.message_changed === true,
      typingChanged: data.typing_changed === true,
      typing: data.typing && typeof data.typing === "object" ? data.typing : null,
    };
  }

  function normalizeUnreadSnapshot(payload) {
    const data = payload && typeof payload === "object" ? payload : {};
    const totalRaw = Number(data.unread_total ?? data.total ?? 0);
    const total = Number.isFinite(totalRaw) && totalRaw > 0 ? Math.trunc(totalRaw) : 0;
    const revisionRaw = Number(data.revision || 0);
    const revision = Number.isFinite(revisionRaw) && revisionRaw > 0 ? Math.trunc(revisionRaw) : 0;
    const clientId = String(data.client_id ?? data.clientId ?? "").trim();
    return {
      clientId: clientId,
      total: total,
      revision: revision,
      updatedAt: String(data.updated_at || data.updatedAt || ""),
      changed: data.changed === true,
      timeout: data.timeout === true,
    };
  }

  async function fetchUnreadSnapshot(options) {
    const opts = options || {};
    const requestClientId = String(getActiveChatClientId() || "").trim();
    const qs = new URLSearchParams({
      _ts: String(Date.now()),
    });
    if (requestClientId) qs.set("client_id", requestClientId);
    const json = await chatApiJson(CHAT_TEMP_API_BASE + "/unread?" + qs.toString(), {
      signal: opts.signal,
    });
    return normalizeUnreadSnapshot(json && json.data ? json.data : {});
  }

  function refreshUnreadSnapshot(options) {
    if (!chatRuntimeSettings.isEnabled) return Promise.resolve(null);
    if (isSupportChatOpen()) return Promise.resolve(null);
    if (unreadSnapshotRefreshPromise) return unreadSnapshotRefreshPromise;
    const opts = options || {};
    unreadSnapshotRefreshPromise = fetchUnreadSnapshot({ signal: opts.signal })
      .then(function (snapshot) {
        return applyUnreadSnapshot(snapshot, { notify: opts.notify === true });
      })
      .catch(function () {
        return null;
      })
      .finally(function () {
        unreadSnapshotRefreshPromise = null;
      });
    return unreadSnapshotRefreshPromise;
  }

  async function waitUnreadSnapshotChange(options) {
    const opts = options || {};
    const requestClientId = String(getActiveChatClientId() || "").trim();
    const timeoutMs = Math.max(
      1000,
      Number(opts.timeoutMs || opts.timeout || CHAT_UNREAD_WAIT_TIMEOUT_MS)
    );
    const qs = new URLSearchParams({
      since_total: String(Math.max(0, Number(unreadServerTotal || 0))),
      since_revision: String(Math.max(0, Number(unreadServerRevision || 0))),
      timeout_ms: String(timeoutMs),
      _ts: String(Date.now()),
    });
    if (requestClientId) qs.set("client_id", requestClientId);
    const json = await chatApiJson(CHAT_TEMP_API_BASE + "/unread/wait?" + qs.toString(), {
      signal: opts.signal,
    });
    return normalizeUnreadSnapshot(json && json.data ? json.data : {});
  }

  function maybeNotifyUnreadIncrease(previousTotal, nextTotal) {
    const prev = Math.max(0, Number(previousTotal || 0));
    const next = Math.max(0, Number(nextTotal || 0));
    if (!unreadStatePrimed) return;
    if (next <= prev) return;
    if (shouldSuppressIncomingAlertsNow()) return;
    if (isSupportChatOpen()) return;

    const now = Date.now();
    if (now - messageAlertLastAt < CHAT_MESSAGE_ALERT_COOLDOWN_MS) return;
    messageAlertLastAt = now;
    playMessageAlertSound();

    if (!isTabForegroundActive()) {
      if (shouldSuppressLocalBrowserNotification()) return;
      showIncomingMessageBrowserNotification(
        getCompanyAuthorName(),
        "\u041e\u0442\u043a\u0440\u043e\u0439\u0442\u0435 \u0447\u0430\u0442, \u0447\u0442\u043e\u0431\u044b \u043e\u0442\u0432\u0435\u0442\u0438\u0442\u044c."
      );
    }
  }

  function applyUnreadSnapshot(snapshot, options) {
    const opts = options || {};
    const normalized = normalizeUnreadSnapshot(snapshot || {});
    const prevTotal = Math.max(0, Number(unreadServerTotal || 0));
    unreadServerTotal = normalized.total;
    unreadServerRevision = normalized.revision;
    unreadServerUpdatedAt = normalized.updatedAt;
    if (opts.notify !== false) {
      maybeNotifyUnreadIncrease(prevTotal, normalized.total);
    }
    unreadStatePrimed = true;
    renderUnreadBadge(liveEntries);
    return normalized;
  }

  function mergeSharedEntryLists(olderEntries, newerEntries) {
    const out = [];
    const indexById = new Map();

    const appendEntry = function (entry, replaceExisting) {
      if (!entry || typeof entry !== "object") return;
      const id = String(entry.id || "").trim();
      if (!id) return;
      if (indexById.has(id)) {
        if (replaceExisting === true) {
          out[indexById.get(id)] = entry;
        }
        return;
      }
      indexById.set(id, out.length);
      out.push(entry);
    };

    (Array.isArray(olderEntries) ? olderEntries : []).forEach(function (entry) {
      appendEntry(entry, false);
    });
    (Array.isArray(newerEntries) ? newerEntries : []).forEach(function (entry) {
      appendEntry(entry, true);
    });

    return out;
  }

  function updateSharedHistoryStateFromPage(rawPage) {
    if (!rawPage || typeof rawPage !== "object") return;
    if (Object.prototype.hasOwnProperty.call(rawPage, "hasMore")) {
      sharedHistoryHasMore = rawPage.hasMore === true;
    }
    if (Object.prototype.hasOwnProperty.call(rawPage, "nextBeforeId")) {
      const nextBeforeIdRaw = Number(rawPage.nextBeforeId || 0);
      sharedHistoryNextBeforeId = Number.isFinite(nextBeforeIdRaw) && nextBeforeIdRaw > 0
        ? Math.trunc(nextBeforeIdRaw)
        : null;
    }
  }

  function toSharedThreadPageLimit(rawValue) {
    const n = Number(rawValue);
    if (!Number.isFinite(n) || n <= 0) return CHAT_THREAD_PAGE_SIZE;
    return Math.max(1, Math.min(CHAT_THREAD_PAGE_MAX_SIZE, Math.trunc(n)));
  }

  async function fetchSharedThreadPageFromServer(options) {
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) return null;
    const opts = options || {};
    const limit = toSharedThreadPageLimit(opts.limit);
    const beforeIdRaw = Number(opts.beforeId || 0);
    const beforeId = Number.isFinite(beforeIdRaw) && beforeIdRaw > 0 ? Math.trunc(beforeIdRaw) : 0;
    const qs = new URLSearchParams({
      _ts: String(Date.now()),
      limit: String(limit),
    });
    if (beforeId > 0) qs.set("before_id", String(beforeId));

    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "?" + qs.toString()
    );
    if (requestClientId !== getActiveChatClientId()) return null;

    const payload = json && json.data ? json.data : {};
    const page = payload.page && typeof payload.page === "object" ? payload.page : {};
    const nextBeforeIdRaw = Number(page.next_before_id || payload.next_before_id || 0);

    return {
      clientId: requestClientId,
      updatedAt: String(payload.updated_at || ""),
      meta: sanitizeSharedThreadMeta(payload.meta),
      messages: Array.isArray(payload.messages) ? payload.messages : [],
      page: {
        hasMore: page.has_more === true || payload.has_more === true,
        nextBeforeId: Number.isFinite(nextBeforeIdRaw) && nextBeforeIdRaw > 0
          ? Math.trunc(nextBeforeIdRaw)
          : null,
      },
    };
  }

  function applySharedRemoteEntries(mappedEntries, updatedAt, options) {
    const opts = options || {};
    const appendOlder = opts.appendOlder === true;
    const preserveHistory = opts.preserveHistory === true && !appendOlder;
    const incomingEntries = applyPendingReactionOverridesToEntries(Array.isArray(mappedEntries) ? mappedEntries : []);
    if (notificationChatWait && notificationChatHasReply(notificationChatWait.message, incomingEntries)) {
      pauseNotificationChatWait();
      notificationChatWait = null;
    }
    const currentEntries = Array.isArray(liveEntries) ? liveEntries : [];
    const deferred=mergeSharedEntryLists(readDeferredChatMessages(),currentEntries.filter(entry=>entry._localAuto===true));
    let entries = appendOlder
      ? mergeSharedEntryLists(incomingEntries, currentEntries)
      : preserveHistory
        ? mergeSharedEntryLists(currentEntries, incomingEntries)
        : incomingEntries;
    if (!appendOlder && !preserveHistory) {
      entries = mergeProtectedLocalOutgoingEntries(entries, currentEntries);
    }
    entries=mergeSharedEntryLists(entries,deferred);
    const remoteUpdatedAt = String(updatedAt || "");
    if (appendOlder || !preserveHistory) {
      updateSharedHistoryStateFromPage(opts.page);
    }

    pruneLocalHiddenMessageIds(baseEntries.concat(entries));
    const readReceiptState = applyReadReceiptsToAgentEntries(entries);
    const deliveryStateChanged = !!(readReceiptState && readReceiptState.changed);
    const readChangedIds = Array.isArray(readReceiptState && readReceiptState.readIds)
      ? readReceiptState.readIds
      : [];
    unreadServerTotal = getUnreadAgentCount(entries);
    unreadStatePrimed = true;
    renderUnreadBadge(entries);
    const sameThread = stableSerialize(currentEntries) === stableSerialize(entries);
    const hasPendingLocalSave = sharedMutationPendingCount > 0;
    const localChangedDuringRequest = opts.localChangedDuringRequest === true;
    const remoteIsNewer = compareIsoDates(remoteUpdatedAt, sharedThreadUpdatedAt) > 0;

    if (!opts.force && !sameThread) {
      if (hasPendingLocalSave) return false;
      if (localChangedDuringRequest && !remoteIsNewer) return false;
    }

    if (!opts.force && sameThread && sharedThreadUpdatedAt === remoteUpdatedAt) {
      hasLoadedSharedThreadOnce = true;
      if (readChangedIds.length) {
        enqueueSharedMutation(function () { return remoteMarkSharedMessagesRead(readChangedIds); });
      }
      return false;
    }

    const previousMessageIds = new Set(
      (Array.isArray(liveEntries) ? liveEntries : [])
        .filter(function (entry) { return entry && entry.type === "message"; })
        .map(function (entry) { return String(entry.id || ""); })
        .filter(Boolean)
    );
    const previousLatestAgentCreatedAt = (Array.isArray(liveEntries) ? liveEntries : [])
      .filter(function (entry) { return entry && entry.type === "message" && entry.role === "agent"; })
      .map(function (entry) { return String(entry.createdAt || ""); })
      .filter(Boolean)
      .reduce(function (latest, isoValue) {
        if (!latest) return isoValue;
        return compareIsoDates(isoValue, latest) > 0 ? isoValue : latest;
      }, "");
    const appendedAgentEntries = appendOlder || opts.skipIncomingNotify === true
      ? []
      : entries
        .filter(function (entry) {
          return entry && entry.type === "message" && entry.role === "agent";
        })
        .filter(function (entry) {
          const id = String(entry && entry.id || "");
          return id && !previousMessageIds.has(id);
        });
    const notifiableAgentEntries = appendedAgentEntries.filter(function (entry) {
      if (!entry || !previousLatestAgentCreatedAt) return true;
      const entryCreatedAt = String(entry.createdAt || "");
      if (!entryCreatedAt) return true;
      return compareIsoDates(entryCreatedAt, previousLatestAgentCreatedAt) >= 0;
    });
    const notifiableAgentMessageIds = notifiableAgentEntries
      .map(function (entry) { return String(entry && entry.id || ""); })
      .filter(Boolean);
    const notifiableAgentIdSet = new Set(notifiableAgentMessageIds);
    const latestIncomingAgentEntry = notifiableAgentMessageIds.length
      ? entries
        .slice()
        .reverse()
        .find(function (entry) {
          return entry
            && entry.type === "message"
            && entry.role === "agent"
            && notifiableAgentIdSet.has(String(entry.id || ""));
        }) || null
      : null;

    const prevTop = feed.scrollTop;
    const isChatOpen = isSupportChatOpen();
    const wasPinnedToBottom = isChatOpen ? shouldKeepFeedPinnedToBottom() : false;
    const pendingPushFocusBeforeRender = pendingPushMessageFocus
      && typeof pendingPushMessageFocus === "object"
      ? {
          clientId: String(pendingPushMessageFocus.clientId || "").trim(),
          messageId: String(pendingPushMessageFocus.messageId || "").trim(),
        }
      : null;
    liveEntries = entries;
    updateNotificationChatWait();
    sharedThreadUpdatedAt = remoteUpdatedAt;
    renderThread();
    const hasIncomingAgentMessages = hasLoadedSharedThreadOnce && notifiableAgentMessageIds.length > 0;
    if (hasIncomingAgentMessages) {
      applyPeerTypingState(null, { forceInactive: true });
      maybeNotifyIncomingAgentMessage(latestIncomingAgentEntry);
    }
    const canRestorePushFocus = pendingPushFocusBeforeRender
      && pendingPushFocusBeforeRender.messageId
      && (
        !pendingPushFocusBeforeRender.clientId
        || pendingPushFocusBeforeRender.clientId === String(getActiveChatClientId() || "").trim()
      );
    const shouldKeepBottomPinned = isChatOpen && wasPinnedToBottom && !canRestorePushFocus;
    if (shouldKeepBottomPinned) {
      scrollToBottom(false);
    } else {
      feed.scrollTop = prevTop;
      updateScrollDownButton();
    }
    if (canRestorePushFocus) {
      const restoredFocus = scrollToMessage(pendingPushFocusBeforeRender.messageId, {
        placement: "bottom",
        behavior: "auto",
        bottomGapPx: CHAT_MESSAGE_JUMP_BOTTOM_GAP_PX,
      });
      if (restoredFocus) {
        pendingPushMessageFocus = null;
        clearPendingFeedRestoreState();
      }
    }
    tryApplyPendingFeedRestoreState();
    updateScrollDownButton();
    if (isChatOpen && hasIncomingAgentMessages) {
      addPendingFeedMessageIds(notifiableAgentMessageIds);
    }
    hasLoadedSharedThreadOnce = true;
    if (readChangedIds.length) {
      enqueueSharedMutation(function () { return remoteMarkSharedMessagesRead(readChangedIds); });
    }
    return true;
  }

  async function pullSharedThreadFromServer(options) {
    if (sharedPullInFlight) return false;
    if (sharedHistoryLoading) return false;
    const localMutationVersionBeforePull = sharedThreadMutationVersion;
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) return false;
    sharedPullInFlight = true;
    try {
      const opts = options || {};
      const snapshot = await fetchSharedThreadPageFromServer({
        limit: opts.limit,
      });
      if (!snapshot || requestClientId !== getActiveChatClientId()) return false;
      const updatedAt = String(snapshot.updatedAt || "");
      const rawSnapshotName = String(snapshot && snapshot.meta && snapshot.meta.name || "").trim();
      const shouldRepairGuestMeta = (
        chatClientProfile
        && chatClientProfile.isGuest !== true
        && (!rawSnapshotName || isGuestLikeName(rawSnapshotName))
      );
      sharedThreadMeta = sanitizeSharedThreadMeta(snapshot.meta);
      if (shouldRepairGuestMeta) {
        const syncMetaSnapshot = sanitizeSharedThreadMeta(sharedThreadMeta);
        enqueueSharedMutation(function () {
          if (String(requestClientId) !== String(getActiveChatClientId() || "")) return Promise.resolve();
          return remotePatchSharedMeta({
            name: String(syncMetaSnapshot.name || ""),
            phone: String(syncMetaSnapshot.phone || ""),
            lastWelcomeDay: String(syncMetaSnapshot.lastWelcomeDay || ""),
          });
        });
      }

      const remoteMessages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
      const mappedEntries = remoteMessages
        .map(mapSharedMessageToEntry)
        .filter(Boolean);
      const localChangedDuringRequest = sharedThreadMutationVersion !== localMutationVersionBeforePull;
      const preserveHistory = opts.force === true
        ? false
        : (opts.preserveHistory !== false && Array.isArray(liveEntries) && liveEntries.length > 0);
      return applySharedRemoteEntries(mappedEntries, updatedAt, {
        ...opts,
        localChangedDuringRequest,
        preserveHistory,
        page: snapshot.page,
      });
    } finally {
      sharedPullInFlight = false;
    }
  }

  async function loadOlderSharedMessagesFromServer(options) {
    if (sharedPullInFlight) return false;
    if (sharedHistoryLoading) return false;
    if (sharedHistoryHasMore !== true) return false;

    const beforeId = Number(sharedHistoryNextBeforeId || 0);
    if (!Number.isFinite(beforeId) || beforeId <= 0) return false;

    sharedHistoryLoading = true;
    try {
      const opts = options || {};
      const snapshot = await fetchSharedThreadPageFromServer({
        limit: opts.limit,
        beforeId: beforeId,
      });
      if (!snapshot) return false;
      const mappedEntries = (Array.isArray(snapshot.messages) ? snapshot.messages : [])
        .map(mapSharedMessageToEntry)
        .filter(Boolean);
      sharedThreadMeta = sanitizeSharedThreadMeta(snapshot.meta);
      return applySharedRemoteEntries(mappedEntries, String(snapshot.updatedAt || ""), {
        ...opts,
        appendOlder: true,
        force: true,
        skipIncomingNotify: true,
        page: snapshot.page,
      });
    } finally {
      sharedHistoryLoading = false;
    }
  }

  async function fetchSharedThreadMetaFromServer() {
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) return null;
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE + "/thread/" + encodeURIComponent(requestClientId) + "/meta?_ts=" + Date.now()
    );
    if (requestClientId !== getActiveChatClientId()) return null;
    const payload = json && json.data ? json.data : {};
    return {
      clientId: requestClientId,
      updatedAt: String(payload.updated_at || ""),
    };
  }

  async function fetchSharedThreadDiffFromServer(sinceUpdatedAt) {
    const since = String(sinceUpdatedAt || "").trim();
    if (!since) return null;
    const requestClientId = getActiveChatClientId();
    if (!requestClientId) return null;
    const json = await chatApiJson(
      CHAT_TEMP_API_BASE
      + "/thread/" + encodeURIComponent(requestClientId)
      + "/diff?since=" + encodeURIComponent(since)
      + "&_ts=" + Date.now()
    );
    if (requestClientId !== getActiveChatClientId()) return null;
    const payload = json && json.data ? json.data : {};
    return {
      clientId: requestClientId,
      updatedAt: String(payload.updated_at || ""),
      messageCount: Number(payload.message_count || 0),
      messages: Array.isArray(payload.messages) ? payload.messages : [],
    };
  }

  function applySharedThreadDiff(diff, options) {
    const opts = options || {};
    if (!diff || typeof diff !== "object") return null;

    const previousMessages = (Array.isArray(liveEntries) ? liveEntries : [])
      .filter(function (entry) { return entry && entry.type === "message"; });
    const expectedCount = Number(diff.messageCount);
    if (Number.isFinite(expectedCount) && expectedCount >= 0 && expectedCount < previousMessages.length) {
      return null;
    }

    const changedMessages = Array.isArray(diff.messages) ? diff.messages : [];
    if (!changedMessages.length) {
      if (diff.updatedAt) sharedThreadUpdatedAt = String(diff.updatedAt);
      return false;
    }

    const byId = new Map();
    previousMessages.forEach(function (entry) {
      const id = String(entry && entry.id || "");
      if (!id) return;
      byId.set(id, entry);
    });
    changedMessages.forEach(function (rawMessage) {
      const mapped = mapSharedMessageToEntry(rawMessage);
      if (!mapped) return;
      const id = String(mapped.id || "");
      if (!id) return;
      byId.set(id, mapped);
    });

    const mergedEntries = Array.from(byId.values()).sort(function (a, b) {
      return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    });

    if (Number.isFinite(expectedCount) && expectedCount >= 0 && expectedCount !== mergedEntries.length) {
      return null;
    }

    return applySharedRemoteEntries(mergedEntries, String(diff.updatedAt || ""), opts);
  }

  async function pullSharedThreadFromServerIfChanged(options) {
    const opts = options || {};
    if (opts.force === true) {
      return pullSharedThreadFromServer({
        ...opts,
        preserveHistory: opts.signalHint === true ? false : opts.preserveHistory,
      });
    }

    try {
      const meta = await fetchSharedThreadMetaFromServer();
      if (!meta || meta.clientId !== getActiveChatClientId()) return false;
      const remoteUpdatedAt = String(meta && meta.updatedAt || "");
      const knownUpdatedAt = String(sharedThreadUpdatedAt || "");
      const preferSignalDiff = opts.signalHint === true;
      if (!preferSignalDiff && remoteUpdatedAt && knownUpdatedAt && remoteUpdatedAt === knownUpdatedAt) {
        return false;
      }
      if (!preferSignalDiff && !remoteUpdatedAt && !knownUpdatedAt) {
        return false;
      }

      if (knownUpdatedAt) {
        const mutationVersionBefore = sharedThreadMutationVersion;
        try {
          const diff = await fetchSharedThreadDiffFromServer(knownUpdatedAt);
          if (diff) {
            if (diff.clientId !== getActiveChatClientId()) return false;
            const localChangedDuringRequest = sharedThreadMutationVersion !== mutationVersionBefore;
            const applied = applySharedThreadDiff(diff, { ...opts, localChangedDuringRequest });
            if (applied !== null) {
              // For SSE-triggered updates prefer correctness: if diff says "no changes",
              // force full pull because deletions may be represented only by count shrink.
              if (!(applied === false && opts.signalHint === true)) return applied;
            }
          }
        } catch {}
      }

      return pullSharedThreadFromServer({
        ...opts,
        preserveHistory: opts.signalHint === true ? false : opts.preserveHistory,
      });
    } catch {
      return pullSharedThreadFromServer({
        ...opts,
        preserveHistory: opts.signalHint === true ? false : opts.preserveHistory,
      });
    }
  }

  function startSharedThreadPolling() {
    if (!isSupportChatOpen()) return;
    if (CHAT_SSE_ENABLED) {
      stopUnreadSseConnection();
      startSharedThreadSseConnection();
      return;
    }
    if (sharedThreadWaitLoopStarted) return;
    sharedThreadWaitLoopStarted = true;
    sharedThreadWaitLoopToken += 1;
    const loopToken = sharedThreadWaitLoopToken;

    (async function runSharedThreadWaitLoop() {
      while (sharedThreadWaitLoopStarted && loopToken === sharedThreadWaitLoopToken) {
        if (!isSupportChatOpen()) {
          await sleepMs(CHAT_THREAD_WAIT_RETRY_MS);
          continue;
        }
        if (!isChatTabActiveForRead()) {
          await sleepMs(CHAT_THREAD_WAIT_RETRY_MS);
          continue;
        }
        refreshChatClientProfileIfNeeded({ pull: false });
        const activeClientId = getActiveChatClientId();
        if (!activeClientId) {
          await sleepMs(CHAT_THREAD_WAIT_RETRY_MS);
          continue;
        }

        try {
          const knownUpdatedAt = String(sharedThreadUpdatedAt || "");
          const knownTypingUpdatedAt = String(peerTypingUpdatedAt || "");
          const waitAbortController = new AbortController();
          sharedThreadWaitAbortController = waitAbortController;
          const waited = await waitSharedThreadUpdate(
            knownUpdatedAt,
            knownTypingUpdatedAt,
            CHAT_THREAD_WAIT_TIMEOUT_MS,
            { signal: waitAbortController.signal }
          );
          if (sharedThreadWaitAbortController === waitAbortController) {
            sharedThreadWaitAbortController = null;
          }
          if (!sharedThreadWaitLoopStarted || loopToken !== sharedThreadWaitLoopToken) break;
          if (String(activeClientId) !== String(getActiveChatClientId())) continue;
          if (waited.typing && typeof waited.typing === "object") {
            applyPeerTypingState(waited.typing);
          }
          const messageChanged = waited.messageChanged === true
            || (
              waited.messageChanged !== false
              && waited.changed === true
              && waited.typingChanged !== true
            )
            || (waited.updatedAt && waited.updatedAt !== knownUpdatedAt);
          const shouldPullThread = messageChanged || (waited.timeout !== true && waited.typingChanged !== true);
          if (shouldPullThread) {
            await pullSharedThreadFromServerIfChanged({ force: true }).catch(function () {});
          }
        } catch (err) {
          if (isAbortRequestError(err)) break;
          await sleepMs(CHAT_THREAD_WAIT_RETRY_MS);
        } finally {
          sharedThreadWaitAbortController = null;
        }
      }
    })().catch(function () {});
  }

  function stopSharedThreadPolling() {
    stopSharedThreadSseConnection();
    if (!sharedThreadWaitLoopStarted) return;
    sharedThreadWaitLoopStarted = false;
    sharedThreadWaitLoopToken += 1;
    if (sharedThreadWaitAbortController) {
      try { sharedThreadWaitAbortController.abort(); } catch {}
      sharedThreadWaitAbortController = null;
    }
  }

  function stopUnreadPolling() {
    stopUnreadSseConnection();
    if (!unreadWaitLoopStarted) return;
    unreadWaitLoopStarted = false;
    unreadWaitLoopToken += 1;
    if (unreadWaitAbortController) {
      try { unreadWaitAbortController.abort(); } catch {}
      unreadWaitAbortController = null;
    }
  }

  function startUnreadPolling(options) {
    const opts = options || {};
    if (!chatRuntimeSettings.isEnabled) return;
    if (isSupportChatOpen()) return;
    if (opts.forceRefresh === true || !unreadStatePrimed) {
      refreshUnreadSnapshot({ notify: false }).catch(function () {});
    }
    if (CHAT_SSE_ENABLED) {
      stopSharedThreadSseConnection();
      startUnreadSseConnection();
      return;
    }
    if (unreadWaitLoopStarted) return;
    unreadWaitLoopStarted = true;
    unreadWaitLoopToken += 1;
    const loopToken = unreadWaitLoopToken;

    (async function runUnreadWaitLoop() {
      if (!unreadStatePrimed) {
        try {
          await refreshUnreadSnapshot({ notify: false });
          if (!unreadWaitLoopStarted || loopToken !== unreadWaitLoopToken) return;
        } catch {}
      }

      while (unreadWaitLoopStarted && loopToken === unreadWaitLoopToken) {
        if (isSupportChatOpen()) {
          await sleepMs(CHAT_UNREAD_WAIT_RETRY_MS);
          continue;
        }
        try {
          const waitAbortController = new AbortController();
          unreadWaitAbortController = waitAbortController;
          const waited = await waitUnreadSnapshotChange({
            timeoutMs: CHAT_UNREAD_WAIT_TIMEOUT_MS,
            signal: waitAbortController.signal,
          });
          if (unreadWaitAbortController === waitAbortController) {
            unreadWaitAbortController = null;
          }
          if (!unreadWaitLoopStarted || loopToken !== unreadWaitLoopToken) break;
          applyUnreadSnapshot(waited, { notify: true });
        } catch (err) {
          if (isAbortRequestError(err)) break;
          await sleepMs(CHAT_UNREAD_WAIT_RETRY_MS);
        } finally {
          unreadWaitAbortController = null;
        }
      }
    })().catch(function () {});
  }

  function syncVisibleChatReadState(options) {
    const opts = options || {};
    const forceRead = opts.force === true;
    if (!forceRead && !isSupportChatOpen()) return false;
    if (!forceRead && !isChatTabActiveForRead()) return false;
    if (!forceRead && pendingFeedRestoreState && typeof pendingFeedRestoreState === "object") return false;
    const keepBottom = opts.preserveViewport === true ? false : shouldKeepFeedPinnedToBottom();
    const prevTop = feed.scrollTop;
    const readIdsToMark = forceRead
      ? collectUnreadAgentMessageIds(liveEntries)
      : collectVisibleUnreadAgentMessageIds(liveEntries);
    const readState = applyReadReceiptsToAgentEntries(liveEntries, {
      force: forceRead,
      messageIds: readIdsToMark,
    });
    const changed = !!(readState && readState.changed);
    const readIds = Array.isArray(readState && readState.readIds) ? readState.readIds : [];
    const immediateRemote = opts.flushRemote === true;
    renderUnreadBadge(liveEntries);
    if (!changed) return false;
    markSharedThreadMutated();
    renderThread();
    if (keepBottom) {
      scrollToBottom(false);
    } else {
      feed.scrollTop = prevTop;
      saveFeedScrollPosition({ force: true });
      updateScrollDownButton();
    }
    if (readIds.length) {
      if (immediateRemote) {
        remoteMarkSharedMessagesRead(readIds, { keepalive: true }).catch(function () {
          enqueueSharedMutation(function () {
            return remoteMarkSharedMessagesRead(readIds);
          });
        });
      } else {
        enqueueSharedMutation(function () {
          return remoteMarkSharedMessagesRead(readIds);
        });
      }
    }
    return true;
  }

  function emojiToAssetCode(emoji) {
    return Array.from(String(emoji || ""))
      .map(function (char) { return char.codePointAt(0); })
      .filter(function (cp) { return Number.isFinite(cp) && cp > 0; })
      .map(function (cp) { return cp.toString(16).toLowerCase(); })
      .join("-");
  }

  function getEmojiAssetUrl(emoji) {
    const code = emojiToAssetCode(emoji);
    return code ? EMOJI_ASSET_BASE_URL + "/" + code + ".png" : "";
  }

  function preloadEmojiAtlas() {
    if (EMOJI_NATIVE_RENDER_ONLY) return;
    if (shouldUseNativeMobileEmojiKeyboard()) return;
    if (!EMOJI_ATLAS_ENABLED || emojiAtlasPreloadStarted) return;
    emojiAtlasPreloadStarted = true;
    ensureEmojiAtlasRuntimeUrl().then(function (url) {
      const img = new Image();
      img.decoding = "async";
      img.src = url || EMOJI_ATLAS_URL;
    }).catch(function () {});
  }

  async function ensureEmojiAtlasRuntimeUrl() {
    if (emojiAtlasRuntimeUrl) return emojiAtlasRuntimeUrl;
    try {
      if (!("caches" in window)) return EMOJI_ATLAS_URL;
      const cache = await caches.open(EMOJI_ATLAS_CACHE_NAME);
      let response = await cache.match(EMOJI_ATLAS_URL, { ignoreSearch: false });
      if (!response || !response.ok) {
        response = await fetch(EMOJI_ATLAS_URL, { cache: "force-cache" });
        if (response && response.ok) {
          try { await cache.put(EMOJI_ATLAS_URL, response.clone()); } catch {}
        }
      }
      if (!response || !response.ok) return EMOJI_ATLAS_URL;
      const blob = await response.blob();
      if (!blob || !blob.size) return EMOJI_ATLAS_URL;
      emojiAtlasRuntimeUrl = URL.createObjectURL(blob);
      return emojiAtlasRuntimeUrl;
    } catch {
      return EMOJI_ATLAS_URL;
    }
  }

  function getEmojiAtlasPosition(emoji) {
    if (!EMOJI_ATLAS_ENABLED) return null;
    const key = normalizeEmojiAtlasKey(emoji);
    if (!key) return null;
    const index = EMOJI_ATLAS_INDEX_BY_KEY[key];
    if (!Number.isFinite(index) || index < 0) return null;
    return {
      row: Math.floor(index / EMOJI_ATLAS_COLUMNS),
      col: index % EMOJI_ATLAS_COLUMNS,
    };
  }

  function getEmojiAtlasRenderCellSize(glyphClassName) {
    const cls = String(glyphClassName || "");
    if (!cls) return 24;
    if (cls.indexOf("shop-company-chat-emoji-glyph--reaction") !== -1) return 21;
    if (cls.indexOf("shop-company-chat-emoji-glyph--pill") !== -1) return 26;
    if (cls.indexOf("shop-company-chat-emoji-glyph--composer") !== -1) return 30;
    if (cls.indexOf("shop-company-chat-emoji-glyph--picker") !== -1) return 24;
    if (
      cls.indexOf("shop-company-chat-emoji-glyph--input-inline") !== -1
      || cls.indexOf("shop-company-chat-emoji-glyph--preview") !== -1
    ) {
      return null;
    }
    return 24;
  }

  function shouldPreferEmojiAssetGlyph(glyphClassName, emojiValue) {
    const cls = String(glyphClassName || "");
    const isCompactReactionGlyph = (
      cls.indexOf("shop-company-chat-emoji-glyph--pill") !== -1
      || cls.indexOf("shop-company-chat-emoji-glyph--reaction") !== -1
    );
    if (!isCompactReactionGlyph) return false;
    return true;
  }

  function createEmojiAtlasGlyph(glyphClassName, emojiValue) {
    if (EMOJI_NATIVE_RENDER_ONLY) return null;
    if (shouldPreferEmojiAssetGlyph(glyphClassName, emojiValue)) return null;
    const pos = getEmojiAtlasPosition(emojiValue);
    if (!pos) return null;
    const xPercent = EMOJI_ATLAS_COLUMNS > 1 ? (pos.col / (EMOJI_ATLAS_COLUMNS - 1)) * 100 : 0;
    const yPercent = EMOJI_ATLAS_ROWS > 1 ? (pos.row / (EMOJI_ATLAS_ROWS - 1)) * 100 : 0;

    const glyph = document.createElement("span");
    glyph.className = String(glyphClassName || "");
    const atlasUrl = emojiAtlasRuntimeUrl || EMOJI_ATLAS_URL;
    glyph.style.backgroundImage = 'url("' + atlasUrl + '")';
    glyph.style.backgroundRepeat = "no-repeat";
    glyph.style.backgroundSize = String(EMOJI_ATLAS_COLUMNS * 100) + "% " + String(EMOJI_ATLAS_ROWS * 100) + "%";
    glyph.style.backgroundPosition = String(xPercent) + "% " + String(yPercent) + "%";
    glyph.setAttribute("aria-hidden", "true");
    return glyph;
  }

  function createEmojiAssetGlyph(glyphClassName, emojiValue) {
    if (EMOJI_NATIVE_RENDER_ONLY) return null;
    const assetUrl = getEmojiAssetUrl(emojiValue);
    if (!assetUrl) return null;
    const glyph = document.createElement("span");
    glyph.className = String(glyphClassName || "");
    glyph.style.backgroundImage = 'url("' + assetUrl + '")';
    glyph.style.backgroundRepeat = "no-repeat";
    glyph.style.backgroundSize = "contain";
    glyph.style.backgroundPosition = "center";
    glyph.setAttribute("aria-hidden", "true");
    return glyph;
  }

  function activateNativeEmojiFallback() {
    if (emojiAssetsState === "fallback") return;
    emojiAssetsState = "fallback";

    renderEmojiPicker();
    normalizeQuickReactionButtons();
    decorateComposerEmojiControls();

    const prevTop = feed ? feed.scrollTop : 0;
    renderThread();
    if (feed) feed.scrollTop = prevTop;
    updateScrollDownButton();
    syncComposerRichPreview({});
  }

  function probeEmojiAssetsAvailability() {
    if (EMOJI_NATIVE_RENDER_ONLY) {
      emojiAssetsState = "fallback";
      return;
    }
    const src = getEmojiAssetUrl("\u{1F642}");
    if (!src) {
      emojiAssetsState = "fallback";
      return;
    }
    const probe = new Image();
    probe.onload = function () {
      if (emojiAssetsState !== "fallback") emojiAssetsState = "ok";
    };
    probe.onerror = function () {
      activateNativeEmojiFallback();
    };
    probe.src = src;
  }

  function appendNativeEmojiGlyph(host, glyphValue, className) {
    if (!host) return;
    const val = String(glyphValue || "");
    if (!val) return;
    const cls = String(className || "");
    const atlasGlyph = createEmojiAtlasGlyph(cls, val);
    if (atlasGlyph) {
      host.appendChild(atlasGlyph);
      return;
    }
    const assetGlyph = createEmojiAssetGlyph(cls, val);
    if (assetGlyph) {
      host.appendChild(assetGlyph);
      return;
    }
    host.appendChild(document.createTextNode(val));
  }

  function setEmojiGlyph(target, emoji, glyphClassName) {
    if (!target) return;
    const value = String(emoji || "");
    target.textContent = "";
    appendNativeEmojiGlyph(target, value, glyphClassName);
  }

  const emojiGraphemeSegmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("ru", { granularity: "grapheme" })
    : null;

  function segmentGraphemes(value) {
    const text = String(value || "");
    if (!text) return [];
    if (!emojiGraphemeSegmenter) return Array.from(text);
    return Array.from(emojiGraphemeSegmenter.segment(text), function (part) { return part.segment; });
  }

  function isEmojiGrapheme(segment) {
    const chars = Array.from(String(segment || ""));
    if (!chars.length) return false;
    const codePoints = chars
      .map(function (ch) { return ch.codePointAt(0); })
      .filter(function (cp) { return Number.isFinite(cp) && cp > 0; });
    if (!codePoints.length) return false;

    const hasKeycapMarker = codePoints.includes(0x20e3);
    let hasEmojiBase = false;

    for (const cp of codePoints) {
      const isEmojiBase = (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x2600 && cp <= 0x27bf);
      const isJoinOrVariation = cp === 0x200d || cp === 0xfe0f || cp === 0x20e3;
      const isKeycapBase = hasKeycapMarker && ((cp >= 0x30 && cp <= 0x39) || cp === 0x23 || cp === 0x2a);

      if (isEmojiBase || isKeycapBase) {
        hasEmojiBase = true;
        continue;
      }
      if (isJoinOrVariation) continue;
      return false;
    }

    return hasEmojiBase;
  }

  function renderEmojiMessageText(target, text, glyphClassName) {
    if (!target) return;
    target.textContent = "";
    const lines = String(text || "").split("\n");

    lines.forEach(function (line, lineIndex) {
      const segments = segmentGraphemes(line);
      segments.forEach(function (segment) {
        if (isEmojiGrapheme(segment)) {
          appendNativeEmojiGlyph(target, segment, glyphClassName);
          return;
        }
        target.appendChild(document.createTextNode(segment));
      });
      if (lineIndex < lines.length - 1) target.appendChild(document.createElement("br"));
    });
  }

  function trimAutoLinkTrailingPunctuation(value) {
    let core = String(value || "");
    let trailing = "";
    const closingToOpening = {
      ")": "(",
      "]": "[",
      "}": "{",
    };

    while (core) {
      const lastChar = core.slice(-1);
      if (/[.,!?;:]/.test(lastChar)) {
        trailing = lastChar + trailing;
        core = core.slice(0, -1);
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(closingToOpening, lastChar)) {
        const openChar = closingToOpening[lastChar];
        const openCount = core.split(openChar).length - 1;
        const closeCount = core.split(lastChar).length - 1;
        if (closeCount > openCount) {
          trailing = lastChar + trailing;
          core = core.slice(0, -1);
          continue;
        }
      }
      break;
    }

    return core
      ? { core: core, trailing: trailing }
      : { core: String(value || ""), trailing: "" };
  }

  function isPhoneAutoLinkValue(value) {
    const raw = String(value || "");
    if (!raw || /[a-z]/i.test(raw)) return false;
    const digits = raw.replace(/\D+/g, "");
    return digits.length >= 10 && digits.length <= 15;
  }

  function isBareDomainAutoLinkValue(value) {
    const raw = String(value || "").trim();
    if (!raw) return false;
    return CHAT_BARE_DOMAIN_AUTO_LINK_PATTERN.test(raw);
  }

  function isBareDomainAutoLinkBoundarySafe(source, startIndex) {
    const text = String(source || "");
    const index = Math.max(0, Number(startIndex) || 0);
    const prevChar = index > 0 ? text.slice(index - 1, index) : "";
    if (!prevChar) return true;
    return !/[@/\p{L}\p{N}_-]/u.test(prevChar);
  }

  function buildAutoLinkHref(value, options) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (isPhoneAutoLinkValue(raw)) {
      const normalized = raw
        .replace(/[^\d+]/g, "")
        .replace(/(?!^)\+/g, "");
      return normalized ? "tel:" + normalized : "";
    }
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^www\./i.test(raw)) return "https://" + raw;
    if (isBareDomainAutoLinkValue(raw)) {
      const opts = options || {};
      const source = String(opts.source || "");
      const startIndex = Number(opts.startIndex || 0);
      if (source && !isBareDomainAutoLinkBoundarySafe(source, startIndex)) return "";
      return "https://" + raw;
    }
    return "";
  }

  function appendAutoLinkedPlainText(target, text, linkClassName) {
    if (!target) return;
    const source = String(text || "");
    if (!source) return;

    CHAT_AUTO_LINK_PATTERN.lastIndex = 0;
    let cursor = 0;
    let match;

    while ((match = CHAT_AUTO_LINK_PATTERN.exec(source))) {
      const matchText = String(match[0] || "");
      const startIndex = Number(match.index || 0);
      if (startIndex > cursor) {
        target.appendChild(document.createTextNode(source.slice(cursor, startIndex)));
      }

      const trimmed = trimAutoLinkTrailingPunctuation(matchText);
      const href = buildAutoLinkHref(trimmed.core, {
        source: source,
        startIndex: startIndex,
      });
      if (href) {
        const link = document.createElement("a");
        link.className = linkClassName;
        link.href = href;
        link.textContent = trimmed.core;
        link.setAttribute("data-chat-autolink", "1");
        if (!isPhoneAutoLinkValue(trimmed.core)) {
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        }
        target.appendChild(link);
      } else {
        target.appendChild(document.createTextNode(matchText));
      }

      if (trimmed.trailing) {
        target.appendChild(document.createTextNode(trimmed.trailing));
      }

      cursor = startIndex + matchText.length;
      if (CHAT_AUTO_LINK_PATTERN.lastIndex <= startIndex) {
        CHAT_AUTO_LINK_PATTERN.lastIndex = startIndex + matchText.length;
      }
    }

    if (cursor < source.length) {
      target.appendChild(document.createTextNode(source.slice(cursor)));
    }
  }

  function renderRichMessageText(target, text, glyphClassName, linkClassName) {
    if (!target) return;
    target.textContent = "";
    const lines = String(text || "").split("\n");

    lines.forEach(function (line, lineIndex) {
      const segments = segmentGraphemes(line);
      let plainBuffer = "";

      function flushPlainBuffer() {
        if (!plainBuffer) return;
        appendAutoLinkedPlainText(target, plainBuffer, linkClassName);
        plainBuffer = "";
      }

      segments.forEach(function (segment) {
        if (isEmojiGrapheme(segment)) {
          flushPlainBuffer();
          appendNativeEmojiGlyph(target, segment, glyphClassName);
          return;
        }
        plainBuffer += segment;
      });

      flushPlainBuffer();
      if (lineIndex < lines.length - 1) target.appendChild(document.createElement("br"));
    });
  }

  function getEmojiOnlyInfo(text) {
    const lines = String(text || "").split("\n");
    let emojiCount = 0;
    let hasVisibleChars = false;

    for (const line of lines) {
      const segments = segmentGraphemes(line);
      for (const segment of segments) {
        if (!String(segment).trim()) continue;
        hasVisibleChars = true;
        if (!isEmojiGrapheme(segment)) return { isEmojiOnly: false, count: 0 };
        emojiCount += 1;
      }
    }

    return hasVisibleChars
      ? { isEmojiOnly: true, count: emojiCount }
      : { isEmojiOnly: false, count: 0 };
  }

  function hasEmojiInText(text) {
    const lines = String(text || "").split("\n");
    for (const line of lines) {
      const segments = segmentGraphemes(line);
      for (const segment of segments) {
        if (isEmojiGrapheme(segment)) return true;
      }
    }
    return false;
  }

  function normalizeComposerText(text) {
    const raw = String(text || "").replace(/\r/g, "");
    if (!raw) return "";
    const trimmed = raw.trim();
    if (trimmed) return trimmed;
    return hasEmojiInText(raw) ? raw : "";
  }

  function normalizeReactionValue(value) {
    return String(value || "")
      .trim()
      .normalize("NFC")
      .replace(/\uFE0F/g, "");
  }

  function sanitizeReactionsMap(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      in: String(source.in || "").trim(),
      out: String(source.out || "").trim(),
    };
  }

  function ensureEntryReactions(entry) {
    if (!entry || typeof entry !== "object") return { in: "", out: "" };
    const reactions = sanitizeReactionsMap(entry.reactions);
    const legacy = String(entry.reaction || "").trim();
    if (!reactions.in && !reactions.out && legacy) {
      const fallbackActor = entry.role === "user" ? "in" : "out";
      reactions[fallbackActor] = legacy;
    }
    entry.reactions = reactions;
    entry.reaction = String(reactions[CHAT_REACTION_ACTOR] || "");
    return reactions;
  }

  function getEntryActorReaction(entry, actor) {
    const reactions = ensureEntryReactions(entry);
    const actorKey = actor === "out" ? "out" : "in";
    return String(reactions[actorKey] || "");
  }

  function setEntryActorReaction(entry, actor, reaction) {
    if (!entry || typeof entry !== "object") return false;
    const actorKey = actor === "out" ? "out" : "in";
    const next = String(reaction || "").trim();
    const reactions = ensureEntryReactions(entry);
    const current = String(reactions[actorKey] || "");
    const toggled = normalizeReactionValue(current) === normalizeReactionValue(next) ? "" : next;
    if (current === toggled) return false;
    reactions[actorKey] = toggled;
    entry.reactions = reactions;
    entry.reaction = String(reactions[CHAT_REACTION_ACTOR] || "");
    return true;
  }

  function getEntryReactionItems(entry) {
    const reactions = ensureEntryReactions(entry);
    const items = [];
    const outReaction = String(reactions.out || "");
    const inReaction = String(reactions.in || "");
    if (outReaction) items.push({ actor: "out", reaction: outReaction });
    if (inReaction) items.push({ actor: "in", reaction: inReaction });
    return items;
  }

  function getReactionRenderScopeKey() {
    const profile = chatClientProfile && typeof chatClientProfile === "object" ? chatClientProfile : null;
    const profileId = String(profile && (profile.id || profile.phone || profile.customer_id) || "").trim();
    if (profileId) return profileId;
    return isAdminClientChatMode ? "admin-client-chat" : "shop-client-chat";
  }

  function getReactionRenderKey(messageId, fallbackKey) {
    const scopeKey = getReactionRenderScopeKey();
    const entryKey = String(messageId || "").trim() || String(fallbackKey || "").trim();
    if (!entryKey) return "";
    return `${scopeKey}:${entryKey}`;
  }

  function getPendingReactionOverride(messageId, fallbackKey) {
    const key = getReactionRenderKey(messageId, fallbackKey);
    if (!key) return null;
    const pending = pendingReactionOverrides.get(key);
    if (!pending) return null;
    const expiresAt = Number(pending.expiresAt || 0);
    if (expiresAt > 0 && expiresAt < Date.now()) {
      pendingReactionOverrides.delete(key);
      pendingReactionPopKeys.delete(key);
      return null;
    }
    return pending;
  }

  function setPendingReactionOverride(messageId, reaction, fallbackKey) {
    const key = getReactionRenderKey(messageId, fallbackKey);
    if (!key) return;
    pendingReactionOverrides.set(key, {
      actor: CHAT_REACTION_ACTOR,
      reaction: String(reaction || "").trim(),
      expiresAt: Date.now() + CHAT_REACTION_PENDING_TTL_MS,
    });
  }

  function clearPendingReactionOverride(messageId, fallbackKey) {
    const key = getReactionRenderKey(messageId, fallbackKey);
    if (!key) return;
    pendingReactionOverrides.delete(key);
    pendingReactionPopKeys.delete(key);
  }

  function applyPendingReactionOverrideToEntry(entry, fallbackKey) {
    if (!entry || typeof entry !== "object" || entry.type !== "message") return entry;
    const messageId = String(entry.id || "").trim();
    const pending = getPendingReactionOverride(messageId, fallbackKey);
    if (!pending) return entry;
    const remoteActorReaction = String(getEntryActorReaction(entry, pending.actor) || "");
    const expectedReaction = String(pending.reaction || "");
    if (normalizeReactionValue(remoteActorReaction) === normalizeReactionValue(expectedReaction)) {
      clearPendingReactionOverride(messageId, fallbackKey);
      return entry;
    }
    const clonedEntry = { ...entry, reactions: { ...ensureEntryReactions(entry) } };
    const actorKey = pending.actor === "out" ? "out" : "in";
    clonedEntry.reactions[actorKey] = expectedReaction;
    clonedEntry.reaction = String(clonedEntry.reactions[CHAT_REACTION_ACTOR] || "");
    return clonedEntry;
  }

  function applyPendingReactionOverridesToEntries(entries) {
    return (Array.isArray(entries) ? entries : []).map(function (entry, index) {
      return applyPendingReactionOverrideToEntry(entry, getEntryRenderKey(entry, index));
    });
  }

  function markPendingReactionPop(messageId, fallbackKey) {
    const key = getReactionRenderKey(messageId, fallbackKey);
    if (!key) return;
    pendingReactionPopKeys.add(key);
  }

  function getReactionAnimationItemKey(actor, reaction) {
    const actorKey = actor === "out" ? "out" : actor === "in" ? "in" : "";
    const reactionValue = normalizeReactionValue(reaction || "");
    if (!actorKey || !reactionValue) return "";
    return `${actorKey}:${reactionValue}`;
  }

  function createReactionRenderState(reactionItems) {
    const state = {
      in: "",
      inRaw: "",
      out: "",
      outRaw: "",
      signature: "",
    };
    (Array.isArray(reactionItems) ? reactionItems : []).forEach(function (item) {
      const actorKey = String(item && item.actor || "").trim();
      const itemKey = actorKey === "out" ? "out" : actorKey === "in" ? "in" : "";
      const reactionRawValue = String(item && item.reaction || "").trim().normalize("NFC");
      const reactionValue = normalizeReactionValue(reactionRawValue);
      if (!itemKey || !reactionValue) return;
      state[itemKey] = reactionValue;
      state[itemKey + "Raw"] = reactionRawValue;
    });
    state.signature = ["out", "in"]
      .map(function (actorKey) {
        const itemKey = getReactionAnimationItemKey(actorKey, state[actorKey]);
        return itemKey;
      })
      .filter(Boolean)
      .join("|");
    return state;
  }

  function getReactionLeavingItems(prevState, nextState) {
    if (!prevState || typeof prevState !== "object") return [];
    const leavingItems = [];
    ["out", "in"].forEach(function (actorKey) {
      const prevReaction = String(prevState[actorKey] || "");
      const nextReaction = String(nextState && nextState[actorKey] || "");
      if (!prevReaction || prevReaction === nextReaction) return;
      const prevReactionRaw = String(prevState[actorKey + "Raw"] || prevReaction || "");
      leavingItems.push({
        actor: actorKey,
        reaction: prevReactionRaw,
        itemKey: getReactionAnimationItemKey(actorKey, prevReaction),
      });
    });
    return leavingItems;
  }

  function getReactionAnimationMeta(reactionItems, messageId, fallbackKey) {
    const key = getReactionRenderKey(messageId, fallbackKey);
    if (!key) return { animateAny: false, itemKeys: new Set(), leavingItems: [] };
    const nextState = createReactionRenderState(reactionItems);
    const prevState = reactionRenderSignatures.get(key);
    const hasPendingLocalPop = pendingReactionPopKeys.has(key);
    const animatedItemKeys = new Set();
    const leavingItems = getReactionLeavingItems(prevState, nextState);
    reactionRenderSignatures.set(key, nextState);
    if (!nextState.signature) {
      pendingReactionPopKeys.delete(key);
      return { animateAny: false, itemKeys: animatedItemKeys, leavingItems: leavingItems };
    }
    if (hasPendingLocalPop) {
      pendingReactionPopKeys.delete(key);
      const localItemKey = getReactionAnimationItemKey(CHAT_REACTION_ACTOR, nextState[CHAT_REACTION_ACTOR]);
      if (localItemKey) animatedItemKeys.add(localItemKey);
      return {
        animateAny: animatedItemKeys.size > 0,
        itemKeys: animatedItemKeys,
        leavingItems: leavingItems,
      };
    }
    if (!prevState || typeof prevState !== "object") {
      return { animateAny: false, itemKeys: animatedItemKeys, leavingItems: leavingItems };
    }
    ["out", "in"].forEach(function (actorKey) {
      const nextReaction = String(nextState[actorKey] || "");
      const prevReaction = String(prevState[actorKey] || "");
      if (!nextReaction || prevReaction === nextReaction) return;
      const itemKey = getReactionAnimationItemKey(actorKey, nextReaction);
      if (itemKey) animatedItemKeys.add(itemKey);
    });
    return {
      animateAny: animatedItemKeys.size > 0,
      itemKeys: animatedItemKeys,
      leavingItems: leavingItems,
    };
  }

  function bindReactionLeavingCleanup(reactionsWrap, bubble) {
    if (!reactionsWrap || !bubble || reactionsWrap.dataset.leaveCleanupBound === "1") return;
    reactionsWrap.dataset.leaveCleanupBound = "1";
    reactionsWrap.addEventListener("animationend", function (event) {
      const target = event.target;
      if (!target || !target.classList || !target.classList.contains("is-reaction-leave")) return;
      if (target.parentNode === reactionsWrap) {
        reactionsWrap.removeChild(target);
      }
      if (!reactionsWrap.querySelector(".shop-company-chat-reaction-pill")) {
        bubble.classList.remove("has-reaction");
        if (reactionsWrap.parentNode === bubble) {
          bubble.removeChild(reactionsWrap);
        }
      }
    });
  }

  function getReplyPreviewText(text) {
    const normalized = String(text || "").replace(/\s+/g, " ").trim();
    if (!normalized) return "\u0421\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435";
    if (normalized.length <= 74) return normalized;
    return normalized.slice(0, 74).trimEnd() + "\u2026";
  }

  function getMessageSenderLabel(entry) {
    if (!entry) return "\u0421\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435";
    if (entry.role === "user") return "\u0412\u044b";
    return String(entry.author || chatRuntimeSettings.assistantName || DEFAULT_CHAT_ASSISTANT_NAME);
  }

  function isImageAttachment(attachment) {
    if (!attachment || typeof attachment !== "object") return false;
    const kind = String(attachment.kind || "").toLowerCase();
    if (kind !== "image") return false;
    const dataUrl = String(attachment.dataUrl || "");
    const url = String(attachment.url || attachment.src || "");
    const hasDataUrl = /^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl);
    const hasUrl = /^(?:\/uploads\/chat\/|\/static\/uploads\/chat\/)/i.test(url)
      || /^https?:\/\//i.test(url)
      || /^blob:/i.test(url);
    return hasDataUrl || hasUrl;
  }

  function getAttachmentImageSrc(attachment) {
    if (!isImageAttachment(attachment)) return "";
    const dataUrl = String(attachment.dataUrl || "").trim();
    if (dataUrl) return dataUrl;
    return String(attachment.url || attachment.src || "").trim();
  }

  function getEntryImageAttachment(entry) {
    if (!entry || typeof entry !== "object") return null;
    return isImageAttachment(entry.attachment) ? entry.attachment : null;
  }

  function setChatAttachmentImageSource(img, src) {
    const url = new URL(src, location.href);
    const local = url.origin === location.origin && url.pathname.match(/^\/(static\/)?uploads\/chat\/(.+)$/);
    if (isAdminClientChatMode || !local) {
      if (img.getAttribute("src") !== src) img.src = src;
      return;
    }
    if (img.dataset.chatAttachmentSrc === src) return;
    img.dataset.chatAttachmentSrc = src;
    img.removeAttribute("src");
    const identity = chatIdentity;
    if (!identity || identity.token !== getCustomerToken()) return;
    let image = privateChatImages.get(src);
    if (!image) {
      const controller = new AbortController();
      image = {controller, url: ""};
      const resource = CHAT_TEMP_API_BASE + "/media/" + (local[1] ? "static/" : "uploads/") + local[2];
      image.promise = fetch(withChatActorQuery(resource,"in"), {
        cache: "no-store",
        signal: controller.signal,
        headers: {"x-customer-token":identity.token},
      }).then(response => {
        if (!response.ok) throw new Error("CHAT_ATTACHMENT_UNAVAILABLE");
        return response.blob();
      }).then(blob => {
        if (!controller.signal.aborted) image.url = URL.createObjectURL(blob);
        return image.url;
      }).catch(error => {
        if (privateChatImages.get(src) === image) privateChatImages.delete(src);
        if (error.name !== "AbortError") console.warn("CHAT_ATTACHMENT_UNAVAILABLE", error.message);
      });
      privateChatImages.set(src,image);
    }
    void image.promise.then(blobUrl => {
      if (img.dataset.chatAttachmentSrc !== src) return;
      if (blobUrl && chatIdentity === identity && identity.token === getCustomerToken()) img.src = blobUrl;
      else delete img.dataset.chatAttachmentSrc;
    });
  }

  function applyAttachmentImageNodeState(img, attachment) {
    if (!(img instanceof HTMLImageElement) || !isImageAttachment(attachment)) return false;
    const nextSrc = String(getAttachmentImageSrc(attachment) || "").trim();
    if (!nextSrc) return false;
    const attachmentWidth = Math.max(0, Number(attachment.width || 0));
    const attachmentHeight = Math.max(0, Number(attachment.height || 0));
    img.alt = String(attachment.name || "\u0424\u043e\u0442\u043e");
    if (attachmentWidth > 0 && attachmentHeight > 0) {
      img.width = attachmentWidth;
      img.height = attachmentHeight;
    } else {
      img.removeAttribute("width");
      img.removeAttribute("height");
    }
    img.draggable = false;
    img.loading = "lazy";
    img.decoding = "async";
    setChatAttachmentImageSource(img, nextSrc);
    return true;
  }

  function patchRenderedMessageAttachment(entry) {
    if (!entry || !thread) return false;
    const id = String(entry.id || "").trim();
    if (!id) return false;
    const attachment = getEntryImageAttachment(entry);
    if (!attachment) return false;
    const nextSrc = String(getAttachmentImageSrc(attachment) || "").trim();
    if (!nextSrc) return false;

    const row = thread.querySelector(
      '.shop-company-chat-row[data-message-id="' + cssEscape(id) + '"]'
    );
    if (!row) return false;
    const bubble = row.querySelector('.shop-company-chat-bubble[data-message-id="' + cssEscape(id) + '"]');
    if (!bubble) return false;
    const img = bubble.querySelector(".shop-company-chat-attachment-image");
    if (!(img instanceof HTMLImageElement)) return false;
    row.dataset.renderSignature = getEntryRenderSignature(entry);
    bubble.classList.add("has-attachment");
    if (String(entry.text || "").trim()) {
      bubble.classList.remove("has-attachment-only");
    } else {
      bubble.classList.add("has-attachment-only");
    }

    const finalizePatch = function () {
      applyAttachmentImageNodeState(img, attachment);
      row.dataset.renderSignature = getEntryRenderSignature(entry);
      applyThreadImageLoadingStrategy();
      saveFeedScrollPosition({ force: true });
      updateScrollDownButton();
    };

    if (String(img.getAttribute("src") || "").trim() === nextSrc) {
      finalizePatch();
      return true;
    }

    const preloader = new Image();
    preloader.decoding = "async";
    preloader.onload = finalizePatch;
    preloader.onerror = finalizePatch;
    preloader.src = nextSrc;
    return true;
  }

  function isCacheableThreadImageSrc(rawValue) {
    const value = String(rawValue || "").trim();
    if (!value || /^data:/i.test(value) || /^blob:/i.test(value)) return false;
    if (/^(?:\/uploads\/chat\/|\/static\/uploads\/chat\/)/i.test(value)) return true;
    try {
      const parsed = new URL(value, window.location.origin);
      return parsed.origin === window.location.origin
        && /^\/(?:uploads|static\/uploads)\/chat\//i.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function applyThreadImageLoadingStrategy() {
    if (!thread) return;
    const images = Array.from(thread.querySelectorAll(".shop-company-chat-attachment-image")).filter(function (img) {
      if (!(img instanceof HTMLImageElement)) return;
      const src = String(img.getAttribute("src") || "").trim();
      return isCacheableThreadImageSrc(src);
    });
    const eagerFromIndex = Math.max(0, images.length - CHAT_THREAD_EAGER_IMAGE_COUNT);
    images.forEach(function (img, index) {
      const eager = index >= eagerFromIndex;
      img.loading = eager ? "eager" : "lazy";
      img.decoding = "async";
      try {
        img.fetchPriority = eager ? "high" : "low";
      } catch {}
    });
  }

  function getEntryPreviewText(entry) {
    if (!entry || typeof entry !== "object") return "";
    const text = String(entry.text || "").replace(/\s+/g, " ").trim();
    if (text) return text;
    return getEntryImageAttachment(entry) ? "\u0424\u043e\u0442\u043e" : "";
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      try {
        const reader = new FileReader();
        reader.onload = function () { resolve(String(reader.result || "")); };
        reader.onerror = function () { reject(new Error("READ_FILE_FAILED")); };
        reader.readAsDataURL(file);
      } catch (err) {
        reject(err);
      }
    });
  }

  function estimateDataUrlSizeBytes(dataUrl) {
    const text = String(dataUrl || "");
    const commaIdx = text.indexOf(",");
    if (commaIdx < 0) return text.length;
    const base64 = text.slice(commaIdx + 1);
    return Math.floor((base64.length * 3) / 4);
  }

  function getDataUrlMime(dataUrl) {
    const match = String(dataUrl || "").match(/^data:([^;,]+)[;,]/i);
    return match ? String(match[1] || "").toLowerCase() : "";
  }

  function shouldSkipImageOptimization(mime, fileSizeBytes) {
    const type = String(mime || "").toLowerCase();
    if (!type.startsWith("image/")) return true;
    if (type === "image/gif" || type === "image/svg+xml") return true;
    const size = Number(fileSizeBytes || 0);
    return Number.isFinite(size) && size > 0 && size <= IMAGE_OPTIMIZE_SKIP_BELOW_BYTES;
  }

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(objectUrl);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("IMAGE_LOAD_FAILED"));
      };
      img.src = objectUrl;
    });
  }

  function getScaledDimensions(width, height, maxSide) {
    const w = Math.max(1, Number(width) || 1);
    const h = Math.max(1, Number(height) || 1);
    const limit = Math.max(1, Number(maxSide) || 1);
    const longest = Math.max(w, h);
    if (longest <= limit) return { width: w, height: h };
    const ratio = limit / longest;
    return {
      width: Math.max(1, Math.round(w * ratio)),
      height: Math.max(1, Math.round(h * ratio)),
    };
  }

  function renderImageToDataUrl(image, mime, quality, maxSide) {
    const dims = getScaledDimensions(image.naturalWidth, image.naturalHeight, maxSide);
    const canvas = document.createElement("canvas");
    canvas.width = dims.width;
    canvas.height = dims.height;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) throw new Error("CANVAS_CONTEXT_FAILED");
    ctx.drawImage(image, 0, 0, dims.width, dims.height);
    const dataUrl = canvas.toDataURL(mime, quality);
    return {
      dataUrl: String(dataUrl || ""),
      width: dims.width,
      height: dims.height,
      mime: getDataUrlMime(dataUrl) || String(mime || "").toLowerCase(),
      size: estimateDataUrlSizeBytes(dataUrl),
    };
  }

  async function buildOptimizedImagePayload(file, fallbackMime) {
    const image = await loadImageFromFile(file);
    const preferredMime = (
      String(fallbackMime || "").toLowerCase() === "image/webp"
        ? "image/webp"
        : "image/jpeg"
    );
    let maxSide = IMAGE_OPTIMIZE_MAX_SIDE_PX;
    let quality = IMAGE_OPTIMIZE_INITIAL_QUALITY;
    let best = null;

    for (let attempt = 0; attempt < 7; attempt += 1) {
      const current = renderImageToDataUrl(image, preferredMime, quality, maxSide);
      if (!best || current.size < best.size) best = current;

      const fitsTarget = current.size <= IMAGE_OPTIMIZE_TARGET_BYTES;
      const fitsHardLimit = current.dataUrl.length <= MAX_IMAGE_DATA_URL_LENGTH;
      if (fitsTarget && fitsHardLimit) return current;

      if (quality > IMAGE_OPTIMIZE_MIN_QUALITY + 0.02) {
        quality = Math.max(IMAGE_OPTIMIZE_MIN_QUALITY, quality - 0.1);
      } else {
        const nextSide = Math.max(IMAGE_OPTIMIZE_MIN_SIDE_PX, Math.round(maxSide * IMAGE_OPTIMIZE_SCALE_STEP));
        if (nextSide === maxSide) break;
        maxSide = nextSide;
      }
    }

    return best;
  }

  function toWebpFileName(fileName) {
    const raw = String(fileName || "").trim();
    const withoutExt = raw.replace(/\.[^./\\]+$/, "");
    const base = String(withoutExt || "chat-image")
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
      .trim();
    return (base || "chat-image") + ".webp";
  }

  async function convertImageFileToWebpForChatUpload(file) {
    if (!(file instanceof File)) return file;
    const sourceMime = String(file.type || "").toLowerCase();
    if (!sourceMime.startsWith("image/")) return file;
    if (sourceMime === "image/gif" || sourceMime === "image/svg+xml") return file;
    try {
      const optimized = await buildOptimizedImagePayload(file, "image/webp");
      if (!optimized || !optimized.dataUrl) return file;
      const optimizedMime = String(optimized.mime || "").toLowerCase();
      if (optimizedMime !== "image/webp") return file;
      const blob = await fetch(optimized.dataUrl).then(function (res) { return res.blob(); });
      if (!blob || !blob.size) return file;
      if (typeof File !== "function") return file;
      return new File([blob], toWebpFileName(file.name), {
        type: "image/webp",
        lastModified: Number(file.lastModified || Date.now()),
      });
    } catch {
      return file;
    }
  }

  function getImageSizeFromDataUrl(dataUrl) {
    return new Promise(function (resolve) {
      const img = new Image();
      img.onload = function () {
        resolve({
          width: Number.isFinite(img.naturalWidth) ? img.naturalWidth : 0,
          height: Number.isFinite(img.naturalHeight) ? img.naturalHeight : 0,
        });
      };
      img.onerror = function () {
        resolve({ width: 0, height: 0 });
      };
      img.src = dataUrl;
    });
  }

  async function buildImageAttachmentFromFile(file) {
    if (!(file instanceof File)) return null;
    if (!isLikelyImageFile(file)) return null;
    return uploadSharedImageAttachment(file).catch(function () { return null; });
  }

  function buildLocalAttachPreviewItemFromFile(file) {
    if (!(file instanceof File)) return null;
    if (!isLikelyImageFile(file)) return null;
    let objectUrl = "";
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {
      return null;
    }
    attachPreviewObjectUrls.push(objectUrl);
    return {
      kind: "image",
      name: String(file.name || "image"),
      mime: String(file.type || "image/*"),
      url: String(objectUrl || ""),
      width: 0,
      height: 0,
      size: Number(file.size || 0),
    };
  }

  function isLikelyImageFile(file) {
    if (!(file instanceof File)) return false;
    const mime = String(file.type || "").toLowerCase();
    if (mime.startsWith("image/")) return true;
    const fileName = String(file.name || "").toLowerCase();
    return CHAT_DROP_IMAGE_EXT_RE.test(fileName);
  }

  function dataTransferHasFiles(dataTransfer) {
    if (!dataTransfer) return false;
    const types = Array.from(dataTransfer.types || []);
    return types.includes("Files");
  }

  function extractImageFilesFromDataTransfer(dataTransfer) {
    if (!dataTransfer) return [];

    const directFiles = Array.from(dataTransfer.files || []).filter(function (file) {
      return isLikelyImageFile(file);
    });
    if (directFiles.length) return directFiles;

    const itemFiles = [];
    Array.from(dataTransfer.items || []).forEach(function (item) {
      if (!item || item.kind !== "file") return;
      const file = typeof item.getAsFile === "function" ? item.getAsFile() : null;
      if (!isLikelyImageFile(file)) return;
      itemFiles.push(file);
    });
    return itemFiles;
  }

  function setFeedImageDropActive(active) {
    feed.classList.toggle("is-image-drop-target", active === true);
  }

  function resetFeedImageDrop() {
    feedDropDragDepth = 0;
    setFeedImageDropActive(false);
  }

  function initFeedImageDrop() {
    if (feed.dataset.imageDropBound === "1") return;
    feed.dataset.imageDropBound = "1";

    feed.addEventListener("dragenter", function (event) {
      if (!isSupportChatOpen()) return;
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      event.preventDefault();
      feedDropDragDepth = Math.max(0, Number(feedDropDragDepth || 0)) + 1;
      setFeedImageDropActive(true);
    });

    feed.addEventListener("dragover", function (event) {
      if (!isSupportChatOpen()) return;
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      feedDropDragDepth = Math.max(1, Number(feedDropDragDepth || 0));
      setFeedImageDropActive(true);
    });

    feed.addEventListener("dragleave", function () {
      if (!feed.classList.contains("is-image-drop-target")) return;
      feedDropDragDepth = Math.max(0, Number(feedDropDragDepth || 0) - 1);
      if (feedDropDragDepth === 0) {
        setFeedImageDropActive(false);
      }
    });

    feed.addEventListener("drop", async function (event) {
      const hasFilePayload = dataTransferHasFiles(event.dataTransfer);
      const files = extractImageFilesFromDataTransfer(event.dataTransfer);
      if (!files.length) {
        if (hasFilePayload) event.preventDefault();
        resetFeedImageDrop();
        return;
      }
      event.preventDefault();
      resetFeedImageDrop();
      await openAttachPreviewFromFiles(files).catch(function () {});
    });

    window.addEventListener("blur", function () {
      resetFeedImageDrop();
    });

    window.addEventListener("dragend", function () {
      resetFeedImageDrop();
    });

    document.addEventListener("drop", function (event) {
      if (feed.contains(event.target)) return;
      resetFeedImageDrop();
    });
  }

  function initFeedImagePaste() {
    if (feed.dataset.imagePasteBound !== "1") {
      feed.dataset.imagePasteBound = "1";
      if (!feed.hasAttribute("tabindex")) {
        feed.tabIndex = -1;
      }

      feed.addEventListener("pointerdown", function (event) {
        const target = event.target;
        if (target && target.closest && target.closest("button,a,input,textarea,[contenteditable='true']")) return;
        if (shouldUseNativeMobileEmojiKeyboard() && hasFocusedChatTextInput()) {
          return;
        }
        if (document.activeElement === feed) return;
        try {
          feed.focus({ preventScroll: true });
        } catch {
          feed.focus();
        }
      });

      feed.addEventListener("paste", function (event) {
        if (!isSupportChatOpen()) return;
        const files = extractImageFilesFromDataTransfer(event.clipboardData);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        openAttachPreviewFromFiles(files).catch(function () {});
      });
    }

    if (input.dataset.imagePasteBound !== "1") {
      input.dataset.imagePasteBound = "1";
      input.addEventListener("paste", function (event) {
        if (!isSupportChatOpen()) return;
        const files = extractImageFilesFromDataTransfer(event.clipboardData);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        openAttachPreviewFromFiles(files).catch(function () {});
      });
    }
  }

  function cssEscape(value) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(value);
    }
    return String(value || "").replace(/["\\]/g, "\\$&");
  }

  async function copyToClipboard(value) {
    const text = String(value ?? "");
    if (!text) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}

    try {
      const el = document.createElement("textarea");
      el.value = text;
      el.setAttribute("readonly", "true");
      el.style.position = "fixed";
      el.style.left = "-9999px";
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(el);
      return !!ok;
    } catch {
      return false;
    }
  }

  function getOutgoingDeliveryStatus(entry) {
    if (!entry || entry.role !== "user") return "";
    const status = String(entry.deliveryStatus || "").toLowerCase();
    if (entry.readAt || entry.read === true || status === "read") return "read";
    if (entry.deliveredAt || status === "delivered") return "delivered";
    if (status === "sent") return "sent";
    return "sent";
  }

  function getDeliveryStatusRank(status) {
    if (status === "sent") return 1;
    if (status === "delivered") return 2;
    if (status === "read") return 3;
    return 0;
  }

  function getOutgoingStatusIconMarkup(status) {
    if (status === "sent") {
      return (
        '<svg class="shop-company-chat-status-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
          '<path d="M2.8 8.4L5.7 11.3L13.3 3.7"></path>' +
        "</svg>"
      );
    }

    if (status === "delivered" || status === "read") {
      return (
        '<svg class="shop-company-chat-status-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
          '<path d="M1.1 8.4L3.9 11.2L9.6 5.5"></path>' +
          '<path d="M6.1 8.4L8.9 11.2L14.6 5.5"></path>' +
        "</svg>"
      );
    }

    return "";
  }

  function restoreLockedPageScrollForChat() {
    if (!chatBodyScrollLockState) return false;
    const lockedY = Math.max(0, Number(chatBodyScrollLockY || 0));
    const bodyStyle = document.body.style;
    const docEl = document.documentElement;
    const htmlStyle = docEl ? docEl.style : null;
    if (chatBodyScrollLockState.overflowOnly) {
      bodyStyle.overflow = 'hidden';
      bodyStyle.overscrollBehavior = 'none';
      if (htmlStyle) htmlStyle.overscrollBehavior = 'none';
      return true;
    }
    const expectedTop = "-" + String(lockedY) + "px";

    if (bodyStyle.position !== "fixed") bodyStyle.position = "fixed";
    if (bodyStyle.top !== expectedTop) bodyStyle.top = expectedTop;
    if (bodyStyle.left !== "0px" && bodyStyle.left !== "0") bodyStyle.left = "0";
    if (bodyStyle.right !== "0px" && bodyStyle.right !== "0") bodyStyle.right = "0";
    if (bodyStyle.width !== "100%") bodyStyle.width = "100%";
    if (bodyStyle.height !== "100%") bodyStyle.height = "100%";
    if (bodyStyle.overflow !== "hidden") bodyStyle.overflow = "hidden";
    if (bodyStyle.overscrollBehavior !== "none") bodyStyle.overscrollBehavior = "none";

    if (htmlStyle) {
      if (htmlStyle.overflow !== "hidden") htmlStyle.overflow = "hidden";
      if (htmlStyle.overscrollBehavior !== "none") htmlStyle.overscrollBehavior = "none";
      if (htmlStyle.height !== "100%") htmlStyle.height = "100%";
    }
    return true;
  }

  function focusChatTextField(field, options) {
    const node = field || null;
    if (!node || typeof node.focus !== "function") return false;
    if ("disabled" in node && node.disabled) return false;
    const opts = options || {};
    const preventScroll = opts.preventScroll !== false;
    restoreLockedPageScrollForChat();
    try {
      if (preventScroll) {
        node.focus({ preventScroll: true });
      } else {
        node.focus();
      }
    } catch {
      try {
        node.focus();
      } catch {
        return false;
      }
    }
    restoreLockedPageScrollForChat();
    return document.activeElement === node;
  }

  function shouldRetainComposerFocusOnMobileSend() {
    return isMobileChatViewport()
      && shouldUseNativeMobileEmojiKeyboard()
      && overlay.classList.contains("is-open");
  }

  function syncComposerSendButtonFocusLock() {
    if (!sendBtn) return;
    if (
      shouldRetainComposerFocusOnMobileSend()
      && input
      && !input.disabled
      && document.activeElement === input
    ) {
      sendBtn.setAttribute("tabindex", "-1");
      return;
    }
    sendBtn.removeAttribute("tabindex");
  }

  function finalizeComposerSendUi(options) {
    const opts = options || {};
    const refocusInput = opts.refocusInput === true;
    input.value = "";
    syncComposerRichPreview({});
    if (refocusInput && !input.disabled) {
      focusChatTextField(input);
    }
    syncComposerSendButtonFocusLock();
  }

  function submitComposerMessage() {
    const done = sendUserMessage(input.value);
    if (!done) return false;
    stopLocalTypingSession({ flush: true });
    finalizeComposerSendUi({ refocusInput: shouldRetainComposerFocusOnMobileSend() });
    return true;
  }

  function repairLockedPageScrollForChat() {
    if (chatBodyScrollLockState?.overflowOnly) return false;
    if (!chatBodyScrollLockState || !overlay.classList.contains("is-open") || !isIOSMobileBrowser()) return false;
    const expectedY = Math.max(0, Number(chatBodyScrollLockY || 0));
    const currentY = Math.max(
      0,
      Number(window.pageYOffset || window.scrollY || document.documentElement.scrollTop || 0)
    );
    const expectedTop = "-" + String(expectedY) + "px";
    const bodyStyle = document.body.style;
    const shouldRepair = (
      Math.abs(currentY - expectedY) >= 1
      || bodyStyle.position !== "fixed"
      || bodyStyle.top !== expectedTop
    );
    if (!shouldRepair) return false;
    restoreLockedPageScrollForChat();
    return true;
  }

  function hasLockedPageScrollDriftForChat() {
    if (chatBodyScrollLockState?.overflowOnly) return false;
    if (!chatBodyScrollLockState || !overlay.classList.contains("is-open") || !isIOSMobileBrowser()) {
      return false;
    }
    const expectedY = Math.max(0, Number(chatBodyScrollLockY || 0));
    const currentY = Math.max(
      0,
      Number(window.pageYOffset || window.scrollY || document.documentElement.scrollTop || 0)
    );
    const expectedTop = "-" + String(expectedY) + "px";
    const bodyStyle = document.body.style;
    return (
      Math.abs(currentY - expectedY) >= 1
      || bodyStyle.position !== "fixed"
      || bodyStyle.top !== expectedTop
    );
  }

  function armLockedPageScrollRepair(durationMs) {
    if (!isIOSMobileBrowser()) return;
    const duration = Math.max(160, Number(durationMs || 0) || 0);
    mobilePageScrollRepairUntil = Math.max(mobilePageScrollRepairUntil, Date.now() + duration);
  }

  function disarmLockedPageScrollRepair() {
    mobilePageScrollRepairUntil = 0;
  }

  function shouldRunLockedPageScrollRepair() {
    if (chatBodyScrollLockState?.overflowOnly) return false;
    if (!chatBodyScrollLockState || !overlay.classList.contains("is-open") || !isIOSMobileBrowser()) {
      return false;
    }
    if (isFeedEdgeSpringPositionControlled()) return false;
    if (hasLockedPageScrollDriftForChat()) return true;
    return Date.now() < Number(mobilePageScrollRepairUntil || 0);
  }

  function scheduleLockedPageScrollRepair() {
    if (!shouldRunLockedPageScrollRepair()) {
      return;
    }
    if (mobilePageScrollRepairRaf) return;
    mobilePageScrollRepairRaf = requestAnimationFrame(function () {
      mobilePageScrollRepairRaf = 0;
      if (!shouldRunLockedPageScrollRepair()) return;
      repairLockedPageScrollForChat();
    });
  }

  function handleLockedPageScrollRepairEvent() {
    scheduleLockedPageScrollRepair();
  }

  function shouldGuardIOSNativeTextFocus(node) {
    if (!node || typeof node.focus !== "function") return false;
    if (!isIOSMobileBrowser() || !shouldUseNativeMobileEmojiKeyboard()) return false;
    if (!overlay.classList.contains("is-open")) return false;
    if (document.activeElement === node) return false;
    if ("disabled" in node && node.disabled) return false;
    return true;
  }

  function isChatIosKeyboardHiddenWithFocusedInput(node) {
    if (!node || typeof node.focus !== "function") return false;
    if (!isIOSMobileBrowser() || !shouldUseNativeMobileEmojiKeyboard()) return false;
    if (!overlay.classList.contains("is-open")) return false;
    if (document.activeElement !== node) return false;
    if (mobileKeyboardFocusSessionActive !== true) return false;
    if (Math.max(0, Number(overlay.dataset.keyboardInset || 0)) > 0) return false;
    return !isMobileKeyboardViewportCompressed(getCurrentMobileViewportBottom());
  }

  function primeIosNativeTextFocus(node, options) {
    const opts = options || {};
    if (!node || typeof node.focus !== "function") return false;
    mobileKeyboardFocusSessionActive = isIOSMobileBrowser();
    armLockedPageScrollRepair(900);
    captureMobileKeyboardViewportBaseBottom({ force: true });
    rememberMobileKeyboardTrackedFeedBottomDistance({ force: true });
    restoreLockedPageScrollForChat();
    if (opts.blurFirst === true) {
      try {
        node.blur();
      } catch {}
    }
    focusChatTextField(node);
    const schedule = typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame.bind(window)
      : function (cb) { return window.setTimeout(cb, 16); };
    schedule(function () {
      focusChatTextField(node);
    });
    scheduleMobileKeyboardInsetSyncBurst();
    scheduleLockedPageScrollRepair();
    return true;
  }

  function guardIOSNativeTextFocus(event) {
    const node = event && event.currentTarget ? event.currentTarget : null;
    if (isChatIosKeyboardHiddenWithFocusedInput(node)) {
      event.preventDefault();
      primeIosNativeTextFocus(node, { blurFirst: true });
      return;
    }
    if (!shouldGuardIOSNativeTextFocus(node)) return;
    event.preventDefault();
    primeIosNativeTextFocus(node);
  }

  function repairIosTextFocusOnClick(event) {
    const node = event && event.currentTarget ? event.currentTarget : null;
    if (!isChatIosKeyboardHiddenWithFocusedInput(node)) return;
    primeIosNativeTextFocus(node, { blurFirst: true });
  }

  function lockBackgroundPageScrollForChat() {
    if (chatBodyScrollLockState) return;
    const bodyStyle = document.body.style;
    const docEl = document.documentElement;
    const htmlStyle = docEl ? docEl.style : null;
    chatBodyScrollLockY = Math.max(
      0,
      Number(window.pageYOffset || window.scrollY || document.documentElement.scrollTop || 0)
    );
    chatBodyScrollLockState = {
      overflowOnly: window.navigator.standalone === true && document.body.matches('.page-shop:not(.page-kso)'),
      position: String(bodyStyle.position || ""),
      top: String(bodyStyle.top || ""),
      left: String(bodyStyle.left || ""),
      right: String(bodyStyle.right || ""),
      width: String(bodyStyle.width || ""),
      height: String(bodyStyle.height || ""),
      overflow: String(bodyStyle.overflow || ""),
      overscrollBehavior: String(bodyStyle.overscrollBehavior || ""),
      htmlOverflow: String(htmlStyle && htmlStyle.overflow || ""),
      htmlOverscrollBehavior: String(htmlStyle && htmlStyle.overscrollBehavior || ""),
      htmlHeight: String(htmlStyle && htmlStyle.height || ""),
    };

    restoreLockedPageScrollForChat();
  }

  function unlockBackgroundPageScrollForChat() {
    unbindMobileKeyboardViewportSync();
    if (!chatBodyScrollLockState) return;
    const bodyStyle = document.body.style;
    const docEl = document.documentElement;
    const htmlStyle = docEl ? docEl.style : null;
    const savedY = Math.max(0, Number(chatBodyScrollLockY || 0));
    bodyStyle.position = chatBodyScrollLockState.position;
    bodyStyle.top = chatBodyScrollLockState.top;
    bodyStyle.left = chatBodyScrollLockState.left;
    bodyStyle.right = chatBodyScrollLockState.right;
    bodyStyle.width = chatBodyScrollLockState.width;
    bodyStyle.height = chatBodyScrollLockState.height;
    bodyStyle.overflow = chatBodyScrollLockState.overflow;
    bodyStyle.overscrollBehavior = chatBodyScrollLockState.overscrollBehavior;
    if (htmlStyle) {
      htmlStyle.overflow = chatBodyScrollLockState.htmlOverflow;
      htmlStyle.overscrollBehavior = chatBodyScrollLockState.htmlOverscrollBehavior;
      htmlStyle.height = chatBodyScrollLockState.htmlHeight;
    }
    chatBodyScrollLockState = null;
    chatBodyScrollLockY = 0;
    if (overlay.classList.contains("is-open")) return;
    window.scrollTo(0, savedY);
  }

  function getTenantSplashLogoUrl() {
    try {
      const raw = localStorage.getItem("tenant");
      if (!raw) return "";
      const tenant = JSON.parse(raw);
      return String(
        (tenant && (tenant.logo_light_url || tenant.logo_dark_url)) || ""
      ).trim();
    } catch {
      return "";
    }
  }

  function syncChatBootstrapLoaderLogo() {
    const loader = ensureChatBootstrapLoader();
    if (!loader) return;
    const logoEl = loader.querySelector(".shop-company-chat-bootstrap-loader__logo");
    if (!logoEl) return;
    const logoUrl = getTenantSplashLogoUrl();
    if (logoUrl) {
      logoEl.setAttribute("src", logoUrl);
      logoEl.classList.remove("hidden");
      return;
    }
    logoEl.removeAttribute("src");
    logoEl.classList.add("hidden");
  }

  function ensureChatBootstrapLoader() {
    if (chatBootstrapLoaderEl && chatBootstrapLoaderEl.isConnected) return chatBootstrapLoaderEl;
    if (!feed || !feed.isConnected) return null;
    const node = document.createElement("div");
    node.className = "shop-company-chat-bootstrap-loader hidden";
    node.setAttribute("aria-hidden", "true");
    node.innerHTML =
      '<div class="shop-company-chat-bootstrap-loader__stack">' +
        '<img class="shop-company-chat-bootstrap-loader__logo hidden" alt="" />' +
        '<div class="shop-company-chat-bootstrap-loader__track">' +
          '<div class="shop-company-chat-bootstrap-loader__fill"></div>' +
        "</div>" +
      "</div>";
    feed.appendChild(node);
    chatBootstrapLoaderEl = node;
    syncChatBootstrapLoaderLogo();
    return node;
  }

  function setChatBootstrapLoading(active) {
    const loader = ensureChatBootstrapLoader();
    if (!loader) return;
    const nextActive = active === true;
    if (nextActive) syncChatBootstrapLoaderLogo();
    modalBody.classList.toggle("is-bootstrap-loading", nextActive);
    loader.classList.toggle("hidden", !nextActive);
  }

  var emojiPickerInitialized = false;
  var companyChatHistoryBound = false;
  var companyChatHistoryRestoring = false;
  var importantMessageOrigin='list';
  var importantMessagesListScrollTop=0;

  function isCompanyChatPageMode() {
    return window.matchMedia && window.matchMedia("(max-width: 768px)").matches;
  }

  function syncCompanyChatPageHeader() {
    const pageMode = isCompanyChatPageMode();
    modalHeader.classList.toggle("shop-page-header", pageMode);
    modalHeader.classList.toggle("shop-company-chat-page-header", pageMode);
    closeBtn.classList.toggle("shop-page-header-btn", pageMode);
    closeBtn.setAttribute("aria-label", pageMode ? "Назад" : "Закрыть чат");
    closeBtn.innerHTML = pageMode
      ? '<i class="fas fa-arrow-left" aria-hidden="true"></i>'
      : '<i class="fas fa-times" aria-hidden="true"></i>';
  }

  function ensureCompanyChatHistoryBinding() {
    if (companyChatHistoryBound) return;
    window.addEventListener("popstate", function (event) {
      if (promoLoginPending) return;
      if (event.state && event.state.shopCompanyChatPage === true) {
        const targetScreen = isAdminClientChatMode
          ? "support"
          : String(event.state.shopCompanyMessagesScreen || "home");
        const targetMessageId = Math.trunc(Number(event.state.shopImportantMessageId || 0));
        companyChatHistoryRestoring = true;
        try {
          if (targetScreen === "support") {
            if (!isSupportChatOpen()) openCompanyChat();
          } else {
            suspendedMessageCenterScreen = "";
            suspendedImportantMessageId = 0;
            if (isSupportChatOpen()) leaveSupportChatForMessages();
            if (!overlay.classList.contains("is-open")) {
              showMessageCenterOverlay(targetScreen, { preserveHistory: true });
            }
            if (targetScreen === "important-details" && targetMessageId > 0) {
              showImportantMessageDetails(targetMessageId, { preserveHistory: true,origin:event.state.shopImportantMessageOrigin || 'list' });
            } else {
              setMessageCenterView(targetScreen);
            }
          }
        } finally {
          companyChatHistoryRestoring = false;
        }
        return;
      }
      if (overlay.classList.contains("is-open") && isCompanyChatPageMode()) {
        closeCompanyChat({ fromHistory: true });
      }
    });
    companyChatHistoryBound = true;
  }

  function closeOpenAppModalBeforeChat() {
    if (!window.AppModal || typeof window.AppModal.isOpen !== "function" || typeof window.AppModal.close !== "function") return;
    if (window.AppModal.isOpen()) {
      window.AppModal.close("sheet", { immediate: true });
    }
  }

  function escapeImportantMessageHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function resolveImportantMessageAssetUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^(?:https?:|data:image\/|blob:)/i.test(raw)) return raw;
    return raw.charAt(0) === "/" ? raw : "/" + raw;
  }

  function resolveImportantMessageLinkUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      const parsed = new URL(raw, window.location.origin);
      return ["http:", "https:", "mailto:", "tel:"].includes(parsed.protocol) ? parsed.href : "";
    } catch {
      return "";
    }
  }

  function getImportantMessageActionType(item) {
    const raw = String(item && item.action_type || "").trim().toLowerCase();
    if (["none", "product", "product_collection", "promo_code"].includes(raw)) return raw;
    if (Array.isArray(item && item.product_ids) && item.product_ids.length) return "product_collection";
    if (Number(item && item.product_id || 0) > 0) return "product";
    const promoMode = String(item && item.promo_code_mode || "").trim().toLowerCase();
    if (promoMode === "shared" || promoMode === "unique" || String(item && item.promo_code || "").trim()) return "promo_code";
    return "none";
  }

  function getImportantMessageRevisionValue(item) {
    return String(item && (item.published_at || item.updated_at || item.id) || "").trim();
  }

  function getImportantMessagesCustomerIdentity() {
    const token = String(getCustomerToken() || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!token) return "guest";
    const customer = getCustomerCache();
    const customerId = Number(customer && customer.id || 0);
    if (customerId > 0) return "customer_" + Math.trunc(customerId) + '_' + token;
    return token;
  }

  function getImportantMessagesCacheKey() {
    return "mobile_important_messages_cache_v1_t" + tenantId + "_s" + getActiveStoreId() + "_" + getImportantMessagesCustomerIdentity();
  }

  function getImportantMessagesReadKey() {
    return "mobile_important_messages_read_v1_t" + tenantId + "_s" + getActiveStoreId();
  }

  function getImportantMessagesPendingClaimKey(storeId) {
    const safeStoreId = Math.max(1, Math.trunc(Number(storeId || getActiveStoreId() || 1)));
    return "shop_important_messages_pending_claim_v1_t" + tenantId + "_s" + safeStoreId;
  }

  function syncImportantMessagesCacheScope() {
    const nextScopeKey = getImportantMessagesCacheKey();
    if (!importantMessagesCacheScopeKey) {
      importantMessagesCacheScopeKey = nextScopeKey;
      return false;
    }
    if (importantMessagesCacheScopeKey === nextScopeKey) return false;
    importantMessagesCacheScopeKey = nextScopeKey;
    verifiedPromoScope = '';
    importantMessagesClaimingIds = new Set();
    promoErrors.clear();
    importantMessagesRequestSeq += 1;
    importantMessagesLoadPromise = null;
    importantMessagesItems = [];
    importantMessagesRevision = "";
    importantMessagesCount = 0;
    importantMessagesCacheChecked = false;
    importantMessagesLoading = false;
    importantMessagesError = "";
    importantMessagesUnreadIds = new Set();
    importantMessagesUnreadCount = 0;
    importantMessagesListRenderKey = null;
    importantMessageProducts.clear();
    renderUnreadBadge(liveEntries);
    return true;
  }

  function normalizeWebPushPreferences(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      chat: source.chat !== false,
      important: source.important !== false,
      orders: source.orders !== false,
      orderStatusIds: Array.isArray(source.orderStatusIds)
        ? source.orderStatusIds.map(Number).filter(function (id) { return id > 0; })
        : [],
    };
  }

  async function getWebPushPreferences() {
    if (!getCustomerToken() || getCustomerToken().startsWith('g_')) await syncServerChatIdentity();
    const json = await chatApiJson(CHAT_TEMP_API_BASE + "/push/preferences");
    const data = json && json.data ? json.data : {};
    let statuses = Array.isArray(data.statuses) ? data.statuses : [];
    if (!statuses.length) {
      try {
        const orderConfigJson = await chatApiJson("/api/public/order-config");
        const orderConfig = orderConfigJson && orderConfigJson.data ? orderConfigJson.data : {};
        statuses = Array.isArray(orderConfig.statuses) ? orderConfig.statuses : [];
      } catch {}
    }
    const preferences = normalizeWebPushPreferences(data.preferences);
    webPushPreferencesCache = preferences;
    return {
      preferences: preferences,
      // Используем тот же список этапов, который получает мобильный клиент.
      statuses,
    };
  }

  async function saveWebPushPreferences(preferences) {
    if (!getCustomerToken() || getCustomerToken().startsWith('g_')) await syncServerChatIdentity();
    const json = await chatApiJson(CHAT_TEMP_API_BASE + "/push/preferences", {
      method: "PUT",
      body: { preferences: normalizeWebPushPreferences(preferences) },
    });
    const saved = normalizeWebPushPreferences(json && json.data ? json.data.preferences : preferences);
    webPushPreferencesCache = saved;
    window.invalidateShopSubscriptionInterestCache?.();
    return saved;
  }

  async function getWebPushOrderStatuses() {
    const json = await importantMessagesApiJson("/api/public/order-config");
    const data = json && json.data ? json.data : {};
    return Array.isArray(data.statuses) ? data.statuses : [];
  }

  function normalizeImportantMessagesOpenRequest(rawRequest) {
    const source = rawRequest && typeof rawRequest === "object" ? rawRequest : {};
    const openRaw = source.open_important_messages ?? source.openImportantMessages ?? source.open_promo_messages;
    const messageIdRaw = Number(
      source.important_message_id
      ?? source.importantMessageId
      ?? source.message_id
      ?? source.messageId
      ?? source.promo_message_id
      ?? source.promoMessageId
      ?? 0
    );
    const messageId = Number.isFinite(messageIdRaw) && messageIdRaw > 0 ? Math.trunc(messageIdRaw) : 0;
    const storeIdRaw = Number(source.store_id ?? source.storeId ?? source.important_store_id ?? 0);
    const storeId = Number.isFinite(storeIdRaw) && storeIdRaw > 0 ? Math.trunc(storeIdRaw) : 0;
    const productIdRaw = Number(source.product_id ?? source.productId ?? source.important_product_id ?? 0);
    const productId = Number.isFinite(productIdRaw) && productIdRaw > 0 ? Math.trunc(productIdRaw) : 0;
    const shouldOpen = messageId > 0
      || openRaw === true
      || openRaw === 1
      || ["1", "true"].includes(String(openRaw || "").trim().toLowerCase());
    return shouldOpen ? { messageId: messageId, storeId: storeId, productId: productId,button:source.button===true || String(source.important_button || '')==='1' } : null;
  }

  function readImportantMessagesOpenRequestFromLocation() {
    try {
      const currentUrl = new URL(window.location.href);
      return normalizeImportantMessagesOpenRequest({
        open_important_messages: currentUrl.searchParams.get(IMPORTANT_MESSAGES_AUTO_OPEN_QUERY_PARAM),
        open_promo_messages: currentUrl.searchParams.get(IMPORTANT_MESSAGES_AUTO_OPEN_FALLBACK_PARAM),
        important_message_id: currentUrl.searchParams.get(IMPORTANT_MESSAGES_AUTO_OPEN_ID_PARAM),
        important_store_id: currentUrl.searchParams.get(IMPORTANT_MESSAGES_AUTO_OPEN_STORE_ID_PARAM),
        important_product_id: currentUrl.searchParams.get(IMPORTANT_MESSAGES_AUTO_OPEN_PRODUCT_ID_PARAM),
        important_button:currentUrl.searchParams.get('important_button'),
      });
    } catch {
      return null;
    }
  }

  function clearImportantMessagesOpenRequestFromLocation() {
    try {
      const currentUrl = new URL(window.location.href);
      let changed = false;
      [
        IMPORTANT_MESSAGES_AUTO_OPEN_QUERY_PARAM,
        IMPORTANT_MESSAGES_AUTO_OPEN_FALLBACK_PARAM,
        IMPORTANT_MESSAGES_AUTO_OPEN_ID_PARAM,
        IMPORTANT_MESSAGES_AUTO_OPEN_STORE_ID_PARAM,
        IMPORTANT_MESSAGES_AUTO_OPEN_PRODUCT_ID_PARAM,
        'important_button',
      ].forEach(function (key) {
        if (!currentUrl.searchParams.has(key)) return;
        currentUrl.searchParams.delete(key);
        changed = true;
      });
      if (!changed) return;
      window.history.replaceState(window.history.state, "", currentUrl.pathname + currentUrl.search + currentUrl.hash);
    } catch {}
  }

  function openImportantMessagesFromRequest(rawRequest, options) {
    if (isAdminClientChatMode) return false;
    const request = normalizeImportantMessagesOpenRequest(rawRequest);
    if (!request) return false;
    if (request.storeId > 0 && request.storeId !== getActiveStoreId()) {
      localStorage.setItem('activeStoreId', String(request.storeId));
      importantMessagesStoreId = request.storeId;
      document.dispatchEvent(new CustomEvent('tenantStoreChanged', { detail: { storeId: request.storeId, source: 'important-message-link' } }));
    }
    const opts = options || {};
    if (opts.clearLocation === true) clearImportantMessagesOpenRequestFromLocation();
    suspendedMessageCenterScreen = "";
    suspendedImportantMessageId = 0;
    if (isSupportChatOpen()) leaveSupportChatForMessages();
    if(opts.origin==='banner' && request.messageId>0){
      importantMessageOrigin='banner';activeImportantMessageId=request.messageId;
      importantMessageDetailsView.scrollTop=0;importantMessageParallaxScrollOffset=0;
      showMessageCenterOverlay('important-details');
      showImportantMessageDetails(request.messageId,{preserveHistory:true,forceRefresh:true,origin:'banner'});
      return true;
    }
    showImportantMessagesList({ fromSiteMenu: true });
    if(request.button && request.messageId>0){
      const scope=getImportantMessagesCacheKey();
      void loadImportantMessages({force:true}).then(async()=>{
        if(scope!==getImportantMessagesCacheKey())return;
        const item=getImportantMessageById(request.messageId);
        if(!item?.button?.enabled || item.button.action?.type==='none')return;
        showImportantMessageDetails(request.messageId,{preserveHistory:true});
        void sendPromoEvent(request.messageId,'button_click',{action:'button'});
        await openImportantMessageAction(item.button.action,item);
      }).catch(error=>{console.error('PROMO_BUTTON_OPEN_FAILED',error);showImportantMessageDetails(request.messageId);const note=document.createElement('div');note.className='marketing-banner-error';note.textContent='Не удалось открыть действие кнопки. Попробуйте ещё раз.';(importantMessageDetails.querySelector('[data-promo-sheet]') || importantMessageDetails).append(note);});
    }
    else if (request.productId > 0) openImportantMessageProduct(request.productId);
    else if (request.messageId > 0) showImportantMessageDetails(request.messageId, { forceRefresh: true });
    return true;
  }

  let messageCenterOnClose = null;
  let profileChatHost = null;
  window.openShopSupportChat = ({ onClose = null, inProfile = false, orderReply = null } = {}) => {
    const profile = window.AppModal?.body;
    if (inProfile && !profileChatHost && window.AppModal.isOpen() && profile.matches('.shop-profile-sheet-body, .shop-profile-orders-sheet-body')) {
      const shell = profile.closest('#appModal');
      const parent = overlay.parentNode, next = overlay.nextSibling;
      const backdrop = document.getElementById('appModalBackdrop');
      const closeNested = () => closeCompanyChat({afterAnimation:true,fromHistory:true});
      const onBackdrop = event => {
        event.stopImmediatePropagation();
        navigateMessageCenterBack();
      };
      const onEscape = event => {
        if (event.key !== 'Escape' || modal.querySelector('.app-modal-confirmation')) return;
        if (isMessageImageViewerOpen() || pendingDeleteConfirm || selectedMessageIds.size || editingMessageId || replyDraft) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        navigateMessageCenterBack();
      };
      shell.appendChild(overlay);
      shell.addEventListener('app-modal-content-clear',closeNested);
      backdrop.addEventListener('click',onBackdrop,true);
      window.addEventListener('keydown',onEscape,true);
      profileChatHost = () => {
        shell.removeEventListener('app-modal-content-clear',closeNested);
        backdrop.removeEventListener('click',onBackdrop,true);
        window.removeEventListener('keydown',onEscape,true);
        overlay.hidden = true;
        parent.insertBefore(overlay,next?.parentNode === parent ? next : null);
      };
    }
    messageCenterOnClose = onClose;
    openCompanyChat();
    if (orderReply && isSupportChatOpen()) return prepareOrderReply(orderReply);
  };

  function finishMessageCenterNavigation() {
    profileChatHost?.();
    profileChatHost = null;
    const onClose = messageCenterOnClose;
    messageCenterOnClose = null;
    onClose?.();
  }
  window.openShopImportantMessage = request => {
    if (request?.list === true) {
      messageCenterOnClose = request.onClose;
      showImportantMessagesList({ fromSiteMenu: true });
      return true;
    }
    const target=normalizeImportantMessagesOpenRequest(request);
    if(!target?.messageId)throw new Error('IMPORTANT_MESSAGE_ID_REQUIRED');
    return openImportantMessagesFromRequest(request,{clearLocation:false,origin:'banner'});
  };
  function leaveImportantMessageDetailsAfterScopeChange() {
    if (messageCenterScreen !== "important-details") return;
    activeImportantMessageId = 0;
    setMessageCenterView("important-list");
    if (!isCompanyChatPageMode() || window.history.state?.shopCompanyChatPage !== true) return;
    const nextHistoryState = { ...window.history.state, shopCompanyMessagesScreen: "important-list" };
    delete nextHistoryState.shopImportantMessageId;
    window.history.replaceState(nextHistoryState, "", window.location.href);
  }

  const promoMemoryCache=new Map();
  let promoCacheWrite=Promise.resolve(),promoRefreshPending=false;
  const promoCacheHydration=new Map();
  let promoSettings={showViews:true,showLikes:true,showDislikes:true,showReactionCounts:true};
  async function hydratePromoCache() {
    const key=getImportantMessagesCacheKey();
    if(!promoCacheHydration.has(key))promoCacheHydration.set(key,readAttachmentDraftRecord(key).then(record=>{
      if(record?.promo)promoMemoryCache.set(key,record.promo);
    }).catch(error=>{promoCacheHydration.delete(key);console.error("PROMO_CACHE_READ_FAILED",error);}));
    await promoCacheHydration.get(key);
  }
  function readImportantMessagesCache() {
    return promoMemoryCache.get(getImportantMessagesCacheKey()) || null;
  }
  function saveImportantMessagesCache() {
    const key=getImportantMessagesCacheKey();
    const promo={count:importantMessagesCount,items:structuredClone(importantMessagesItems),revision:importantMessagesRevision,settings:{...promoSettings}};
    promoMemoryCache.set(key,promo);
    promoCacheWrite=promoCacheWrite.catch(console.error).then(async()=>{
      const db=await openAttachmentDraftDb();if(!db)throw new Error('PROMO_CACHE_UNAVAILABLE');
      await new Promise((resolve,reject)=>{const tx=db.transaction(CHAT_ATTACHMENT_DRAFT_STORE,'readwrite');tx.objectStore(CHAT_ATTACHMENT_DRAFT_STORE).put({key,promo,updatedAt:Date.now()});tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error || new Error('PROMO_CACHE_WRITE_FAILED'));tx.onerror=()=>reject(tx.error || new Error('PROMO_CACHE_WRITE_FAILED'));});
    });
    void promoCacheWrite.catch(console.error);
  }

  function readImportantMessagesReadMap() {
    try {
      const parsed = JSON.parse(String(localStorage.getItem(getImportantMessagesReadKey()) || ""));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function syncImportantMessagesUnread() {
    const readMap = readImportantMessagesReadMap();
    importantMessagesUnreadIds = new Set(
      importantMessagesItems.map(function (item) {
        const id = Number(item && item.id || 0);
        if (!(id > 0)) return "";
        const key = String(Math.trunc(id));
        return item.stats?.viewed && readMap[key] === getImportantMessageRevisionValue(item) ? "" : key;
      }).filter(Boolean)
    );
    importantMessagesUnreadCount = importantMessagesUnreadIds.size;
    renderUnreadBadge(liveEntries);
  }

  function markImportantMessageRead(item) {
    const id = Number(item && item.id || 0);
    if (!(id > 0)) return;
    const readMap = readImportantMessagesReadMap();
    const key = String(Math.trunc(id));
    readMap[key] = getImportantMessageRevisionValue(item) || key;
    try { localStorage.setItem(getImportantMessagesReadKey(), JSON.stringify(readMap)); } catch {}
    syncImportantMessagesUnread();
  }

  function applyImportantMessagesItems(items, meta) {
    const source = Array.isArray(items) ? items : [];
    importantMessagesItems = source.filter(function (item) {
      return Number(item && item.id || 0) > 0;
    });
    if (meta?.settings)promoSettings=meta.settings;
    if (meta && Object.prototype.hasOwnProperty.call(meta, "revision")) {
      importantMessagesRevision = String(meta.revision || "");
    }
    if (meta && Object.prototype.hasOwnProperty.call(meta, "count")) {
      importantMessagesCount = Math.max(0, Number(meta.count || 0));
    } else {
      importantMessagesCount = importantMessagesItems.length;
    }
    syncImportantMessagesUnread();
  }

  function renderImportantMessagesState(iconClass, title, text) {
    importantMessagesList.innerHTML =
      '<div class="shop-important-messages-state-card">' +
        '<i class="' + escapeImportantMessageHtml(iconClass) + '" aria-hidden="true"></i>' +
        '<h3 class="shop-important-messages-state-card__title">' + escapeImportantMessageHtml(title) + '</h3>' +
        (text ? '<p class="shop-important-messages-state-card__text">' + escapeImportantMessageHtml(text) + '</p>' : '') +
      '</div>';
  }

  function hasPromoAccount() {
    const token=getCustomerToken(), customer=getCustomerCache();
    return !!token && !token.startsWith('g_') && !customer?.is_guest && Number(customer?.id)>0
      && verifiedPromoScope===getImportantMessagesCacheKey();
  }

  function needsPromoScratch(item) {
    return getImportantMessageActionType(item)==='promo_code' && item.promo_claimable!==false
      && (!hasPromoAccount() || (!item.promo_claimed && !importantMessagesClaimingIds.has(Number(item.id))));
  }

  function enablePromoCopy(host,item){
    if(!host || !hasPromoAccount() || !item?.promo_claimed || item.promo_code_masked || !item.promo_code || host.querySelector('[data-copy-promo]'))return;
    const button=document.createElement('button');
    button.type='button';
    button.dataset.copyPromo=String(item.id);
    button.setAttribute('aria-label','Скопировать промокод '+item.promo_code);
    button.innerHTML='<i class="far fa-copy" aria-hidden="true"></i>';
    host.append(button);
  }

  function promoListCoupon(item){
    if(getImportantMessageActionType(item)!=='promo_code')return '';
    if(item.bonus_reward_id){
      if(hasPromoAccount() && item.promo_claimed)return '<div class="promo-list-coupon"><strong>+'+window.formatShopBonusMoney(item.gift_amount)+' · Начислено</strong></div>';
      if(item.promo_claimable===false)return '<div class="promo-list-coupon">Бонусы недоступны</div>';
      return '<div class="promo-list-coupon scratch-promo"><div class="important-message-modal-promo-pill"><strong>Бонусы внутри</strong></div></div>';
    }
    if(hasPromoAccount() && item.promo_claimed && !item.promo_code_masked && item.promo_code){
      return '<div class="promo-list-coupon" data-received-promo="'+Number(item.id)+'"><strong>'+escapeImportantMessageHtml(item.promo_code)+'</strong></div>';
    }
    if(item.promo_claimable===false)return '<div class="promo-list-coupon">Промокод недоступен</div>';
    return '<div class="promo-list-coupon scratch-promo"><div class="important-message-modal-promo-pill"><strong>Промокод внутри</strong></div></div>';
  }

  const promoDemos=new Map();
  const promoDemoObserver=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(isIntersecting && target.isConnected && !window.matchMedia('(prefers-reduced-motion: reduce)').matches){
        if(!promoDemos.has(target))promoDemos.set(target,window.SharedMarketingBanner.ScratchPromoCode(target,null,{demo:true}));
      }else{
        promoDemos.get(target)?.();
        promoDemos.delete(target);
      }
    }
  });

  function buildImportantMessagePromoHtml(item, itemId) {
    const actionType = getImportantMessageActionType(item);
    if (actionType === "promo_code") return "";
    const productId = actionType === "product" ? Number(item.product_id || 0) : 0;
    if (!(productId > 0)) return "";
    return '<div class="shop-important-message-card__action-slot"><button class="shop-important-message-card__action-btn" type="button" data-important-product-id="' + Math.trunc(productId) + '">Заказать</button></div>';
  }

  function syncPromoListHeader(){
    if(messageCenterScreen==='important-list' && modalHeader)
      modalHeader.style.setProperty('--list-header-progress',String(Math.min(1,Math.max(0,importantMessagesView.scrollTop/80))));
  }
  importantMessagesView?.addEventListener('scroll',syncPromoListHeader,{passive:true});

  function renderImportantMessagesList() {
    const nextRenderKey = importantMessagesError && !importantMessagesItems.length
      ? "error"
      : !importantMessagesCacheChecked || (importantMessagesLoading && !importantMessagesItems.length)
        ? "loading"
        : !importantMessagesItems.length
          ? "empty"
          : "items:" + JSON.stringify(importantMessagesItems.map(({stats,...item})=>item)) +
            "|unread:" + Array.from(importantMessagesUnreadIds).sort().join(",") +
            "|claiming:" + Array.from(importantMessagesClaimingIds).sort(function (a, b) { return a - b; }).join(",");
    if (nextRenderKey === importantMessagesListRenderKey) return;
    importantMessagesListRenderKey = nextRenderKey;
    if(!importantMessagesItems.length){
      promoDemoObserver.disconnect();
      promoDemos.forEach(dispose=>dispose());
      promoDemos.clear();
    }
    if (importantMessagesError && !importantMessagesItems.length) {
      renderImportantMessagesState("fas fa-cloud-arrow-down", "Не удалось загрузить сообщения", "");
      return;
    }
    if (!importantMessagesCacheChecked || (importantMessagesLoading && !importantMessagesItems.length)) {
      importantMessagesList.innerHTML = '<div class="shop-important-messages-loading" role="status" aria-label="Загрузка"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i></div>';
      return;
    }
    if (!importantMessagesItems.length) {
      renderImportantMessagesState("far fa-bell", "Пока нет новых предложений", "Здесь появятся акции, скидки и промокоды.");
      return;
    }
    const rows=importantMessagesList.children;
    const sameOrder=rows.length===importantMessagesItems.length && importantMessagesItems.every((item,i)=>
      rows[i].querySelector('[data-important-message-id]')?.dataset.importantMessageId===String(item.id));
    if(!sameOrder){
      promoDemoObserver.disconnect();
      promoDemos.forEach(dispose=>dispose());
      promoDemos.clear();
      importantMessagesList.replaceChildren();
    }
    importantMessagesItems.forEach(function (item,index) {
      const itemId = Math.trunc(Number(item.id || 0));
      const imageUrl = resolveImportantMessageAssetUrl(item.image_url);
      const html='<article class="shop-important-message-card">' +
        (importantMessagesUnreadIds.has(String(itemId)) ? '<span class="shop-important-message-card__unread" aria-label="Непрочитано"></span>' : '') +
        '<button class="shop-important-message-card__preview" type="button" data-important-message-id="' + itemId + '" aria-label="Открыть сообщение ' + escapeImportantMessageHtml(item.title) + '"></button>' +
          '<div class="shop-important-message-card__row">' +
            '<div class="shop-important-message-card__side">' +
              '<div class="shop-important-message-card__media">' +
                (imageUrl ? '<img class="shop-important-message-card__image" src="' + escapeImportantMessageHtml(imageUrl) + '" alt="" loading="lazy">' : '<span class="shop-important-message-card__media-fallback"><i class="far fa-image" aria-hidden="true"></i></span>') +
              '</div>' +
              buildImportantMessagePromoHtml(item, itemId) +
            '</div>' +
            '<div class="shop-important-message-card__content"><strong class="shop-important-message-card__title">' + escapeImportantMessageHtml(item.title) + '</strong><span class="shop-important-message-card__body">' + escapeImportantMessageHtml(item.body) + '</span>'+promoListCoupon(item)+'</div>' +
          '</div>' +
      '</article>';
      const old=rows[index];
      if(old?.promoHtml===html)return;
      if(old){
        const demo=old.querySelector('.promo-list-coupon.scratch-promo');
        if(demo){promoDemoObserver.unobserve(demo);promoDemos.get(demo)?.();promoDemos.delete(demo);}
        old.outerHTML=html;
      }else importantMessagesList.insertAdjacentHTML('beforeend',html);
      const row=rows[index];
      row.promoHtml=html;
      const received=row.querySelector('[data-received-promo]');
      if(received)enablePromoCopy(received,item);
      const demo=row.querySelector('.promo-list-coupon.scratch-promo');
      if(demo)promoDemoObserver.observe(demo);
    });
  }

  async function loadImportantMessages(options) {
    const opts = options || {};
    const force = opts.force === true;
    syncImportantMessagesCacheScope();
    if (importantMessagesLoadPromise && !force) {promoRefreshPending=true;return importantMessagesLoadPromise;}
    const requestSeq = ++importantMessagesRequestSeq;
    const requestScope=getImportantMessagesCacheKey();
    await hydratePromoCache();
    if(requestSeq!==importantMessagesRequestSeq || requestScope!==getImportantMessagesCacheKey())return;
    const cached = readImportantMessagesCache();
    if(cached?.settings)promoSettings=cached.settings;
    if (cached) {
      applyImportantMessagesItems(cached.items, cached);
    }
    importantMessagesCacheChecked = true;
    importantMessagesLoading = force || !cached;
    importantMessagesError = "";
    if (messageCenterScreen === "important-list") renderImportantMessagesList();
    const known=Object.fromEntries(importantMessagesItems.filter(item=>item.passport_revision).map(item=>[item.id,item.passport_revision]));
    const request = importantMessagesApiJson(IMPORTANT_MESSAGES_API_BASE + '/prepared',{method:'POST',body:{known}})
      .then(function(json){
        if(requestSeq!==importantMessagesRequestSeq || requestScope!==getImportantMessagesCacheKey())return null;
        const previousAccount=hasPromoAccount();
        verifiedPromoScope=Number(json.customer_id)>0 && Number(json.customer_id)===Number(getCustomerCache()?.id) ? requestScope : '';
        const accountChanged=previousAccount!==hasPromoAccount();
        if(accountChanged)importantMessagesListRenderKey=null;
        const byId=new Map(importantMessagesItems.map(item=>[Number(item.id),item]));
        const scratched=new Set(importantMessagesItems.filter(item=>item.stats?.scratched).map(item=>Number(item.id)));
        for(const item of json.data || [])byId.set(Number(item.id),item);
        const states=new Map((json.states || []).map(item=>[Number(item.id),item]));
        const items=(json.manifest || []).map(entry=>{
          const item=byId.get(Number(entry.id));
          if(!item || item.passport_revision!==entry.revision)throw new Error('PROMO_PASSPORT_MISSING');
          const stats=states.get(Number(entry.id)) || {views:0,likes:0,dislikes:0,reaction:null};
          if(scratched.has(Number(entry.id)))stats.scratched=true;
          return {...item,stats};
        });
        promoSettings=json.settings || promoSettings;
        const content=rows=>JSON.stringify(rows.map(({stats,...item})=>item));
        const changed=accountChanged || content(items)!==content(importantMessagesItems);
        applyImportantMessagesItems(items,{revision:json.revision,count:items.length});
        saveImportantMessagesCache();
        if(!changed && messageCenterScreen==='important-details')syncPromoEngagement(activeImportantMessageId);
        if(changed && !promoLoginPending && messageCenterScreen==='important-details'){
          if(items.some(item=>Number(item.id)===activeImportantMessageId))renderImportantMessageDetails(activeImportantMessageId);
          else leaveImportantMessageDetailsAfterScopeChange();
        }
        return items;
      })
      .catch(function (err) {
        if (requestSeq !== importantMessagesRequestSeq) return null;
        if (!cached) importantMessagesError = String(err && err.message || "LOAD_FAILED");
        return null;
      })
      .finally(function () {
        if (requestSeq === importantMessagesRequestSeq) {
          importantMessagesLoading = false;
          importantMessagesLoadPromise = null;
          if(promoRefreshPending){promoRefreshPending=false;void loadImportantMessages().catch(console.error);}
          if (messageCenterScreen === "important-list") renderImportantMessagesList();
        }
      });
    importantMessagesLoadPromise = request;
    return request;
  }

  function startImportantMessagesUpdates() {
    if(isAdminClientChatMode || importantMessagesEventSource || !window.shopRealtime)return;
    importantMessagesEventSource=window.shopRealtime.subscribe(message=>{
      if(['ready','customer.ready','promo.published','promo.stats.changed'].includes(message.type) || message.type==='promo.event.created' && message.event_type==='claim')loadImportantMessages().then(()=>{if(messageCenterScreen==='important-details'){const item=getImportantMessageById(activeImportantMessageId);if(item?.stats?.viewed)markImportantMessageRead(item);else if(item)void sendPromoEvent(activeImportantMessageId,'view');}}).catch(console.error);
    });
  }
  function stopImportantMessagesUpdates() {
    if(importantMessagesEventSource)importantMessagesEventSource();
    importantMessagesEventSource=null;
  }

  function scheduleMessageCenterChatPreload() {
    if (messageCenterChatPreloadTimer) window.clearTimeout(messageCenterChatPreloadTimer);
    messageCenterChatPreloadTimer = window.setTimeout(function () {
      messageCenterChatPreloadTimer = 0;
      if (messageCenterScreen !== "home" || !chatRuntimeSettings.isEnabled) return;
      refreshChatClientProfileIfNeeded({ pull: false });
      pullSharedThreadFromServer({ force: true, skipIncomingNotify: true }).catch(function () {});
    }, 1800);
  }

  function cancelMessageCenterChatPreload() {
    if (!messageCenterChatPreloadTimer) return;
    window.clearTimeout(messageCenterChatPreloadTimer);
    messageCenterChatPreloadTimer = 0;
  }

  function ensureImportantMessagesProductDetails(productIds) {
    const ids = Array.from(new Set((Array.isArray(productIds) ? productIds : []).map(Number).filter(function (id) {
      return Number.isFinite(id) && id > 0;
    })));
    if (!ids.length) return Promise.resolve();
    const requestScopeKey = getImportantMessagesCacheKey();
    return importantMessagesApiJson("/api/public/products/batch/by-ids", {
      method: "POST",
      body: { ids: ids },
    }).then(function (json) {
      if (getImportantMessagesCacheKey() !== requestScopeKey) return;
      const data = json && json.data && typeof json.data === "object" ? json.data : {};
      ids.forEach(function (id) {
        const product = data[id] || data[String(id)];
        if (product && typeof product === "object") importantMessageProducts.set(id, product);
      });
    }).catch(function () {});
  }

  function preloadImportantMessageCollectionProducts() {
    if (messageCenterScreen !== "home") return Promise.resolve();
    const ids = Array.from(new Set(importantMessagesItems.flatMap(function (item) {
      return getImportantMessageActionType(item) === "product_collection" && Array.isArray(item.product_ids)
        ? item.product_ids
        : [];
    }).map(Number).filter(function (id) {
      return Number.isFinite(id) && id > 0 && !importantMessageProducts.has(id);
    })));
    return ensureImportantMessagesProductDetails(ids);
  }

  function getImportantMessageImage(product) {
    const photos = Array.isArray(product && product.photos) ? product.photos : [];
    const first = photos[0];
    return resolveImportantMessageAssetUrl(
      typeof first === "string" ? first : first && (first.url || first.path) || product && (product.photo_thumb || product.image_url || product.photo_url)
    );
  }

  function formatImportantMessagePrice(value) {
    const amount = Number(value || 0);
    if (!Number.isFinite(amount)) return "";
    return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(amount) + " ₽";
  }

  function getImportantMessageProductPrice(product) {
    const value = Number(product ? (product.display_price ?? product.discounted_price ?? product.price ?? 0) : 0);
    return Number.isFinite(value) ? value : 0;
  }

  function getImportantMessageProductOldPrice(product) {
    const value = Number(product ? (product.old_price ?? product.original_price ?? 0) : 0);
    return Number.isFinite(value) ? value : 0;
  }

  function getImportantMessageProductDiscountText(product, price, oldPrice) {
    const discount = product && product.discount && typeof product.discount === "object" ? product.discount : null;
    const discountValue = Number(discount && discount.discount_value || 0);
    if (String(discount && discount.discount_type || "").toLowerCase() === "percent" && discountValue > 0) {
      return "-" + Math.round(discountValue) + "%";
    }
    if (oldPrice > price && price >= 0) {
      return "-" + Math.round(((oldPrice - price) / oldPrice) * 100) + "%";
    }
    return "";
  }

  function getImportantMessageProductDefaultLines(product) {
    const configured = Array.isArray(product && product.catalog_default_lines)
      ? product.catalog_default_lines.map(function (line) { return String(line || "").trim(); }).filter(Boolean)
      : [];
    if (configured.length) return configured.slice(0, 2);
    return String(product && (product.description_short || product.description) || "")
      .split("\n")
      .map(function (line) { return line.trim(); })
      .filter(Boolean)
      .slice(0, 2);
  }

  function getImportantMessageProductPromoBadgeText(product) {
    const source = product && product.buy_x_get_y_badge;
    if (!source || typeof source !== "object") return "";
    const badgeText = String(source.badge_text || "").trim();
    const plusMatch = badgeText.match(/^(\d+)\s*\+\s*(\d+)$/);
    const equalsMatch = badgeText.match(/^(\d+)\s*=\s*(\d+)$/);
    if (source.buy_qty == null && source.reward_qty == null && !plusMatch && !equalsMatch) return "";
    const buyQty = Math.max(1, Math.floor(Number(source.buy_qty ?? (plusMatch && plusMatch[1]) ?? (equalsMatch && equalsMatch[2]) ?? 0)) || 1);
    const equalsRewardQty = equalsMatch ? Math.max(1, Number(equalsMatch[1] || 0) - Number(equalsMatch[2] || 0)) : 0;
    const rewardQty = Math.max(1, Math.floor(Number(source.reward_qty ?? (plusMatch && plusMatch[2]) ?? equalsRewardQty ?? 0)) || 1);
    return String(buyQty + rewardQty) + "=" + String(buyQty);
  }

  function isImportantMessageProductConfigurable(product) {
    const blocksConfig = product && product.blocks_config && typeof product.blocks_config === "object"
      ? product.blocks_config
      : null;
    return Boolean(
      product && product.hasConfigurable
      || product && product.preview && product.preview.hasConfigurable
      || blocksConfig && (blocksConfig.variants || blocksConfig.options || blocksConfig.ingredients)
      || Array.isArray(product && product.variants) && product.variants.length
      || Array.isArray(product && product.options) && product.options.length
      || Array.isArray(product && product.ingredients) && product.ingredients.length
    );
  }

  function buildImportantMessageDetailsActionHtml(item) {
    const itemId = Math.trunc(Number(item && item.id || 0));
    const actionType = getImportantMessageActionType(item);
    if (actionType === "promo_code") {
      const hasPromo = item.promo_claimable === true || !!String(item.promo_code || "").trim() || item.promo_code_masked === true;
      if (!hasPromo && item.promo_claimable!==false) return "";
      const account=hasPromoAccount();
      const received=account && item.promo_claimed && !item.promo_code_masked && item.promo_code;
      const code=received ? item.promo_code : '';
      const busy=importantMessagesClaimingIds.has(itemId);
      const error=promoErrors.get(itemId);
      if(item.bonus_reward_id){
        const claimed=account && item.promo_claimed;
        const unavailable=!claimed && item.promo_claimable===false;
        const status=claimed?'Бонусы начислены':unavailable?(error || 'Бонусы недоступны'):busy?'Начисляем бонусы…':'Бонусы';
        return window.SharedMarketingBanner.promoScratchHtml(account && !unavailable?item.gift_amount:'',status,true,window.formatShopBonusMoney);
      }
      const label=received?'Добавлено в «Промокоды»':item.promo_claimable===false?(error || 'Промокод недоступен'):
        !account?'':busy?'Получаем промокод…':'Сотри и получи скидку';
      return window.SharedMarketingBanner.promoScratchHtml(code,label);
    }
    const productId = actionType === "product" ? Number(item.product_id || 0) : 0;
    if (productId > 0) {
      return '<div class="shop-important-message-details__promo-block important-message-modal-promo"><button class="important-message-modal-claim-btn shop-important-message-card__action-btn" type="button" data-important-product-id="' + Math.trunc(productId) + '">Заказать</button></div>';
    }
    return "";
  }

  function buildImportantMessageProductsHtml(item) {
    if (getImportantMessageActionType(item) !== "product_collection") return "";
    const embedded = new Map((Array.isArray(item.products) ? item.products : []).map(function (product) {
      return [Number(product && product.id || 0), product];
    }));
    const ids = (Array.isArray(item.product_ids) ? item.product_ids : []).map(Number).filter(function (id) { return id > 0; });
    const cards = ids.map(function (id) {
      const product = importantMessageProducts.get(id) || embedded.get(id);
      if (!product) return "";
      const imageUrl = getImportantMessageImage(product);
      const title = String(product.name || product.title || ("Товар #" + Math.trunc(id)));
      const price = getImportantMessageProductPrice(product);
      const oldPrice = getImportantMessageProductOldPrice(product);
      const hasOldPrice = oldPrice > price && price >= 0;
      const discountText = getImportantMessageProductDiscountText(product, price, oldPrice);
      const promoBadgeText = getImportantMessageProductPromoBadgeText(product);
      const descriptionLines = getImportantMessageProductDefaultLines(product);
      return '<button class="shop-important-message-details__product-card" type="button" data-important-product-id="' + Math.trunc(id) + '">' +
        '<span class="shop-important-message-details__product-media">' +
          (imageUrl ? '<img class="shop-important-message-details__product-image" src="' + escapeImportantMessageHtml(imageUrl) + '" alt="" loading="lazy">' : '<span class="shop-important-message-details__product-fallback"></span>') +
          (promoBadgeText ? '<span class="shop-important-message-details__product-badge is-promo">' + escapeImportantMessageHtml(promoBadgeText) + '</span>' : '') +
          (discountText ? '<span class="shop-important-message-details__product-badge is-discount' + (promoBadgeText ? ' has-promo' : '') + '">' + escapeImportantMessageHtml(discountText) + '</span>' : '') +
          (isImportantMessageProductConfigurable(product) ? '<span class="shop-important-message-details__product-configure">Настроить ›</span>' : '') +
        '</span>' +
        '<span class="shop-important-message-details__product-info">' +
          '<span class="shop-important-message-details__product-title">' + escapeImportantMessageHtml(title) + '</span>' +
          '<span class="shop-important-message-details__product-description">' + descriptionLines.map(function (line) {
            return '<span>• ' + escapeImportantMessageHtml(line) + '</span>';
          }).join("") + '</span>' +
          '<span class="shop-important-message-details__product-footer">' +
            '<span class="shop-important-message-details__product-price-stack">' +
              (hasOldPrice ? '<span class="shop-important-message-details__product-old-price">' + escapeImportantMessageHtml(formatImportantMessagePrice(oldPrice)) + '</span>' : '') +
              '<strong class="shop-important-message-details__product-price">' + escapeImportantMessageHtml(formatImportantMessagePrice(price)) + '</strong>' +
            '</span>' +
            '<span class="shop-important-message-details__product-action" aria-hidden="true"><i class="fas fa-plus"></i></span>' +
          '</span>' +
        '</span>' +
      '</button>';
    }).filter(Boolean).join("");
    return cards ? '<div class="shop-important-message-details__product-grid">' + cards + '</div>' : "";
  }

  function syncPromoEngagement(id){
    const stats=getImportantMessageById(id)?.stats || {};
    const controls=importantMessageDetails.querySelector('.promo-engagement');
    if(!controls)return;
    const settingsKey=JSON.stringify(promoSettings);
    if(controls.dataset.engagementSettings!==settingsKey){
      const updated=window.SharedMarketingBanner.createEngagement(promoSettings,stats,true);
      controls.replaceChildren(...updated.childNodes);controls.dataset.engagementSettings=settingsKey;
    }else window.SharedMarketingBanner.syncEngagement(controls,stats);
  }
  function renderImportantMessageDetails(itemId, initialScrollTop) {
    const safeId = Math.trunc(Number(itemId || 0));
    const item = importantMessagesItems.find(function (entry) {
      return Number(entry && entry.id || 0) === safeId;
    });
    if (!item) {
      importantMessageDetails.innerHTML = '<div class="shop-important-messages-state-card"><i class="far fa-circle-xmark" aria-hidden="true"></i><h3 class="shop-important-messages-state-card__title">Сообщение не найдено</h3></div>';
      return;
    }
    const imageUrl = resolveImportantMessageAssetUrl(item.image_url);
    const linkUrl = resolveImportantMessageLinkUrl(item.link_url);
    const previous=detachImportantMessageScroll && importantMessageDetails.dataset.promoId===String(safeId)
      ?importantMessageDetails.querySelector('.marketing-promo-view'):null;
    const actionHtml=buildImportantMessageDetailsActionHtml(item);
    const contentKey=JSON.stringify([imageUrl,item.title,item.body,item.button,linkUrl]);
    const coupon=previous?.querySelector('.important-message-modal-promo.scratch-promo');
    const couponKey=JSON.stringify([actionHtml,getImportantMessagesCacheKey()]);
    if(coupon && getImportantMessageActionType(item)==='promo_code' && actionHtml
      && importantMessageDetails.contentKey===contentKey){
      if(importantMessageDetails.couponKey!==couponKey){
        const login=coupon.querySelector('.scratch-login');
        detachPromoScratch?.();
        coupon.outerHTML=actionHtml;
        importantMessageDetails.couponKey=couponKey;
        bindImportantPromoCoupon(item,safeId);
        if(login && hasPromoAccount() && !matchMedia('(prefers-reduced-motion: reduce)').matches){
          const foil=previous.querySelector('.scratch-foil');
          if(foil){
            login.disabled=true;
            foil.after(login);
            login.animate([{opacity:1},{opacity:0}],{duration:250,easing:'ease-out'}).onfinish=()=>login.remove();
            foil.animate([{filter:'blur(3px)'},{filter:'blur(0)'}],{duration:250,easing:'ease-out'});
          }
        }
      }
      syncPromoEngagement(safeId);
      return;
    }
    const html=window.SharedMarketingBanner.buildPromoContent(item,{
      imageUrl,
      actionHtml,
      productsHtml:item.button?'':buildImportantMessageProductsHtml(item),
      linkHtml:!item.button && linkUrl?'<button class="shop-important-message-details__link-btn" type="button" data-important-link-url="'+escapeImportantMessageHtml(linkUrl)+'"><span>\u041e\u0442\u043a\u0440\u044b\u0442\u044c</span><i class="fas fa-arrow-right" aria-hidden="true"></i></button>':'',
    });
    const key=JSON.stringify([html,item.button,item.promo_claimed,getImportantMessagesCacheKey()]);
    if(previous && importantMessageDetails.promoKey===key){syncPromoEngagement(safeId);return;}
    const offset=initialScrollTop ?? previous?.scrollTop;
    detachImportantMessageScroll?.();detachImportantMessageScroll=null;
    importantMessageDetails.classList.add('marketing-banner-photo');
    importantMessageDetails.dataset.promoId=String(safeId);
    importantMessageDetails.promoKey=key;
    importantMessageDetails.contentKey=contentKey;
    importantMessageDetails.couponKey=couponKey;
    importantMessageDetails.innerHTML=html;
    const sheet=importantMessageDetails.querySelector('[data-promo-sheet]') || importantMessageDetails;
    if(item.button?.enabled){
      const button=window.SharedMarketingBanner.createActionButton(item.button,action=>{
        if(action.type==='none')return;
        trackPromoClick(button,'button',action.id,safeId);
        return openImportantMessageAction(action,item);
      });sheet.append(button);
    }
    const stats=item.stats || {};
    const controls=window.SharedMarketingBanner.createEngagement(promoSettings,stats,true);
    controls.classList.add('promo-engagement');controls.dataset.engagementSettings=JSON.stringify(promoSettings);
    sheet.append(controls);
    controls.addEventListener('click',event=>{const button=event.target.closest('[data-banner-reaction]');if(button)void sendPromoEvent(safeId,getImportantMessageById(safeId)?.stats?.reaction===button.dataset.bannerReaction?'none':button.dataset.bannerReaction);});
    const detachScroll=window.SharedMarketingBanner.bindPromoScroll(importantMessageDetails.querySelector('.marketing-promo-view'),modal,{initialScrollTop:offset});
    bindImportantPromoCoupon(item,safeId);
    detachImportantMessageScroll=()=>{
      detachPromoScratch?.();
      detachPromoScratch=null;
      detachScroll?.();
    };
  }

  function bindImportantPromoCoupon(item,safeId){
    enablePromoCopy(importantMessageDetails.querySelector('.scratch-promo .important-message-modal-promo-pill'),item);
    const scope=getImportantMessagesCacheKey();
    if(!needsPromoScratch(item)){detachPromoScratch=null;return;}
    detachPromoScratch=window.SharedMarketingBanner.ScratchPromoCode(importantMessageDetails,()=>{
      if(scope!==getImportantMessagesCacheKey() || !hasPromoAccount()){
        renderImportantMessageDetails(safeId);
        return;
      }
      const current=getImportantMessageById(safeId);
      if(!current)return;
      importantMessageDetails.couponKey=null;
      current.stats={...current.stats,scratched:true};
      saveImportantMessagesCache();
      void sendPromoEvent(safeId,'scratch');
      void claimImportantMessagePromo(safeId);
    },{
      locked:!hasPromoAccount(),
      canScratch:()=>scope===getImportantMessagesCacheKey() && hasPromoAccount(),
      onLogin:()=>requestImportantPromoLogin(safeId)
    });
  }

  function syncImportantMessageHeroParallax() {
    window.SharedMarketingBanner.syncPromoHeader(modalHeader,importantMessageDetails.querySelector('[data-promo-sheet]'));
    const maxScroll = getImportantMessageDetailsMaxScrollTop();
    importantMessageParallaxMaxScroll = maxScroll;
    importantMessageDetailsView.style.setProperty("--shop-important-message-parallax-distance", String(maxScroll * 0.8) + "px");
    if (usesImportantMessageParallaxCompositorScroll()) setImportantMessageParallaxScrollOffset(importantMessageParallaxScrollOffset);
  }

  function usesImportantMessageParallaxCompositorScroll() {
    return !importantMessageDetails.classList.contains('marketing-banner-photo') && isCompanyChatPageMode() && !supportsNativeImportantMessageParallax;
  }

  function setImportantMessageParallaxScrollOffset(value) {
    const nextOffset = Math.max(0, Math.min(importantMessageParallaxMaxScroll, Number(value || 0)));
    importantMessageParallaxScrollOffset = nextOffset;
    scheduleImportantMessageParallaxPaint();
  }

  function scheduleImportantMessageParallaxPaint() {
    if (importantMessageParallaxPaintFrame) return;
    importantMessageParallaxPaintFrame = window.requestAnimationFrame(function () {
      importantMessageParallaxPaintFrame = 0;
      const pixelRatio = Math.max(1, Number(window.devicePixelRatio || 1));
      const renderedOffset = Math.round(importantMessageParallaxScrollOffset * pixelRatio) / pixelRatio;
      importantMessageDetails.style.transform = "translate3d(0,-" + String(renderedOffset) + "px,0)";
      window.SharedMarketingBanner.syncPromoHeader(modalHeader,importantMessageDetails.querySelector('[data-promo-sheet]'));
      if (importantMessageHeroImage) importantMessageHeroImage.style.transform = "translate3d(0," + String(renderedOffset * 0.8) + "px,0)";
    });
  }

  function resetImportantMessageParallaxCompositorScroll() {
    stopImportantMessageParallaxInertia();
    if (importantMessageParallaxPaintFrame) window.cancelAnimationFrame(importantMessageParallaxPaintFrame);
    importantMessageParallaxPaintFrame = 0;
    importantMessageParallaxTouch = null;
    importantMessageParallaxScrollOffset = 0;
    importantMessageParallaxMaxScroll = 0;
    importantMessageDetails.style.transform = "";
    if (importantMessageHeroImage) importantMessageHeroImage.style.transform = "";
    importantMessageHeroImage = null;
  }

  function stopImportantMessageParallaxInertia() {
    if (importantMessageParallaxInertiaFrame) window.cancelAnimationFrame(importantMessageParallaxInertiaFrame);
    importantMessageParallaxInertiaFrame = 0;
  }

  function startImportantMessageParallaxInertia(initialVelocity) {
    stopImportantMessageParallaxInertia();
    let velocity = Number(initialVelocity || 0);
    let previousTime = performance.now();
    const step = function (time) {
      const elapsed = Math.min(32, Math.max(1, Number(time || 0) - previousTime));
      previousTime = Number(time || 0);
      velocity *= Math.pow(0.92, elapsed / 16);
      if (Math.abs(velocity) < 0.02 || messageCenterScreen !== "important-details") {
        importantMessageParallaxInertiaFrame = 0;
        return;
      }
      const before = importantMessageParallaxScrollOffset;
      setImportantMessageParallaxScrollOffset(before + velocity * elapsed);
      if (Math.abs(importantMessageParallaxScrollOffset - before) < 0.01) {
        importantMessageParallaxInertiaFrame = 0;
        return;
      }
      importantMessageParallaxInertiaFrame = window.requestAnimationFrame(step);
    };
    importantMessageParallaxInertiaFrame = window.requestAnimationFrame(step);
  }

  function scheduleImportantMessageHeroParallaxLayout() {
    if (importantMessageParallaxLayoutFrame) return;
    importantMessageParallaxLayoutFrame = window.requestAnimationFrame(function () {
      importantMessageParallaxLayoutFrame = 0;
      if (messageCenterScreen !== "important-details") return;
      syncImportantMessageHeroParallax();
    });
  }

  function getImportantMessageDetailsMaxScrollTop() {
    return Math.max(0, Number(importantMessageDetailsView.scrollHeight || 0) - Number(importantMessageDetailsView.clientHeight || 0));
  }

  function renderImportantMessageDetailsState(title, iconClass) {
    importantMessageDetails.innerHTML =
      '<div class="shop-important-messages-state-card">' +
        '<i class="' + escapeImportantMessageHtml(iconClass || "far fa-circle-xmark") + '" aria-hidden="true"></i>' +
        '<h3 class="shop-important-messages-state-card__title">' + escapeImportantMessageHtml(title) + '</h3>' +
      '</div>';
  }

  function getImportantMessageById(itemId) {
    const safeId = Number(itemId || 0);
    return importantMessagesItems.find(function (item) { return Number(item && item.id || 0) === safeId; }) || null;
  }

  async function requestImportantPromoLogin(itemId) {
    if(promoLoginPending)return;
    promoLoginPending=true;
    const store=getActiveStoreId();
    const initialScope=getImportantMessagesCacheKey();
    const restore=async (refresh)=>{
      if(!promoLoginPending)return;
      try{
        if(!refresh && initialScope===getImportantMessagesCacheKey())return;
        if(store!==getActiveStoreId())return;
        syncImportantMessagesCacheScope();
        const scope=getImportantMessagesCacheKey();
        const items=await loadImportantMessages({force:true});
        if(scope!==getImportantMessagesCacheKey() || activeImportantMessageId!==itemId
          || messageCenterScreen!=='important-details' || !overlay.classList.contains('is-open'))return;
        if(getImportantMessageById(itemId))renderImportantMessageDetails(itemId);
        else if(items)leaveImportantMessageDetailsAfterScopeChange();
        else showToast('Не удалось обновить промокод. Проверьте подключение к интернету.');
      }finally{
        promoLoginPending=false;
        overlay.inert=false;
        document.body.classList.remove('shop-promo-login-open');
      }
    };
    try{
      await window.ensureShopLateLoaded();
      if(store!==getActiveStoreId() || itemId!==activeImportantMessageId || overlay.hidden){
        promoLoginPending=false;
        return;
      }
      overlay.inert=true;
      document.body.classList.add('shop-promo-login-open');
      window.openLoginSheet({
        requireAccount:true,phone:getCustomerToken()?.startsWith('g_') ? getCustomerCache()?.phone : undefined,
        onSuccess:()=>restore(true),onCancel:()=>restore(false)
      });
    }catch(error){
      console.error('PROMO_LOGIN_FAILED',error);
      await restore(false);
      showToast('Не удалось открыть вход. Попробуйте ещё раз.');
    }
  }

  function claimImportantMessagePromo(itemId) {
    const safeId = Math.trunc(Number(itemId || 0));
    const item = getImportantMessageById(safeId);
    if (!(safeId > 0) || importantMessagesClaimingIds.has(safeId)) return Promise.resolve();
    if (!item || item.promo_claimable === false || item.promo_claimed === true) {
      return Promise.resolve();
    }
    if (!hasPromoAccount()) {
      requestImportantPromoLogin(safeId);
      return Promise.resolve();
    }
    promoErrors.delete(safeId);
    const claiming=importantMessagesClaimingIds;
    const claimToken = getCustomerToken();
    const claimStore = getActiveStoreId();
    const isCurrentClaim = () => claiming===importantMessagesClaimingIds && getCustomerToken() === claimToken && getActiveStoreId() === claimStore;
    importantMessagesClaimingIds.add(safeId);
    return promoCommand('promo.claim',safeId,{context:{page:location.pathname,placement:importantMessageOrigin==='banner'?'banner':'promo'}}).then(function (json) {
      if (!isCurrentClaim()) return;
      const data = json && json.data && typeof json.data === "object" ? json.data : {};
      if(data.promo_claimed!==true || (item.bonus_reward_id?!(Number(data.gift_amount)>0):!(Number(data.promo_code_id)>0) || !String(data.promo_code || '').trim()))throw new Error('PROMO_CLAIM_NOT_CONFIRMED');
      const current=getImportantMessageById(safeId);
      if (current) {
        if(item.bonus_reward_id)current.gift_amount=Number(data.gift_amount);
        else current.promo_code = String(data.promo_code);
        current.promo_code_id = data.promo_code_id == null ? current.promo_code_id : data.promo_code_id;
        current.promo_code_masked = false;
        current.promo_claimed = true;
        current.promo_claimable = true;
        saveImportantMessagesCache();
      } else {
        loadImportantMessages({ force: true }).catch(function () {});
      }
      if(item.bonus_reward_id)void window.showPromoBonusResult(data.modal_event).catch(error=>console.error('PROMO_BALANCE_REFRESH_FAILED',error));
      if (typeof window.invalidateCheckoutBenefitsClientCache === "function") {
        window.invalidateCheckoutBenefitsClientCache({ preview: true, progressProducts: false });
      }
      if (typeof window.invalidateBenefitsStore === "function") {
        window.invalidateBenefitsStore({ orderChanged: true, detailsChanged: true });
      }
      if (typeof window.refreshBenefitsStore === "function") {
        Promise.resolve(window.refreshBenefitsStore({ force: true })).catch(function () {});
      }
    }).catch(function (err) {
      if (!isCurrentClaim()) return;
      if (String(err && err.message || "") === "UNAUTHORIZED") {
        verifiedPromoScope='';
        importantMessagesListRenderKey=null;
        return;
      }
      const current=getImportantMessageById(safeId);
      const reason=err?.message;
      if(item.bonus_reward_id && reason==='BONUS_JOIN_REQUIRED'){
        void window.joinPromoBonusProgram(()=>{if(isCurrentClaim())void claimImportantMessagePromo(safeId);});
        return;
      }
      if(item.bonus_reward_id && current && ['GIFT_LIMIT','GIFT_AUDIENCE','BONUS_ACCOUNT_INACTIVE','PROMO_NOT_AVAILABLE','NOT_FOUND'].includes(reason)){
        current.promo_claimable=false;
        promoErrors.set(safeId,reason==='GIFT_LIMIT'?'Лимит начислений исчерпан':reason==='GIFT_AUDIENCE'?'Акция недоступна для вашего аккаунта':'Бонусы недоступны');
      }else if(current && ['PROMO_NOT_AVAILABLE','PROMO_CLAIM_UNAVAILABLE','NOT_FOUND'].includes(reason)){
        current.promo_claimable=false;
        promoErrors.set(safeId,reason==='PROMO_CLAIM_UNAVAILABLE'?'Промокоды закончились':'Промокод недоступен');
      }else{
        if(messageCenterScreen==='important-details' && activeImportantMessageId===safeId){
          showToast(['SHOP_WEBSOCKET_UNAVAILABLE','PROMO_SOCKET_UNAVAILABLE'].includes(reason)
            ? 'Проверьте подключение к интернету' : item.bonus_reward_id?'Не удалось получить бонусы. Сотрите слой заново.':'Не удалось получить промокод. Сотрите слой заново.');
        }
        console.error('PROMO_CLAIM_FAILED',err);
      }
    }).finally(function () {
      claiming.delete(safeId);
      if(!isCurrentClaim())return;
      if (messageCenterScreen === "important-list") renderImportantMessagesList();
      if (messageCenterScreen === "important-details" && activeImportantMessageId === safeId) {
        const current=getImportantMessageById(safeId);
        const pill=importantMessageDetails.querySelector('.scratch-promo .important-message-modal-promo-pill');
        if(current?.promo_claimed && pill && !pill.classList.contains('scratch-active')){
          pill.querySelector('span').textContent=current.bonus_reward_id?'Бонусы начислены':'Добавлено в «Промокоды»';
          const value=pill.querySelector('strong');
          if(current.bonus_reward_id)value.innerHTML='+'+window.formatShopBonusMoney(current.gift_amount);
          else value.textContent=current.promo_code;
          enablePromoCopy(pill,current);
        }else renderImportantMessageDetails(safeId);
      }
    });
  }

  function setMessageCenterView(screen, { reuseDetails = false, initialScrollTop } = {}) {
    const nextScreen = String(screen || "home");
    if(nextScreen==='important-list' && messageCenterScreen!==nextScreen)
      importantMessagesView.classList.toggle('is-restored',messageCenterScreen==='important-details');
    messageCenterScreen = nextScreen;
    const isHome = nextScreen === "home";
    const isList = nextScreen === "important-list";
    const isDetails = nextScreen === "important-details";
    const isUnavailable = nextScreen === "support-unavailable";
    const isSupport = nextScreen === "support";
    const useCompositorScroll = isDetails && usesImportantMessageParallaxCompositorScroll();
    importantMessageDetailsView.classList.toggle("is-compositor-scroll", useCompositorScroll);
    if (!useCompositorScroll) resetImportantMessageParallaxCompositorScroll();
    if (isList) activeImportantMessageId = 0;
    messagesHome.classList.toggle("hidden", !isHome);
    importantMessagesView.classList.toggle("hidden", !isList);
    importantMessageDetailsView.classList.toggle("hidden", !isDetails);
    companyChatUnavailable.classList.toggle("hidden", !isUnavailable);
    modalBody.classList.toggle("is-message-center-mode", !isSupport);
    modalBody.classList.toggle("is-support-chat-mode", isSupport);
    overlay.classList.toggle("is-messages-home", isHome);
    overlay.classList.toggle("is-important-list",isList);
    overlay.classList.toggle("is-important-message-details", isDetails);
    modal.classList.toggle('marketing-promo-presentation',isDetails);
    if(!isDetails){detachImportantMessageScroll?.();detachImportantMessageScroll=null;}
    closeBtn.classList.toggle('hidden',isDetails);
    const closeBanner=isDetails && importantMessageOrigin==='banner' && !isCompanyChatPageMode();
    messagesBackBtn.innerHTML=closeBanner?'<i class="fas fa-xmark" aria-hidden="true"></i>':'<i class="fas fa-arrow-left" aria-hidden="true"></i>';
    messagesBackBtn.setAttribute('aria-label',closeBanner?'\u0417\u0430\u043a\u0440\u044b\u0442\u044c':'\u041d\u0430\u0437\u0430\u0434');

    messagesBackBtn.classList.toggle("hidden", isHome || (isAdminClientChatMode && isSupport && !chatOrderDetailsActive));
    modalTitle.textContent = isHome ? "Сообщения" : isList ? "PROMO сообщения" : isDetails ? "Важное сообщение" : initialModalTitleText;
    const isMobilePage = isCompanyChatPageMode();
    document.body.classList.toggle("shop-company-chat-page-active", isMobilePage);
    document.body.classList.toggle("shop-company-messages-root-active", isMobilePage && isHome);
    if (isList) {
      if(modalHeader.offsetHeight)importantMessagesView.style.setProperty('--list-header-height',modalHeader.offsetHeight+'px');
      renderImportantMessagesList();
      importantMessagesView.scrollTop=importantMessagesListScrollTop;
      syncPromoListHeader();
    }
    if (isDetails && !reuseDetails) renderImportantMessageDetails(activeImportantMessageId,initialScrollTop);
    startImportantMessagesUpdates();
    if (isHome) scheduleMessageCenterChatPreload();
    else cancelMessageCenterChatPreload();
    if (!isSupport) startUnreadPolling();
    renderUnreadBadge(liveEntries);
  }

  function pushMessageCenterHistoryState(screen, itemId) {
    if (!isCompanyChatPageMode() || companyChatHistoryRestoring) return;
    const nextScreen = String(screen || "home");
    const currentState = window.history.state && typeof window.history.state === "object"
      ? window.history.state
      : {};
    const currentScreen = String(currentState.shopCompanyMessagesScreen || "");
    const currentItemId = Math.trunc(Number(currentState.shopImportantMessageId || 0));
    const nextItemId = nextScreen === "important-details" ? Math.trunc(Number(itemId || 0)) : 0;
    if (currentState.shopCompanyChatPage === true && currentScreen === nextScreen && currentItemId === nextItemId) return;
    const rootState = typeof window.buildShopRootHistoryState === "function"
      ? window.buildShopRootHistoryState("chat")
      : {
          ...currentState,
          shopRootPage: true,
          shopRootScreen: "chat",
          shopRootGuard: false,
        };
    const nextState = {
      ...rootState,
      shopCompanyChatPage: true,
      shopCompanyMessagesScreen: nextScreen,
      shopImportantMessageId: nextItemId || undefined,
      shopImportantMessageOrigin:nextScreen==='important-details'?importantMessageOrigin:undefined,
    };
    window.history.pushState(nextState, "", window.location.href);
  }

  function replaceMessageCenterHistoryState(screen, itemId) {
    if (!isCompanyChatPageMode() || window.history.state?.shopCompanyChatPage !== true) return;
    const nextScreen = String(screen || "home");
    const nextItemId = nextScreen === "important-details" ? Math.trunc(Number(itemId || 0)) : 0;
    window.history.replaceState({
      ...window.history.state,
      shopCompanyMessagesScreen: nextScreen,
      shopImportantMessageId: nextItemId || undefined,
      shopImportantMessageOrigin:nextScreen==='important-details'?importantMessageOrigin:undefined,
    }, "", window.location.href);
  }

  function showMessageCenterOverlay(screen, options) {
    const opts = options || {};
    if (!profileChatHost) closeOpenAppModalBeforeChat();
    syncCompanyChatPageHeader();
    if (isCompanyChatPageMode()) {
      ensureCompanyChatHistoryBinding();
      if (!companyChatHistoryRestoring && opts.preserveHistory !== true) {
        pushMessageCenterHistoryState(screen || "home", activeImportantMessageId);
      }
    }
    setMessageCenterView(screen || "home",opts);
    overlay.hidden = false;
    if(screen==='important-list'){
      importantMessagesView.style.setProperty('--list-header-height',modalHeader.offsetHeight+'px');
      importantMessagesView.scrollTop=importantMessagesListScrollTop;
      syncPromoListHeader();
    }
    void overlay.offsetWidth;
    overlay.classList.add("is-open");
    if (!profileChatHost && !isCompanyChatPageMode()) window.AppModal?.animateOpen(modal, { backdrop: overlay });
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("shop-company-chat-open");
    lockBackgroundPageScrollForChat();
    syncOpenButtonActiveState();
  }

  function openMessageCenterEntry() {
    if (isAdminClientChatMode) {
      openCompanyChat();
      return;
    }
    if (suspendedMessageCenterScreen) {
      const targetScreen = suspendedMessageCenterScreen;
      const targetMessageId = suspendedImportantMessageId;
      suspendedMessageCenterScreen = "";
      suspendedImportantMessageId = 0;
      showMessageCenterOverlay(targetScreen);
      if (targetScreen === "important-details" && targetMessageId > 0) {
        showImportantMessageDetails(targetMessageId, { preserveHistory: true });
      }
      return;
    }
    openCompanyChat();
  }

  function showImportantMessagesList(options) {
    const returning=messageCenterScreen==='important-details' && importantMessageOrigin==='list' && importantMessagesItems.length>0;
    importantMessageOrigin='list';
    const opts = options || {};
    if (opts.fromSiteMenu) {
      showMessageCenterOverlay("important-list");
    } else {
      if (opts.preserveHistory !== true) pushMessageCenterHistoryState("important-list", 0);
      setMessageCenterView("important-list");
    }
    if (!returning && !isAdminClientChatMode) loadImportantMessages().catch(function () {});
  }

  const promoEventPending=new Set();
  async function sendPromoEvent(id,type,context={}) {
    const pendingKey=type==='button_click'?newShopSubmissionId():id+':'+(type==='view'||type==='scratch'?type:'reaction');
    if(isAdminClientChatMode || promoEventPending.has(pendingKey))return;
    const scope=getImportantMessagesCacheKey();
    promoEventPending.add(pendingKey);
    try{
      const json=await promoCommand('promo.event',id,{event_type:type,context:{page:location.pathname,placement:importantMessageOrigin==='banner'?'banner':'promo',...context}});
      if(scope!==getImportantMessagesCacheKey())return;
      if(type==='button_click' || type==='scratch')return;
      const item=getImportantMessageById(id);if(item){item.stats={...json.data,scratched:!!(json.data?.scratched || item.stats?.scratched)};if(type==='view' && json.data?.viewed)markImportantMessageRead(item);}
      saveImportantMessagesCache();
      if(messageCenterScreen==='important-details' && activeImportantMessageId===id)syncPromoEngagement(id);
    }catch(error){console.error('PROMO_EVENT_FAILED',error);}
    finally{promoEventPending.delete(pendingKey);}
  }
  function showImportantMessageDetails(itemId, options) {
    const opts = options || {};
    if(messageCenterScreen==='important-list'){importantMessagesListScrollTop=importantMessagesView.scrollTop;importantMessageOrigin='list';}
    if(opts.origin)importantMessageOrigin=opts.origin;
    const safeId = Math.trunc(Number(itemId || 0));
    if (!(safeId > 0)) return;
    if (activeImportantMessageId !== safeId) {
      importantMessageDetailsView.scrollTop = 0;
      importantMessageParallaxScrollOffset = 0;
    }
    activeImportantMessageId = safeId;
    if (opts.preserveHistory !== true) pushMessageCenterHistoryState("important-details", safeId);
    if(messageCenterScreen!=='important-details' || !detachImportantMessageScroll || importantMessageDetails.dataset.promoId!==String(safeId))
      setMessageCenterView("important-details");
    const item = getImportantMessageById(safeId);
    if (item) {
      if(item.stats?.viewed)markImportantMessageRead(item);
      if(!item.stats?.viewed)void sendPromoEvent(safeId,'view');
      const cachedProductIds = getImportantMessageActionType(item) === "product_collection" && Array.isArray(item.product_ids)
        ? item.product_ids
        : [];
      if(cachedProductIds.length)ensureImportantMessagesProductDetails(cachedProductIds).then(function () {
        if (messageCenterScreen === "important-details" && activeImportantMessageId === safeId) renderImportantMessageDetails(safeId);
      });
    }
    if (!item || opts.forceRefresh !== false) {
      if (!item) renderImportantMessageDetailsState("Загружаем сообщение", "far fa-hourglass");
      const requestScopeKey = getImportantMessagesCacheKey();
      loadImportantMessages({force:true})
        .then(function () {
          if (getImportantMessagesCacheKey() !== requestScopeKey) return;
          if (messageCenterScreen !== "important-details" || activeImportantMessageId !== safeId) return;
          const loadedItem = getImportantMessageById(safeId);
          if (!loadedItem) {
            renderImportantMessageDetailsState("Сообщение не найдено", "far fa-circle-xmark");
            return;
          }
          if(!loadedItem.stats?.viewed)void sendPromoEvent(safeId,'view');
          if(loadedItem.stats?.viewed)markImportantMessageRead(loadedItem);
          if(!item && !importantMessageDetails.querySelector('.marketing-promo-view'))renderImportantMessageDetails(safeId);
          const loadedProductIds = getImportantMessageActionType(loadedItem) === "product_collection" && Array.isArray(loadedItem.product_ids)
            ? loadedItem.product_ids
            : [];
          if(loadedProductIds.length)ensureImportantMessagesProductDetails(loadedProductIds).then(function () {
            if (messageCenterScreen === "important-details" && activeImportantMessageId === safeId) renderImportantMessageDetails(safeId);
          });
        })
        .catch(function () {
          if (getImportantMessagesCacheKey() !== requestScopeKey) return;
          if (!item && messageCenterScreen === "important-details" && activeImportantMessageId === safeId) {
            renderImportantMessageDetailsState("Не удалось загрузить сообщение", "far fa-circle-exclamation");
          }
        });
      return;
    }
    if(item?.stats?.viewed)markImportantMessageRead(item);
    const productIds = item && getImportantMessageActionType(item) === "product_collection" && Array.isArray(item.product_ids)
      ? item.product_ids
      : [];
    if(productIds.length)ensureImportantMessagesProductDetails(productIds).then(function () {
      if (messageCenterScreen === "important-details" && activeImportantMessageId === safeId) renderImportantMessageDetails(safeId);
    });
  }

  function leaveSupportChatForMessages() {
    if (notificationPermissionPromptOpen && modal.querySelector('.app-modal-confirmation')) window.AppModal.close('chat-navigation');
    if (!isSupportChatOpen()) return;
    if (window.ShopPresence && typeof window.ShopPresence.setMode === "function") {
      window.ShopPresence.setMode("site");
    }
    supportChatOpenGeneration += 1;
    attachPreviewDraftRestoreToken += 1;
    stopSharedThreadPolling();
    stopLocalTypingSession({ flush: true });
    saveFeedScrollPosition({ persist: true });
    syncVisibleChatReadState({ force: true, flushRemote: true, preserveViewport: true });
    closeAttachPreview({ focusComposer: false, clearPersistedDraft: false });
    closeMessageImageViewer();
    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    hideChatOrderDetailsView();
    if (selectedMessageIds.size > 0) clearSelectionMode();
    if (pendingDeleteConfirm) closeDeleteConfirm();
    cancelEditingMessage();
    resetFeedImageDrop();
    releaseFeedEdgeSpring({ immediate: true });
    // Dismiss the native keyboard before returning to non-input message screens.
    if (hasFocusedChatTextInput()) document.activeElement.blur();
    unbindMobileKeyboardViewportSync();
    persistFeedScrollPositionSnapshot();
    pendingFeedRestoreState = null;
    setChatBootstrapLoading(false);
    startUnreadPolling({ forceRefresh: true });
    pauseNotificationChatWait();
    scheduleNotificationPermissionPrompt("chat-close");
  }

  function navigateMessageCenterBack() {
    if(messageCenterScreen==='important-details' && importantMessageOrigin==='banner' && !isCompanyChatPageMode()){closeCompanyChat();return;}
    if (chatOrderDetailsActive) {
      hideChatOrderDetailsView();
      return;
    }
    if (
      isCompanyChatPageMode()
      && messageCenterScreen !== "home"
      && window.history.state?.shopCompanyChatPage === true
    ) {
      window.history.back();
      return;
    }
    if (messageCenterScreen === "important-details") {
      replaceMessageCenterHistoryState("important-list", 0);
      showImportantMessagesList({ preserveHistory: true });
      return;
    }
    closeCompanyChat();
  }

  function suspendMessageCenterForExternalView() {
    suspendedMessageCenterScreen = messageCenterScreen;
    suspendedImportantMessageId = activeImportantMessageId;
    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    overlay.hidden = true;
    document.body.classList.remove("shop-company-chat-open", "shop-company-chat-page-active", "shop-company-messages-root-active");
    unlockBackgroundPageScrollForChat();
    syncOpenButtonActiveState();
  }

  function openImportantMessageProduct(productId) {
    const id=Math.trunc(Number(productId || 0));if(id>0)void openImportantMessageAction({type:'product',id});
  }
  async function openImportantMessageAction(action,item){
    if(action.type==='link')return window.executeMarketingBannerAction(action,{banner:item});
    const returnScreen=messageCenterScreen==='important-list'?'important-list':'important-details',returnMessageId=activeImportantMessageId,returnScopeKey=getImportantMessagesCacheKey();
    const savedView=isCompanyChatPageMode()?importantMessageDetails.querySelector('.marketing-promo-view'):null;
    const savedScroll=savedView?.scrollTop;
    const restoreMessageCenter=()=>{
      const nextScreen=returnScreen==='important-details' && getImportantMessagesCacheKey()!==returnScopeKey?'important-list':returnScreen;
      suspendedMessageCenterScreen='';suspendedImportantMessageId=0;
      const reuseDetails=nextScreen==='important-details' && savedView && activeImportantMessageId===returnMessageId && importantMessageDetails.contains(savedView);
      showMessageCenterOverlay(nextScreen,{preserveHistory:true,reuseDetails});
      if(reuseDetails)savedView.scrollTop=savedScroll;
      else if(nextScreen==='important-details' && returnMessageId>0)showImportantMessageDetails(returnMessageId,{preserveHistory:true});
    };
    suspendMessageCenterForExternalView();
    try{await window.executeMarketingBannerAction(action,{banner:item,onBack:restoreMessageCenter});}
    catch(error){restoreMessageCenter();throw error;}
  }

  function openCompanyChat() {
    if (!chatRuntimeSettings.isEnabled && !isAdminClientChatMode) {
      showMessageCenterOverlay("support-unavailable");
      return;
    }
    showMessageCenterOverlay("support");
    if (window.ShopPresence && typeof window.ShopPresence.setMode === "function") {
      window.ShopPresence.setMode("chat");
    }
    const openGeneration = ++supportChatOpenGeneration;
    suppressIncomingAlertsFor(1800);
    cancelDeferredClosedFeedPersist();
    preloadEmojiAtlas();
    if (!emojiPickerInitialized) {
      emojiPickerInitialized = true;
      probeEmojiAssetsAvailability();
      normalizeQuickReactionButtons();
      decorateComposerEmojiControls();
      renderEmojiPicker();
      ensureEmojiDatasetLoaded().catch(function () {});
    }
    ensureContextMenu();
    hideChatOrderDetailsView();
    stopUnreadPolling();
    const profileSwitched = refreshChatClientProfileIfNeeded({ pull: true });
    syncModalTitleWithActiveProfile();
    queueWebPushSubscriptionSync({
      clientId: getActiveChatClientId(),
      immediate: true,
    });
    pendingFeedRestoreState = loadPersistedFeedViewportState(getActiveChatClientId());
    pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
    if (!initialized) {
      // Initialize local thread view once before first remote pull.
      if (!Array.isArray(liveEntries) || liveEntries.length <= 0) {
        resetConversation();
      }
      initialized = true;
    }
    closeAttachPreview({ focusComposer: false, clearPersistedDraft: false });
    hideEmojiPopover();
    bindMobileKeyboardViewportSync();
    setMobileKeyboardInset(0);
    releaseFeedEdgeSpring({ immediate: true });
    const shouldLockPageBeforeOpen = isIOSMobileBrowser();
    if (shouldLockPageBeforeOpen) {
      lockBackgroundPageScrollForChat();
      captureMobileKeyboardViewportBaseBottom({ force: true });
    }
    overlay.hidden = false;
    if(screen==='important-list'){
      importantMessagesView.style.setProperty('--list-header-height',modalHeader.offsetHeight+'px');
      importantMessagesView.scrollTop=importantMessagesListScrollTop;
      syncPromoListHeader();
    }
    void overlay.offsetWidth;
    overlay.classList.add("is-open");
    if (!profileChatHost && !isCompanyChatPageMode()) window.AppModal?.animateOpen(modal, { backdrop: overlay });
    overlay.setAttribute("aria-hidden", "false");
    syncOpenButtonActiveState();
    document.body.classList.add("shop-company-chat-open");
    document.body.classList.toggle("shop-company-chat-page-active", isCompanyChatPageMode());
    updateNotificationChatWait();
    if (!shouldLockPageBeforeOpen) {
      lockBackgroundPageScrollForChat();
      captureMobileKeyboardViewportBaseBottom({ force: true });
    }
    syncIosOverlayViewportShift();
    requestAnimationFrame(syncIosOverlayViewportShift);
    requestAnimationFrame(function () {
      requestAnimationFrame(syncIosOverlayViewportShift);
    });
    scheduleLockedPageScrollRepair();
    syncIosKeyboardSheetLock({
      viewportHeight: getIosSheetViewportHeight(),
      allowShrink: true,
    });
    scheduleScrollDownComposerExtraOffsetSync();
    scheduleMobileKeyboardInsetSync();
    renderTypingIndicator();
    const showBootstrapLoader = !hasLoadedSharedThreadOnce;
    if (showBootstrapLoader) {
      setChatBootstrapLoading(true);
    }
    requestAnimationFrame(function () {
      const initialPullPromise = profileSwitched
        ? Promise.resolve(false)
        : pullSharedThreadFromServer({ force: true });
      initialPullPromise
        .catch(function () { return false; })
        .finally(function () {
          if (openGeneration !== supportChatOpenGeneration) return;
          if (!isSupportChatOpen()) {
            setChatBootstrapLoading(false);
            return;
          }
          const welcomeMessage = ensureDailyWelcomeMessage();
          if (welcomeMessage) {
            renderThread();
            enqueueSharedMutation(function () {
              return remoteCreateSharedMessage(welcomeMessage);
            });
          }
          const focusedPushMessage = flushPendingPushMessageFocus();
          if (!focusedPushMessage) {
            const restored = restoreFeedScrollPosition({ preferPersisted: true });
            if (!restored) {
              scrollToBottom(false, true);
            } else {
              syncPendingFeedCountByViewport();
              updateScrollDownButton();
            }
          } else {
            syncPendingFeedCountByViewport();
            updateScrollDownButton();
          }
          if (isMobileChatViewport()) {
            requestAnimationFrame(function () {
              tryApplyPendingFeedRestoreState();
            });
            window.setTimeout(function () {
              tryApplyPendingFeedRestoreState();
            }, 180);
            window.setTimeout(function () {
              tryApplyPendingFeedRestoreState();
            }, 360);
          } else {
            window.setTimeout(function () {
              tryApplyPendingFeedRestoreState();
            }, 0);
            window.setTimeout(function () {
              tryApplyPendingFeedRestoreState();
            }, 220);
          }
          syncComposerRichPreview({});
          if (!shouldUseNativeMobileEmojiKeyboard()) {
            focusChatTextField(input);
            scheduleMobileKeyboardInsetSyncBurst();
          } else {
            setMobileKeyboardInset(0);
          }
          setChatBootstrapLoading(false);
          startSharedThreadPolling();
          scheduleVisibleChatReadSync({ preserveViewport: true });
          restorePersistedAttachPreviewDraft(getActiveChatClientId()).catch(function () {});
        });
    });
  }

  function closeCompanyChat(options) {
    if (notificationPermissionPromptOpen && modal.querySelector('.app-modal-confirmation')) window.AppModal.close('chat-close');
    const closeOptions = options && typeof options === "object" ? options : {};
    if (window.ShopPresence && typeof window.ShopPresence.setMode === "function") {
      window.ShopPresence.setMode("site");
    }
    if (
      isCompanyChatPageMode()
      && closeOptions.fromHistory !== true
      && window.history.state?.shopCompanyChatPage === true
    ) {
      window.history.back();
      return;
    }
    if (!profileChatHost && !isCompanyChatPageMode() && !closeOptions.afterAnimation && window.AppModal?.animateClose(modal, {
      backdrop: overlay,
      onFinish: () => closeCompanyChat({ ...closeOptions, afterAnimation: true }),
    })) return;
    window.AppModal?.cancelOpenAnimation(modal);
    window.AppModal?.cancelOpenAnimation(overlay);
    const closeAsMobilePage = isCompanyChatPageMode()
      && document.body.classList.contains("shop-company-chat-page-active");
    if (!isSupportChatOpen()) {
      supportChatOpenGeneration += 1;
      cancelMessageCenterChatPreload();
      overlay.classList.remove("is-open", "is-messages-home", "is-important-message-details");
      overlay.setAttribute("aria-hidden", "true");
      if (closeAsMobilePage || closeOptions.afterAnimation) {
        overlay.hidden = true;
      } else {
        window.setTimeout(function () {
          if (overlay.classList.contains("is-open")) return;
          overlay.hidden = true;
        }, 240);
      }
      document.body.classList.remove("shop-company-chat-open", "shop-company-chat-page-active", "shop-company-messages-root-active");
      unlockBackgroundPageScrollForChat();
      detachImportantMessageScroll?.();detachImportantMessageScroll=null;
      modal.classList.remove('marketing-promo-presentation');
      closeBtn.classList.remove('hidden');
      importantMessageOrigin='list';
      messageCenterScreen = "closed";
      suspendedMessageCenterScreen = "";
      suspendedImportantMessageId = 0;
      modalBody.classList.remove("is-message-center-mode", "is-support-chat-mode");
      syncOpenButtonActiveState();
      renderUnreadBadge(liveEntries);
      startUnreadPolling();
      finishMessageCenterNavigation();
      return;
    }
    supportChatOpenGeneration += 1;
    stopSharedThreadPolling();
    stopLocalTypingSession({ flush: true });
    saveFeedScrollPosition({ persist: true });
    syncVisibleChatReadState({ force: true, flushRemote: true, preserveViewport: true });
    closeAttachPreview({ focusComposer: false, clearPersistedDraft: false, afterAnimation: true });
    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    hideChatOrderDetailsView();
    if (selectedMessageIds.size > 0) clearSelectionMode();
    if (pendingDeleteConfirm) closeDeleteConfirm(true);
    cancelEditingMessage();
    resetFeedImageDrop();
    releaseFeedEdgeSpring({ immediate: true });
    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    syncOpenButtonActiveState();
    if (closeAsMobilePage || closeOptions.afterAnimation) {
      overlay.hidden = true;
    } else {
      window.setTimeout(function () {
        if (overlay.classList.contains("is-open")) return;
        overlay.hidden = true;
      }, 240);
    }
    document.body.classList.remove("shop-company-chat-open");
    document.body.classList.remove("shop-company-chat-page-active");
    document.body.classList.remove("shop-company-messages-root-active");
    overlay.classList.remove("is-messages-home", "is-important-message-details");
    messageCenterScreen = "closed";
    suspendedMessageCenterScreen = "";
    suspendedImportantMessageId = 0;
    modalBody.classList.remove("is-message-center-mode", "is-support-chat-mode");
    cancelMessageCenterChatPreload();
    unlockBackgroundPageScrollForChat();
    unbindMobileKeyboardViewportSync();
    persistFeedScrollPositionSnapshot();
    scheduleDeferredClosedFeedPersist();
    pendingFeedRestoreState = null;
    pendingFeedRestoreMutationVersion = sharedThreadMutationVersion;
    setChatBootstrapLoading(false);
    renderUnreadBadge(liveEntries);
    renderTypingIndicator();
    startUnreadPolling();
    pauseNotificationChatWait();
    scheduleNotificationPermissionPrompt("chat-close");
    finishMessageCenterNavigation();
  }

  function resetConversation() {
    pauseNotificationChatWait();
    notificationChatWait = null;
    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    clearReplyDraft();
    selectedMessageIds.clear();
    liveEntries = [];
    hasLoadedSharedThreadOnce = false;
    sharedHistoryHasMore = false;
    sharedHistoryNextBeforeId = null;
    sharedHistoryLoading = false;
    visibleStart = baseEntries.length;
    loadOlderMessages(INITIAL_BATCH, false);
    renderThread();
    scrollToBottom(false, true);
  }

  function nowTime() {
    const date = new Date();
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return hh + ":" + mm;
  }

  function getLocalDayKey(dateValue) {
    const date = dateValue instanceof Date ? dateValue : new Date(dateValue || Date.now());
    if (Number.isNaN(date.getTime())) return "";
    const yyyy = String(date.getFullYear());
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return yyyy + "-" + mm + "-" + dd;
  }

  function ensureDailyWelcomeMessage() {
    if (isAdminClientChatMode) return null;
    if (chatRuntimeSettings.welcomeEnabled === false) return null;

    const dayKey = getLocalDayKey(new Date());
    if (!dayKey) return null;

    const metaState = sanitizeSharedThreadMeta(sharedThreadMeta);
    if (metaState.lastWelcomeDay === dayKey) return null;

    const welcomeId = "daily-welcome-" + dayKey;
    const existsInBase = baseEntries.some(function (entry) {
      return String(entry && entry.id || "") === welcomeId;
    });
    const existsInLive = liveEntries.some(function (entry) {
      return String(entry && entry.id || "") === welcomeId;
    });
    if (existsInBase || existsInLive) {
      sharedThreadMeta = {
        name: metaState.name,
        phone: metaState.phone,
        lastWelcomeDay: dayKey,
      };
      return null;
    }

    const nowIso = new Date().toISOString();
    const message = {
      id: welcomeId,
      type: "message",
      role: "agent",
      day: formatDayLabelFromIso(nowIso),
      time: formatTimeFromIso(nowIso),
      text: String(
        chatRuntimeSettings.welcomeMessage
        || getDefaultChatWelcomeMessageByGender(chatRuntimeSettings.assistantGender)
      ),
      author: String(chatRuntimeSettings.assistantName || DEFAULT_CHAT_ASSISTANT_NAME),
      createdAt: nowIso,
      editedAt: "",
      read: true,
      deliveryStatus: "read",
      deliveredAt: nowIso,
      readAt: nowIso,
      reaction: "",
      reactions: { in: "", out: "" },
    };
    liveEntries.push(message);
    markSharedThreadMutated();
    sharedThreadMeta = {
      name: metaState.name,
      phone: metaState.phone,
      lastWelcomeDay: dayKey,
    };
    renderUnreadBadge(liveEntries);
    return message;
  }

  function getAllEntries() {
    const quickQuestionsFeatureEnabled = !isAdminClientChatMode && chatRuntimeSettings.quickQuestionsEnabled !== false;
    const rawEntries = baseEntries
      .slice(visibleStart)
      .concat(liveEntries)
      .filter(function (entry) {
        if (entry && entry.type === "options" && !quickQuestionsFeatureEnabled) return false;
        const entryId = String(entry && entry.id || "");
        if (
          chatRuntimeSettings.welcomeEnabled === false
          && /^daily-welcome-\d{4}-\d{2}-\d{2}$/.test(entryId)
        ) return false;
        return !isMessageHiddenLocally(entry && entry.id);
      });

    const hasOptionsById = new Set(
      rawEntries
        .filter(function (entry) { return entry && entry.type === "options"; })
        .map(function (entry) { return String(entry && entry.id || ""); })
        .filter(Boolean)
    );

    const withDailyPair = [];
    rawEntries.forEach(function (entry) {
      withDailyPair.push(entry);
      if (!quickQuestionsFeatureEnabled) return;
      const dayKey = getDailyWelcomeDayKey(entry);
      if (!dayKey) return;

      const optionsId = "daily-welcome-options-" + dayKey;
      if (hasOptionsById.has(optionsId)) return;

      withDailyPair.push({
        id: optionsId,
        type: "options",
        role: "agent",
        day: String(entry.day || ""),
        time: String(entry.time || ""),
        text: String(chatRuntimeSettings.optionsText || DEFAULT_CHAT_OPTIONS_TEXT),
        options: (Array.isArray(chatRuntimeSettings.quickQuestions)
          ? chatRuntimeSettings.quickQuestions
          : DEFAULT_CHAT_QUICK_QUESTIONS
        ).slice(),
      });
      hasOptionsById.add(optionsId);
    });

    if (quickQuestionsFeatureEnabled) {
      const hasAnyOptions = withDailyPair.some(function (entry) {
        return entry && entry.type === "options";
      });
      if (!hasAnyOptions) {
        const nowIso = new Date().toISOString();
        const dayKey = getLocalDayKey(nowIso);
        const optionsId = "daily-welcome-options-" + dayKey;
        if (dayKey && !isMessageHiddenLocally(optionsId)) {
          const anchorEntry = withDailyPair[0] || null;
          const dayLabel = anchorEntry && anchorEntry.day
            ? String(anchorEntry.day)
            : formatDayLabelFromIso(nowIso);
          const timeLabel = anchorEntry && anchorEntry.time
            ? String(anchorEntry.time)
            : formatTimeFromIso(nowIso);
          withDailyPair.unshift({
            id: optionsId,
            type: "options",
            role: "agent",
            day: dayLabel,
            time: timeLabel,
            text: String(chatRuntimeSettings.optionsText || DEFAULT_CHAT_OPTIONS_TEXT),
            options: (Array.isArray(chatRuntimeSettings.quickQuestions)
              ? chatRuntimeSettings.quickQuestions
              : DEFAULT_CHAT_QUICK_QUESTIONS
            ).slice(),
          });
        }
      }
    }

    return withDailyPair;
  }

  function getDailyWelcomeDayKey(entry) {
    if (!entry || entry.type !== "message") return "";
    const id = String(entry.id || "");
    if (!id.startsWith("daily-welcome-")) return "";
    const key = id.slice("daily-welcome-".length);
    return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : "";
  }

  function getMessageEntries() {
    return baseEntries
      .concat(liveEntries)
      .filter(function (entry) {
        if (!entry || entry.type !== "message") return false;
        return !isMessageHiddenLocally(entry.id);
      })
      .map(function (entry) {
        ensureEntryReactions(entry);
        return entry;
      });
  }

  function findMessageEntry(messageId) {
    const id = String(messageId || "");
    if (!id) return null;
    return getMessageEntries().find(function (entry) {
      return String(entry.id || "") === id;
    }) || null;
  }

  function ensureReplyDraftUi() {
    if (replyUi && replyUi.root && replyUi.root.isConnected) return replyUi;

    const root = document.createElement("div");
    root.className = "shop-company-chat-composer-reply hidden";
    root.innerHTML =
      '<span class="shop-company-chat-composer-reply__bar" aria-hidden="true"></span>' +
      '<div class="shop-company-chat-composer-reply__content">' +
        '<div class="shop-company-chat-composer-reply__name"></div>' +
        '<div class="shop-company-chat-composer-reply__text"></div>' +
      "</div>" +
      '<button class="shop-company-chat-composer-reply__close" type="button" aria-label="\u041e\u0442\u043c\u0435\u043d\u0438\u0442\u044c \u043e\u0442\u0432\u0435\u0442" title="\u041e\u0442\u043c\u0435\u043d\u0438\u0442\u044c \u043e\u0442\u0432\u0435\u0442">' +
        '<i class="fas fa-times"></i>' +
      "</button>";

    composer.insertBefore(root, composer.firstChild);

    replyUi = {
      root: root,
      name: root.querySelector(".shop-company-chat-composer-reply__name"),
      text: root.querySelector(".shop-company-chat-composer-reply__text"),
      closeBtn: root.querySelector(".shop-company-chat-composer-reply__close"),
    };

    if (replyUi.closeBtn) {
      replyUi.closeBtn.addEventListener("click", function () {
        clearReplyDraft();
      });
    }

    return replyUi;
  }

  function renderReplyDraftUi() {
    const ui = ensureReplyDraftUi();
    if (!ui || !ui.root || !ui.name || !ui.text) return;

    if (!replyDraft || !replyDraft.id) {
      ui.root.classList.add("hidden");
      syncComposerRichPreview({});
      scheduleScrollDownComposerExtraOffsetSync();
      return;
    }

    ui.root.classList.toggle("is-order-reply", replyDraft.id.startsWith("order:"));
    ui.name.textContent = String(replyDraft.sender || "\u0421\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435");
    renderEmojiMessageText(
      ui.text,
      getReplyPreviewText(replyDraft.text || ""),
      "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--preview"
    );
    ui.root.classList.remove("hidden");
    syncComposerRichPreview({});
    scheduleScrollDownComposerExtraOffsetSync();
  }

  function clearReplyDraft() {
    if (!replyDraft) return;
    replyDraft = null;
    renderReplyDraftUi();
  }

  function setReplyByMessage(messageId) {
    const entry = findMessageEntry(messageId);
    if (!entry) return false;

    return setComposerReply({
      id: String(entry.id || ""),
      sender: getMessageSenderLabel(entry),
      text: getEntryPreviewText(entry),
    });
  }

  async function prepareOrderReply(orderReply) {
    const generation = supportChatOpenGeneration;
    const token = getCustomerToken();
    const identityReady = syncServerChatIdentity();
    if (!chatIdentity?.id || chatIdentity.token !== token) orderReply.orderIdentityGeneration = chatIdentityGeneration;
    if (!input.value.trim()) input.value = orderQuestionText;
    setComposerReply(orderReply);
    await identityReady;
    if (generation !== supportChatOpenGeneration || !isSupportChatOpen() || token !== getCustomerToken()) return;
    if (!chatIdentity?.id || chatIdentity.token !== token) throw new Error("CHAT_IDENTITY_UNAVAILABLE");
  }

  function setComposerReply(reply) {
    cancelEditingMessage();
    replyDraft = reply;
    renderReplyDraftUi();
    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    focusChatTextField(input);
    return true;
  }

  function cancelEditingMessage() {
    if (!editingMessageId) return;
    editingMessageId = "";
  }

  function startEditingMessage(messageId) {
    const entry = findMessageEntry(messageId);
    if (!entry || entry.role !== "user") return false;

    clearReplyDraft();
    editingMessageId = String(entry.id || "");
    input.value = String(entry.text || "");
    focusChatTextField(input);
    const pos = input.value.length;
    input.setSelectionRange(pos, pos);
    syncComposerRichPreview({});
    return true;
  }

  function updateMessageTextById(messageId, textValue) {
    const id = String(messageId || "");
    if (!id) return false;

    const nextText = normalizeComposerText(textValue);
    let target = null;
    let inLive = false;

    for (let i = liveEntries.length - 1; i >= 0; i -= 1) {
      const entry = liveEntries[i];
      if (String(entry && entry.id || "") !== id) continue;
      target = entry;
      inLive = true;
      break;
    }
    if (!target) {
      for (let i = baseEntries.length - 1; i >= 0; i -= 1) {
        const entry = baseEntries[i];
        if (String(entry && entry.id || "") !== id) continue;
        target = entry;
        inLive = false;
        break;
      }
    }

    if (!target || target.role !== "user") return false;
    const hasAttachment = !!getEntryImageAttachment(target);
    if (!nextText && !hasAttachment) return false;

    target.text = nextText;
    target.editedAt = new Date().toISOString();
    target.time = formatTimeFromIso(target.createdAt || target.editedAt) + " \u00b7 \u0438\u0437\u043c.";
    if (inLive) markSharedThreadMutated();

    const prevTop = feed.scrollTop;
    const keepBottom = shouldKeepFeedPinnedToBottom();
    renderThread();
    if (keepBottom) scrollToBottom(false);
    else {
      feed.scrollTop = prevTop;
      updateScrollDownButton();
    }

    if (inLive) {
      const messageId = String(target.id || id);
      enqueueSharedMutation(function () {
        return remotePatchSharedMessage(messageId, {
          text: String(target.text || ""),
          editedAt: String(target.editedAt || ""),
        });
      });
    }
    return true;
  }

  function hideMessageLocallyById(messageId) {
    const id = String(messageId || "");
    if (!id) return false;
    const entry = findMessageEntry(id);
    if (!entry) return false;
    if (!setMessageHiddenLocally(id, true)) return false;

    selectedMessageIds.delete(id);
    if (String(replyDraft && replyDraft.id || "") === id) clearReplyDraft();
    if (String(editingMessageId || "") === id) {
      cancelEditingMessage();
      input.value = "";
      syncComposerRichPreview({});
    }
    if (reactionMessageId === id) hideReactionBar();
    if (contextMenuMessageId === id) hideContextMenu();

    const prevTop = feed.scrollTop;
    const keepBottom = shouldKeepFeedPinnedToBottom();
    renderThread();
    if (keepBottom) scrollToBottom(false);
    else {
      feed.scrollTop = prevTop;
      updateScrollDownButton();
    }
    return true;
  }

  function syncMessageHiddenForActor(messageId) {
    const id = String(messageId || "").trim();
    if (!id) return;
    enqueueSharedMutation(function () {
      return remotePatchSharedMessage(id, { hidden: true });
    });
  }

  function ensureContextMenu() {
    let menu = contextMenuEl && contextMenuEl.isConnected ? contextMenuEl : null;

    if (!menu) {
      menu = document.createElement("div");
      menu.id = "shopCompanyChatContextMenu";
      menu.className = "shop-company-chat-context-menu hidden";
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", "\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u044f \u0441 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435\u043c");
      menu.innerHTML =
        '<div class="shop-company-chat-context-reactions" role="group" aria-label="Reactions">' +
          '<button type="button" class="shop-company-chat-context-reaction" data-chat-msg-reaction-slot="quick" data-chat-msg-reaction="\u{1F44D}" aria-label="\u{1F44D}" title="\u{1F44D}">\u{1F44D}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction" data-chat-msg-reaction-slot="quick" data-chat-msg-reaction="\u{2764}\u{FE0F}" aria-label="\u{2764}\u{FE0F}" title="\u{2764}\u{FE0F}">\u{2764}\u{FE0F}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction" data-chat-msg-reaction-slot="quick" data-chat-msg-reaction="\u{1F525}" aria-label="\u{1F525}" title="\u{1F525}">\u{1F525}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction" data-chat-msg-reaction-slot="quick" data-chat-msg-reaction="\u{1F602}" aria-label="\u{1F602}" title="\u{1F602}">\u{1F602}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction" data-chat-msg-reaction-slot="quick" data-chat-msg-reaction="\u{1F970}" aria-label="\u{1F970}" title="\u{1F970}">\u{1F970}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction" data-chat-msg-reaction-slot="quick" data-chat-msg-reaction="\u{1F64F}" aria-label="\u{1F64F}" title="\u{1F64F}">\u{1F64F}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction" data-chat-msg-reaction-slot="quick" data-chat-msg-reaction="\u{1F603}" aria-label="\u{1F603}" title="\u{1F603}">\u{1F603}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction shop-company-chat-context-reaction--extra" data-chat-msg-reaction-slot="extra" data-chat-msg-reaction="\u{1F622}" aria-label="\u{1F622}" title="\u{1F622}">\u{1F622}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction shop-company-chat-context-reaction--extra" data-chat-msg-reaction-slot="extra" data-chat-msg-reaction="\u{1F615}" aria-label="\u{1F615}" title="\u{1F615}">\u{1F615}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction shop-company-chat-context-reaction--extra" data-chat-msg-reaction-slot="extra" data-chat-msg-reaction="\u{1F61E}" aria-label="\u{1F61E}" title="\u{1F61E}">\u{1F61E}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction shop-company-chat-context-reaction--extra" data-chat-msg-reaction-slot="extra" data-chat-msg-reaction="\u{1F61F}" aria-label="\u{1F61F}" title="\u{1F61F}">\u{1F61F}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction shop-company-chat-context-reaction--extra" data-chat-msg-reaction-slot="extra" data-chat-msg-reaction="\u{1F641}" aria-label="\u{1F641}" title="\u{1F641}">\u{1F641}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction shop-company-chat-context-reaction--extra" data-chat-msg-reaction-slot="extra" data-chat-msg-reaction="\u{1F62E}" aria-label="\u{1F62E}" title="\u{1F62E}">\u{1F62E}</button>' +
          '<button type="button" class="shop-company-chat-context-reaction shop-company-chat-context-reaction--toggle" data-chat-msg-reaction="__toggle_more__" aria-label="Show more reactions" aria-expanded="false">' +
            '<i class="fas fa-chevron-down" aria-hidden="true"></i>' +
          "</button>" +
        "</div>" +
        '<button type="button" class="shop-company-chat-context-btn" data-chat-msg-action="reply">' +
          '<i class="fas fa-reply"></i><span>\u041e\u0442\u0432\u0435\u0442\u0438\u0442\u044c</span>' +
        "</button>" +
        '<button type="button" class="shop-company-chat-context-btn" data-chat-msg-action="copy">' +
          '<i class="far fa-copy"></i><span>\u0421\u043a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u0442\u044c</span>' +
        "</button>" +
        '<button type="button" class="shop-company-chat-context-btn" data-chat-msg-action="edit">' +
          '<i class="fas fa-pen"></i><span>\u0418\u0437\u043c\u0435\u043d\u0438\u0442\u044c</span>' +
        "</button>" +
        '<button type="button" class="shop-company-chat-context-btn is-danger" data-chat-msg-action="delete">' +
          '<i class="far fa-trash-alt"></i><span>\u0423\u0434\u0430\u043b\u0438\u0442\u044c</span>' +
        "</button>" +
        '<div class="shop-company-chat-context-divider"></div>' +
        '<button type="button" class="shop-company-chat-context-btn" data-chat-msg-action="select">' +
          '<i class="far fa-circle-check"></i><span>\u0412\u044b\u0431\u0440\u0430\u0442\u044c</span>' +
        "</button>";
      document.body.appendChild(menu);
      contextMenuEl = menu;
      contextMenuEditBtn = menu.querySelector('[data-chat-msg-action="edit"]');
      contextMenuDeleteBtn = menu.querySelector('[data-chat-msg-action="delete"]');
    }

    normalizeContextMenuReactionButtons(menu);
    setContextMenuReactionsExpanded(false);

    if (menu.dataset.bound === "1") return;
    menu.dataset.bound = "1";
    menu.addEventListener("touchmove", function (event) {
      if (!menu.classList.contains("is-reactions-expanded")) return;
      const reactionsBox = event.target && event.target.closest
        ? event.target.closest(".shop-company-chat-context-reactions")
        : null;
      if (!reactionsBox) return;
      suppressTapUntil = Math.max(suppressTapUntil, Date.now() + 260);
      event.stopPropagation();
    }, { passive: true });
    menu.addEventListener("click", function (event) {
      if (Date.now() < suppressTapUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const reactionBtn = event.target.closest("[data-chat-msg-reaction]");
      if (reactionBtn) {
        const messageId = contextMenuMessageId;
        const reaction = String(reactionBtn.getAttribute("data-chat-msg-reaction") || "").trim();
        if (reaction === "__toggle_more__") {
          event.preventDefault();
          event.stopPropagation();
          hideReactionBar();
          const nextExpanded = !menu.classList.contains("is-reactions-expanded");
          setContextMenuReactionsExpanded(nextExpanded);
          return;
        }
        if (!messageId || !reaction) return;
        toggleReaction(messageId, reaction);
        hideContextMenu();
        hideReactionBar();
        return;
      }

      const actionBtn = event.target.closest("[data-chat-msg-action]");
      if (!actionBtn) return;
      const action = String(actionBtn.getAttribute("data-chat-msg-action") || "");
      const messageId = contextMenuMessageId;
      hideContextMenu();
      hideReactionBar();
      if (!messageId) return;

      const msg = findMessageEntry(messageId);
      if (!msg) return;

      if (action === "reply") {
        setReplyByMessage(messageId);
        return;
      }
      if (action === "copy") {
        copyToClipboard(msg.text || "").catch(function () {});
        return;
      }
      if (action === "select") {
        toggleSelectedMessage(messageId);
        return;
      }
      if (action === "edit" && msg.role === "user") {
        startEditingMessage(messageId);
        return;
      }
      if (action === "delete") {
        const allowDeleteForPeer = msg.role === "user";
        openDeleteConfirm({
          count: 1,
          allowDeleteForPeer: allowDeleteForPeer,
          onConfirm: function (payload) {
            const deleteForPeer = allowDeleteForPeer && !(payload && payload.deleteForPeer === false);
            if (deleteForPeer) {
              if (removeMessageById(messageId)) return;
            }
            if (hideMessageLocallyById(messageId)) {
              syncMessageHiddenForActor(messageId);
            }
          },
        });
      }
    });
  }

  function ensureMobileContextSceneUi() {
    if (mobileContextSceneUi && mobileContextSceneUi.root && mobileContextSceneUi.root.isConnected) {
      return mobileContextSceneUi;
    }

    const root = document.createElement("div");
    root.className = "shop-company-chat-mobile-context-scene hidden";
    root.innerHTML =
      '<div class="shop-company-chat-mobile-context-scene__backdrop"></div>' +
      '<div class="shop-company-chat-mobile-context-scene__clone" aria-hidden="true"></div>';
    overlay.appendChild(root);

    const ui = {
      root: root,
      backdrop: root.querySelector(".shop-company-chat-mobile-context-scene__backdrop"),
      cloneHost: root.querySelector(".shop-company-chat-mobile-context-scene__clone"),
    };

    if (ui.backdrop && ui.backdrop.dataset.bound !== "1") {
      ui.backdrop.dataset.bound = "1";
      ui.backdrop.addEventListener("click", function (event) {
        if (Date.now() < suppressTapUntil) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        hideContextMenu();
        hideReactionBar();
      });
    }

    mobileContextSceneUi = ui;
    return ui;
  }

  function shouldUseMobileContextScene() {
    return isMobileChatViewport() && overlay.classList.contains("is-open");
  }

  function getMobileContextSceneViewportBox() {
    const viewport = window.visualViewport;
    const width = viewport ? Number(viewport.width || 0) : 0;
    const height = viewport ? Number(viewport.height || 0) : 0;
    const left = viewport ? Number(viewport.offsetLeft || 0) : 0;
    const top = viewport ? Number(viewport.offsetTop || 0) : 0;
    const resolvedWidth = Number.isFinite(width) && width > 0
      ? width
      : Math.max(
          Number(window.innerWidth || 0),
          Number(document.documentElement && document.documentElement.clientWidth || 0)
        );
    const resolvedHeight = Number.isFinite(height) && height > 0
      ? height
      : Math.max(
          Number(window.innerHeight || 0),
          Number(document.documentElement && document.documentElement.clientHeight || 0)
        );
    return {
      left: Math.round(Number.isFinite(left) ? left : 0),
      top: Math.round(Number.isFinite(top) ? top : 0),
      width: Math.max(0, Math.round(resolvedWidth)),
      height: Math.max(0, Math.round(resolvedHeight)),
      right: Math.round((Number.isFinite(left) ? left : 0) + resolvedWidth),
      bottom: Math.round((Number.isFinite(top) ? top : 0) + resolvedHeight),
    };
  }

  function findContextMenuSourceNodes(messageId) {
    const id = String(messageId || "").trim();
    if (!id || !thread) return null;
    const row = thread.querySelector('.shop-company-chat-row[data-message-id="' + cssEscape(id) + '"]');
    if (!row) return null;
    const bubble = row.querySelector('.shop-company-chat-bubble[data-message-id="' + cssEscape(id) + '"]');
    if (!bubble) return null;
    return {
      row: row,
      bubble: bubble,
    };
  }

  function hideMobileContextScene() {
    const scene = mobileContextSceneState;
    if (scene && scene.sourceRow && scene.sourceRow.isConnected) {
      scene.sourceRow.classList.remove("is-mobile-context-source-hidden");
    }

    const ui = mobileContextSceneUi;
    if (ui) {
      ui.root.classList.remove("is-open");
      ui.root.classList.add("hidden");
      if (ui.cloneHost) {
        ui.cloneHost.classList.remove("is-user", "is-agent", "is-edited");
        if (typeof ui.cloneHost.replaceChildren === "function") {
          ui.cloneHost.replaceChildren();
        } else {
          ui.cloneHost.textContent = "";
        }
        ui.cloneHost.style.left = "";
        ui.cloneHost.style.top = "";
        ui.cloneHost.style.width = "";
        ui.cloneHost.style.minWidth = "";
        ui.cloneHost.style.maxWidth = "";
        ui.cloneHost.style.transition = "";
        ui.cloneHost.style.transform = "";
      }
    }

    if (contextMenuEl) {
      contextMenuEl.style.visibility = "";
    }

    mobileContextSceneState = null;
  }

  function layoutMobileContextScene(options) {
    const scene = mobileContextSceneState;
    if (!scene || !contextMenuEl || !scene.sourceBubble || !scene.sourceBubble.isConnected) return false;
    const ui = ensureMobileContextSceneUi();
    if (!ui || !ui.cloneHost) return false;

    const bubbleRect = scene.sourceBubble.getBoundingClientRect();
    if (!bubbleRect || bubbleRect.width <= 0 || bubbleRect.height <= 0) return false;

    const menuWasHidden = contextMenuEl.classList.contains("hidden");
    if (menuWasHidden) {
      contextMenuEl.classList.remove("hidden");
      contextMenuEl.style.visibility = "hidden";
      contextMenuEl.style.opacity = "0";
      contextMenuEl.style.transform = "translate3d(0, 12px, 0) scale(.96)";
    }
    const menuRect = contextMenuEl.getBoundingClientRect();
    const menuWidth = Math.max(0, Number(menuRect.width || 0));
    const menuHeight = Math.max(0, Number(menuRect.height || 0));
    const viewportBox = getMobileContextSceneViewportBox();
    const isOutgoing = scene.isOutgoing === true;
    const sidePadding = 16;
    const topPadding = 20;
    const bottomPadding = 20;
    const menuGap = 12;
    const maxBubbleLeft = Math.max(viewportBox.left + sidePadding, viewportBox.right - bubbleRect.width - sidePadding);
    const maxMenuLeft = Math.max(viewportBox.left + sidePadding, viewportBox.right - menuWidth - sidePadding);
    const desiredBubbleLeft = isOutgoing
      ? viewportBox.right - sidePadding - bubbleRect.width
      : viewportBox.left + sidePadding;
    const minBubbleTop = viewportBox.top + topPadding;
    const maxBubbleTop = viewportBox.bottom - bottomPadding - bubbleRect.height;
    const maxBubbleTopForMenu = viewportBox.bottom - bottomPadding - menuHeight - menuGap - bubbleRect.height;
    const sourceBubbleTop = Math.round(Number(bubbleRect.top || 0));
    const baseBubbleTop = Math.max(minBubbleTop, Math.min(sourceBubbleTop, maxBubbleTop));
    const targetBubbleLeft = Math.round(
      Math.min(Math.max(viewportBox.left + sidePadding, desiredBubbleLeft), maxBubbleLeft)
    );
    const targetBubbleTop = Math.round(
      Math.max(minBubbleTop, Math.min(baseBubbleTop, maxBubbleTopForMenu))
    );
    const desiredMenuLeft = isOutgoing
      ? targetBubbleLeft + bubbleRect.width - menuWidth
      : targetBubbleLeft;
    const targetMenuLeft = Math.round(
      Math.min(Math.max(viewportBox.left + sidePadding, desiredMenuLeft), maxMenuLeft)
    );
    const targetMenuTop = Math.round(
      Math.max(
        viewportBox.top + topPadding,
        Math.min(
          targetBubbleTop + bubbleRect.height + menuGap,
          viewportBox.bottom - bottomPadding - menuHeight
        )
      )
    );
    const originTranslateX = Number(bubbleRect.left) - Number(targetBubbleLeft);
    const measuredOriginTranslateY = Number(bubbleRect.top) - Number(targetBubbleTop);
    // When the menu already fits below the bubble, the target equals the
    // source position. Keep a small visible lift instead of a static clone.
    const originTranslateY = Math.abs(measuredOriginTranslateY) < 0.5
      ? 12
      : measuredOriginTranslateY;
    const startScale = 1;
    const opts = options && typeof options === "object" ? options : {};
    const relayoutLocked = Number(scene.relayoutUnlockAt || 0) > Date.now();
    const shouldAnimateRelayout = opts.animateRelayout === true && scene.isOpen === true && !relayoutLocked;
    const openImmediately = (opts.openImmediately === true || scene.isOpen === true) && !shouldAnimateRelayout;

    ui.root.classList.remove("hidden");
    const prevCloneRect = shouldAnimateRelayout ? ui.cloneHost.getBoundingClientRect() : null;
    const hasPrevCloneRect = !!(
      prevCloneRect
      && Number.isFinite(prevCloneRect.left)
      && Number.isFinite(prevCloneRect.top)
      && prevCloneRect.width > 0
      && prevCloneRect.height > 0
    );
    ui.cloneHost.style.left = String(targetBubbleLeft) + "px";
    ui.cloneHost.style.top = String(targetBubbleTop) + "px";
    const bubbleWidthPx = Math.ceil(Number(bubbleRect.width || 0));
    ui.cloneHost.style.width = String(bubbleWidthPx) + "px";
    ui.cloneHost.style.minWidth = String(bubbleWidthPx) + "px";
    ui.cloneHost.style.maxWidth = String(bubbleWidthPx) + "px";
    ui.cloneHost.style.transition = "none";
    ui.cloneHost.style.transform = openImmediately
      ? "translate3d(0, 0, 0) scale(1)"
      : "translate3d(" + originTranslateX + "px, " + originTranslateY + "px, 0) scale(" + startScale + ")";
    // Keep iOS Safari from skipping the initial transform frame.
    void ui.cloneHost.offsetHeight;

    contextMenuEl.style.left = String(targetMenuLeft) + "px";
    contextMenuEl.style.top = String(targetMenuTop) + "px";
    contextMenuAnchorPoint = null;

    const revealContextMenu = function () {
      if (mobileContextSceneState !== scene) return;
      if (!contextMenuEl || contextMenuEl.classList.contains("hidden")) return;
      contextMenuEl.style.visibility = "";
      contextMenuEl.style.transition = "opacity .24s cubic-bezier(.215,.61,.355,1), transform .24s cubic-bezier(.215,.61,.355,1)";
      contextMenuEl.style.opacity = "1";
      contextMenuEl.style.transform = "translate3d(0, 0, 0) scale(1)";
    };

    if (shouldAnimateRelayout && hasPrevCloneRect) {
      const relayoutTranslateX = Number(prevCloneRect.left) - Number(targetBubbleLeft);
      const relayoutTranslateY = Number(prevCloneRect.top) - Number(targetBubbleTop);
      ui.root.classList.add("is-open");
      ui.cloneHost.style.transition = "none";
      ui.cloneHost.style.transform = "translate3d(" + relayoutTranslateX + "px, " + relayoutTranslateY + "px, 0) scale(1)";
      void ui.cloneHost.offsetWidth;
      ui.cloneHost.style.transition = MOBILE_CONTEXT_CLONE_RELAYOUT_TRANSITION;
      if (contextMenuEl.__mobileSceneMenuFadeTimer) {
        window.clearTimeout(contextMenuEl.__mobileSceneMenuFadeTimer);
      }
      contextMenuEl.__mobileSceneMenuFadeTimer = window.setTimeout(function () {
        contextMenuEl.__mobileSceneMenuFadeTimer = 0;
        revealContextMenu();
      }, MOBILE_CONTEXT_MENU_APPEAR_DELAY_MS);
      requestAnimationFrame(function () {
        if (mobileContextSceneState !== scene) return;
        ui.cloneHost.style.transform = "translate3d(0, 0, 0) scale(1)";
        scene.relayoutUnlockAt = Date.now() + MOBILE_CONTEXT_RELAYOUT_LOCK_MS;
        scene.isOpen = true;
      });
      return true;
    }

    if (openImmediately) {
      ui.root.classList.add("is-open");
      ui.cloneHost.style.transition = "none";
      if (contextMenuEl.__mobileSceneMenuFadeTimer) {
        window.clearTimeout(contextMenuEl.__mobileSceneMenuFadeTimer);
      }
      contextMenuEl.__mobileSceneMenuFadeTimer = window.setTimeout(function () {
        contextMenuEl.__mobileSceneMenuFadeTimer = 0;
        revealContextMenu();
      }, MOBILE_CONTEXT_MENU_APPEAR_DELAY_MS);
      scene.isOpen = true;
      return true;
    }

    requestAnimationFrame(function () {
      if (mobileContextSceneState !== scene) return;
      ui.root.classList.add("is-open");
      ui.cloneHost.style.transition = MOBILE_CONTEXT_CLONE_OPEN_TRANSITION;
      ui.cloneHost.style.transform = "translate3d(0, 0, 0) scale(1)";
      if (contextMenuEl.__mobileSceneMenuFadeTimer) {
        window.clearTimeout(contextMenuEl.__mobileSceneMenuFadeTimer);
      }
      contextMenuEl.__mobileSceneMenuFadeTimer = window.setTimeout(function () {
        contextMenuEl.__mobileSceneMenuFadeTimer = 0;
        revealContextMenu();
      }, MOBILE_CONTEXT_MENU_OPEN_DELAY_MS);
      scene.relayoutUnlockAt = Date.now() + MOBILE_CONTEXT_RELAYOUT_LOCK_MS;
      scene.isOpen = true;
    });
    return true;
  }

  function showMobileContextScene(messageId) {
    if (!shouldUseMobileContextScene()) return false;
    const source = findContextMenuSourceNodes(messageId);
    if (!source || !contextMenuEl) return false;

    if (contextMenuEl.__mobileSceneMenuFadeTimer) {
      window.clearTimeout(contextMenuEl.__mobileSceneMenuFadeTimer);
      contextMenuEl.__mobileSceneMenuFadeTimer = 0;
    }
    contextMenuEl.style.transition = "";
    contextMenuEl.style.opacity = "";
    contextMenuEl.style.visibility = "";

    hideMobileContextScene();
    const ui = ensureMobileContextSceneUi();
    if (!ui || !ui.cloneHost) return false;

    // On iOS a backdrop-filter in the chat overlay can be composited above a
    // fixed menu mounted directly under body. Keep the same menu in the
    // overlay's stacking context, above the mobile scene.
    if (contextMenuEl.parentElement !== overlay) {
      overlay.appendChild(contextMenuEl);
    }

    const bubbleClone = source.bubble.cloneNode(true);
    bubbleClone.classList.add("shop-company-chat-bubble--mobile-context-clone");
    bubbleClone.setAttribute("aria-hidden", "true");
    const isOutgoing = source.row.classList.contains("is-user");
    ui.cloneHost.classList.toggle("is-user", isOutgoing);
    ui.cloneHost.classList.toggle("is-agent", !isOutgoing);
    ui.cloneHost.classList.toggle("is-edited", source.row.classList.contains("is-edited"));
    if (typeof ui.cloneHost.replaceChildren === "function") {
      ui.cloneHost.replaceChildren(bubbleClone);
    } else {
      ui.cloneHost.textContent = "";
      ui.cloneHost.appendChild(bubbleClone);
    }
    source.row.classList.add("is-mobile-context-source-hidden");

    mobileContextSceneState = {
      messageId: String(messageId || ""),
      sourceRow: source.row,
      sourceBubble: source.bubble,
      isOutgoing: isOutgoing,
      isOpen: false,
      relayoutUnlockAt: 0,
    };

    ui.root.classList.remove("is-open");
    ui.root.classList.remove("hidden");
    suppressTapUntil = Math.max(suppressTapUntil, Date.now() + 420);
    const didLayout = layoutMobileContextScene();
    if (!didLayout) hideMobileContextScene();
    return didLayout;
  }

  function hideContextMenu() {
    hideMobileContextScene();
    if (!contextMenuEl) return;
    if (contextMenuEl.__mobileSceneMenuFadeTimer) {
      window.clearTimeout(contextMenuEl.__mobileSceneMenuFadeTimer);
      contextMenuEl.__mobileSceneMenuFadeTimer = 0;
    }
    if (contextMenuEl.__touchGuardTimer) {
      window.clearTimeout(contextMenuEl.__touchGuardTimer);
      contextMenuEl.__touchGuardTimer = 0;
    }
    contextMenuEl.style.pointerEvents = "";
    contextMenuEl.classList.add("hidden");
    setContextMenuReactionsExpanded(false);
    contextMenuEl.style.visibility = "";
    contextMenuEl.style.opacity = "";
    contextMenuEl.style.transition = "";
    contextMenuEl.style.transform = "";
    contextMenuEl.style.left = "";
    contextMenuEl.style.top = "";
    contextMenuMessageId = "";
    contextMenuAnchorPoint = null;
  }

  function armContextMenuTouchGuard() {
    if (!contextMenuEl) return;
    if (contextMenuEl.__touchGuardTimer) {
      window.clearTimeout(contextMenuEl.__touchGuardTimer);
      contextMenuEl.__touchGuardTimer = 0;
    }
    contextMenuEl.style.pointerEvents = "none";
    contextMenuEl.__touchGuardTimer = window.setTimeout(function () {
      contextMenuEl.__touchGuardTimer = 0;
      if (!contextMenuEl || contextMenuEl.classList.contains("hidden")) return;
      contextMenuEl.style.pointerEvents = "";
    }, CHAT_TOUCH_MENU_INTERACTION_GUARD_MS);
  }

  function ensureDeleteConfirmUi() {
    if (deleteConfirmUi && deleteConfirmUi.overlay && deleteConfirmUi.overlay.isConnected) return deleteConfirmUi;

    const overlay = document.createElement("div");
    overlay.className = "chat-delete-confirm-overlay shop-company-chat-delete-confirm-overlay hidden";
    overlay.innerHTML =
      '<div class="chat-delete-confirm-card" role="dialog" aria-modal="true" aria-labelledby="shopCompanyDeleteConfirmTitle">' +
        '<div class="chat-delete-confirm-title" id="shopCompanyDeleteConfirmTitle">\u0423\u0434\u0430\u043b\u0438\u0442\u044c \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435</div>' +
        '<div class="chat-delete-confirm-text" id="shopCompanyDeleteConfirmText">\u0412\u044b \u0442\u043e\u0447\u043d\u043e \u0445\u043e\u0442\u0438\u0442\u0435 \u0443\u0434\u0430\u043b\u0438\u0442\u044c \u044d\u0442\u043e \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435?</div>' +
        '<label class="chat-delete-confirm-check" for="shopCompanyDeleteConfirmForPeer">' +
          '<input class="chat-delete-confirm-checkbox" id="shopCompanyDeleteConfirmForPeer" type="checkbox" checked />' +
          '<span class="chat-delete-confirm-check-text" id="shopCompanyDeleteConfirmCheckText">\u0422\u0430\u043a\u0436\u0435 \u0443\u0434\u0430\u043b\u0438\u0442\u044c \u0443 \u0441\u043e\u0431\u0435\u0441\u0435\u0434\u043d\u0438\u043a\u0430</span>' +
        "</label>" +
        '<div class="chat-delete-confirm-actions">' +
          '<button type="button" class="chat-delete-confirm-btn chat-delete-confirm-btn--cancel" id="shopCompanyDeleteConfirmCancelBtn">\u041e\u0422\u041c\u0415\u041d\u0410</button>' +
          '<button type="button" class="chat-delete-confirm-btn chat-delete-confirm-btn--danger" id="shopCompanyDeleteConfirmDeleteBtn">\u0423\u0414\u0410\u041b\u0418\u0422\u042c</button>' +
        "</div>" +
      "</div>";
    modalBody.appendChild(overlay);

    const ui = {
      overlay: overlay,
      title: overlay.querySelector("#shopCompanyDeleteConfirmTitle"),
      text: overlay.querySelector("#shopCompanyDeleteConfirmText"),
      checkRow: overlay.querySelector(".chat-delete-confirm-check"),
      check: overlay.querySelector("#shopCompanyDeleteConfirmForPeer"),
      checkText: overlay.querySelector("#shopCompanyDeleteConfirmCheckText"),
      cancelBtn: overlay.querySelector("#shopCompanyDeleteConfirmCancelBtn"),
      deleteBtn: overlay.querySelector("#shopCompanyDeleteConfirmDeleteBtn"),
    };

    overlay.addEventListener("click", function (event) {
      if (event.target !== overlay) return;
      closeDeleteConfirm();
    });
    if (ui.cancelBtn) ui.cancelBtn.addEventListener("click", closeDeleteConfirm);
    if (ui.deleteBtn) {
      ui.deleteBtn.addEventListener("click", function () {
        const pending = pendingDeleteConfirm;
        const deleteForPeer = !!(ui.check && ui.check.checked);
        closeDeleteConfirm();
        if (!pending || typeof pending.onConfirm !== "function") return;
        pending.onConfirm({ deleteForPeer: deleteForPeer });
      });
    }

    deleteConfirmUi = ui;
    return ui;
  }

  function closeDeleteConfirm(immediate = false) {
    const ui = ensureDeleteConfirmUi();
    if (immediate !== true && window.AppModal?.animateClose(ui.overlay.querySelector(".chat-delete-confirm-card"), {
      backdrop: ui.overlay,
      onFinish: () => closeDeleteConfirm(true),
    })) return;
    pendingDeleteConfirm = null;
    if (deleteConfirmCloseTimer) {
      clearTimeout(deleteConfirmCloseTimer);
      deleteConfirmCloseTimer = 0;
    }
    ui.overlay.classList.remove("is-open");
    window.AppModal?.cancelOpenAnimation(ui.overlay.querySelector(".chat-delete-confirm-card"));
    window.AppModal?.cancelOpenAnimation(ui.overlay);
    if (immediate === true) {
      ui.overlay.classList.add("hidden");
      return;
    }
    deleteConfirmCloseTimer = window.setTimeout(function () {
      ui.overlay.classList.add("hidden");
      deleteConfirmCloseTimer = 0;
    }, 140);
  }

  function getMessagesWord(count) {
    const n = Math.abs(Number(count || 0)) % 100;
    const n1 = n % 10;
    if (n > 10 && n < 20) return "\u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0439";
    if (n1 > 1 && n1 < 5) return "\u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u044f";
    if (n1 === 1) return "\u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435";
    return "\u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0439";
  }

  function getSelectedMessageEntries() {
    if (selectedMessageIds.size === 0) return [];
    const selectedIds = selectedMessageIds;
    return getMessageEntries().filter(function (entry) {
      return selectedIds.has(String(entry && entry.id || ""));
    });
  }

  function syncSelectionUi() {
    const count = selectedMessageIds.size;
    const active = count > 0;
    modalBody.classList.toggle("is-selection-mode", active);
    selectionToolbar.classList.toggle("hidden", !active);
    selectionCountEl.textContent = "\u0412\u044b\u0431\u0440\u0430\u043d\u043e " + count + " " + getMessagesWord(count);
    syncRenderedMessageSelectionState();
    scheduleScrollDownComposerExtraOffsetSync();
  }

  function clearSelectionMode() {
    if (selectedMessageIds.size === 0) return;
    selectedMessageIds.clear();
    renderThread();
  }

  function copySelectedMessages() {
    const selectedMessages = getSelectedMessageEntries();
    if (!selectedMessages.length) return;
    const text = selectedMessages
      .map(function (msg) { return String(msg && msg.text || ""); })
      .filter(function (value) { return value.length > 0; })
      .join("\n");
    if (!text) return;
    copyToClipboard(text).catch(function () {});
  }

  function deleteSelectedMessages() {
    const selectedMessages = getSelectedMessageEntries();
    if (!selectedMessages.length) return;

    const selectedIds = selectedMessages
      .map(function (msg) { return String(msg && msg.id || ""); })
      .filter(Boolean);
    if (!selectedIds.length) return;

    const selectedOwnIds = selectedMessages
      .filter(function (msg) { return msg && msg.role === "user"; })
      .map(function (msg) { return String(msg && msg.id || ""); })
      .filter(Boolean);
    const allowDeleteForPeer = selectedOwnIds.length > 0;

    openDeleteConfirm({
      count: selectedIds.length,
      allowDeleteForPeer: allowDeleteForPeer,
      onConfirm: function (payload) {
        const deleteForPeer = allowDeleteForPeer && !(payload && payload.deleteForPeer === false);
        const removedOwnIds = new Set();

        if (deleteForPeer) {
          selectedOwnIds.forEach(function (messageId) {
            if (removeMessageById(messageId)) removedOwnIds.add(messageId);
          });
        }

        selectedIds.forEach(function (messageId) {
          if (removedOwnIds.has(messageId)) return;
          if (hideMessageLocallyById(messageId)) {
            syncMessageHiddenForActor(messageId);
          }
        });

        if (selectedMessageIds.size > 0) {
          selectedMessageIds.clear();
          renderThread();
        }
      },
    });
  }

  function openDeleteConfirm(options) {
    const ui = ensureDeleteConfirmUi();
    if (deleteConfirmCloseTimer) {
      clearTimeout(deleteConfirmCloseTimer);
      deleteConfirmCloseTimer = 0;
    }

    const opts = options || {};
    const count = Math.max(1, Number(opts.count || 1));
    const allowDeleteForPeer = opts.allowDeleteForPeer !== false;
    if (ui.title) ui.title.textContent = "\u0423\u0434\u0430\u043b\u0438\u0442\u044c " + count + " " + getMessagesWord(count);
    if (ui.text) ui.text.textContent = count === 1
      ? "\u0412\u044b \u0442\u043e\u0447\u043d\u043e \u0445\u043e\u0442\u0438\u0442\u0435 \u0443\u0434\u0430\u043b\u0438\u0442\u044c \u044d\u0442\u043e \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435?"
      : "\u0412\u044b \u0442\u043e\u0447\u043d\u043e \u0445\u043e\u0442\u0438\u0442\u0435 \u0443\u0434\u0430\u043b\u0438\u0442\u044c \u044d\u0442\u0438 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u044f?";
    if (ui.checkText) ui.checkText.textContent = "\u0422\u0430\u043a\u0436\u0435 \u0443\u0434\u0430\u043b\u0438\u0442\u044c \u0443 \u0441\u043e\u0431\u0435\u0441\u0435\u0434\u043d\u0438\u043a\u0430";
    if (ui.checkRow) ui.checkRow.classList.toggle("hidden", !allowDeleteForPeer);
    if (ui.check) {
      ui.check.disabled = !allowDeleteForPeer;
      ui.check.checked = allowDeleteForPeer;
    }

    pendingDeleteConfirm = {
      onConfirm: typeof opts.onConfirm === "function" ? opts.onConfirm : null,
    };

    ui.overlay.classList.remove("hidden");
    requestAnimationFrame(function () {
      ui.overlay.classList.add("is-open");
      window.AppModal?.animateOpen(ui.overlay.querySelector(".chat-delete-confirm-card"), { backdrop: ui.overlay });
      if (ui.deleteBtn) ui.deleteBtn.focus();
    });
  }

  function positionFloatingBox(box, x, y, padding) {
    if (!box) return;
    const pad = Number(padding) || 8;
    box.classList.remove("hidden");
    const rect = box.getBoundingClientRect();
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    const left = Math.min(Math.max(pad, Number(x) || 0), maxLeft);
    const top = Math.min(Math.max(pad, Number(y) || 0), maxTop);
    box.style.left = Math.round(left) + "px";
    box.style.top = Math.round(top) + "px";
  }

  function showMessageContextMenu(x, y, messageId, options) {
    const id = String(messageId || "");
    const entry = findMessageEntry(id);
    if (!id || !entry) return;
    const opts = options && typeof options === "object" ? options : null;

    ensureContextMenu();
    contextMenuMessageId = id;

    const canManageOwnMessage = entry.role === "user";
    if (contextMenuEditBtn) contextMenuEditBtn.classList.toggle("hidden", !canManageOwnMessage);
    if (contextMenuDeleteBtn) contextMenuDeleteBtn.classList.remove("hidden");

    hideEmojiPopover();
    hideReactionBar();
    if (showMobileContextScene(id)) {
      contextMenuAnchorPoint = null;
      if (opts && opts.touchGuard === true) {
        armContextMenuTouchGuard();
      } else if (contextMenuEl) {
        contextMenuEl.style.pointerEvents = "";
      }
      return;
    }

    contextMenuAnchorPoint = {
      x: Number(x) || 0,
      y: Number(y) || 0,
    };
    positionFloatingBox(contextMenuEl, x, y, 8);
    if (opts && opts.touchGuard === true) {
      armContextMenuTouchGuard();
    } else if (contextMenuEl) {
      contextMenuEl.style.pointerEvents = "";
    }
  }

  function scrollToMessage(messageId, options) {
    const id = String(messageId || "");
    if (!id) return false;
    const messageNode = thread.querySelector('[data-message-id="' + cssEscape(id) + '"]');
    if (!messageNode) return false;
    const opts = options || {};
    const placement = opts.placement === "bottom" ? "bottom" : "center";
    const behavior = opts.behavior === "auto" ? "auto" : "smooth";
    if (placement === "bottom" && feed) {
      const feedRect = feed.getBoundingClientRect();
      const nodeRect = messageNode.getBoundingClientRect();
      const offsetTop = nodeRect.top - feedRect.top + feed.scrollTop;
      const gap = Math.max(0, Number(opts.bottomGapPx || CHAT_MESSAGE_JUMP_BOTTOM_GAP_PX));
      const desiredTop = offsetTop + nodeRect.height - Math.max(0, feed.clientHeight - gap);
      const maxTop = Math.max(0, feed.scrollHeight - feed.clientHeight);
      const nextTop = Math.max(0, Math.min(desiredTop, maxTop));
      if (behavior === "auto") {
        stopFeedSmoothScroll();
        feed.scrollTop = nextTop;
      } else {
        feed.scrollTo({ top: nextTop, behavior: "smooth" });
      }
      syncPendingFeedCountByViewport();
      updateScrollDownButton();
      saveFeedScrollPosition();
    } else {
      messageNode.scrollIntoView({ behavior: behavior, block: "center", inline: "nearest" });
    }
    messageNode.classList.add("is-reply-highlight");
    window.setTimeout(function () {
      messageNode.classList.remove("is-reply-highlight");
    }, 620);
    return true;
  }

  function queuePendingPushMessageFocus(messageId, clientId) {
    const normalizedMessageId = String(messageId || "").trim();
    if (!normalizedMessageId) return false;
    clearPendingPushMessageFocusRetry();
    pendingPushMessageFocus = {
      clientId: String(clientId || getActiveChatClientId() || "").trim(),
      messageId: normalizedMessageId,
      retries: 0,
      historyLoads: 0,
    };
    return true;
  }

  function schedulePendingPushMessageFocusRetry(delayMs) {
    const pending = pendingPushMessageFocus && typeof pendingPushMessageFocus === "object"
      ? pendingPushMessageFocus
      : null;
    if (!pending) return false;
    if (Number(pending.retries || 0) >= CHAT_PUSH_MESSAGE_FOCUS_MAX_RETRIES) return false;
    if (pendingPushMessageFocusRetryTimer) return true;
    const nextDelay = Math.max(40, Number(delayMs) || CHAT_PUSH_MESSAGE_FOCUS_RETRY_MS);
    pendingPushMessageFocusRetryTimer = window.setTimeout(function () {
      pendingPushMessageFocusRetryTimer = 0;
      requestAnimationFrame(function () {
        flushPendingPushMessageFocus();
      });
    }, nextDelay);
    return true;
  }

  function flushPendingPushMessageFocus() {
    const pending = pendingPushMessageFocus && typeof pendingPushMessageFocus === "object"
      ? pendingPushMessageFocus
      : null;
    if (!pending) {
      clearPendingPushMessageFocusRetry();
      return false;
    }
    const activeClientId = String(getActiveChatClientId() || "").trim();
    if (pending.clientId && activeClientId && pending.clientId !== activeClientId) {
      clearPendingPushMessageFocusRetry();
      return false;
    }
    const focused = scrollToMessage(pending.messageId, {
      placement: "bottom",
      behavior: "auto",
      bottomGapPx: CHAT_MESSAGE_JUMP_BOTTOM_GAP_PX,
    });
    if (!focused) {
      pending.retries = Number(pending.retries || 0) + 1;
      const messageInEntries = getAllEntries().some(function (entry) {
        return entry && entry.type === "message" && String(entry.id || "") === pending.messageId;
      });
      if (
        !messageInEntries
        && hasLoadedSharedThreadOnce
        && sharedHistoryHasMore === true
        && sharedHistoryLoading !== true
        && Number(pending.historyLoads || 0) < CHAT_PUSH_MESSAGE_FOCUS_MAX_HISTORY_PAGES
      ) {
        pending.historyLoads = Number(pending.historyLoads || 0) + 1;
        loadOlderSharedMessagesFromServer({
          limit: CHAT_THREAD_PAGE_SIZE,
          preserveHistory: true,
        })
          .catch(function () {})
          .finally(function () {
            schedulePendingPushMessageFocusRetry();
          });
        return false;
      }
      schedulePendingPushMessageFocusRetry(messageInEntries ? 60 : CHAT_PUSH_MESSAGE_FOCUS_RETRY_MS);
      return false;
    }
    pendingPushMessageFocus = null;
    clearPendingFeedRestoreState();
    clearPendingPushMessageFocusRetry();
    return true;
  }

  function toggleSelectedMessage(messageId) {
    const id = String(messageId || "");
    if (!id) return;
    if (selectedMessageIds.has(id)) selectedMessageIds.delete(id);
    else selectedMessageIds.add(id);

    const prevTop = feed.scrollTop;
    const keepBottom = shouldKeepFeedPinnedToBottom();
    renderThread();
    if (keepBottom) {
      scrollToBottom(false);
    } else {
      feed.scrollTop = prevTop;
      updateScrollDownButton();
    }
  }

  function removeMessageById(messageId) {
    const id = String(messageId || "");
    if (!id) return false;
    const entry = findMessageEntry(id);
    if (!entry || entry.role !== "user") return false;

    let removed = false;
    let removedFromLive = false;
    for (let i = liveEntries.length - 1; i >= 0; i -= 1) {
      if (String(liveEntries[i] && liveEntries[i].id || "") === id) {
        liveEntries.splice(i, 1);
        removed = true;
        removedFromLive = true;
      }
    }

    for (let i = baseEntries.length - 1; i >= 0; i -= 1) {
      if (String(baseEntries[i] && baseEntries[i].id || "") === id) {
        baseEntries.splice(i, 1);
        removed = true;
      }
    }

    if (!removed) return false;
    if (removedFromLive) markSharedThreadMutated();

    setMessageHiddenLocally(id, false, { persist: false });
    selectedMessageIds.delete(id);
    if (String(replyDraft && replyDraft.id || "") === id) clearReplyDraft();
    if (String(editingMessageId || "") === id) {
      cancelEditingMessage();
      input.value = "";
      syncComposerRichPreview({});
    }
    if (reactionMessageId === id) hideReactionBar();
    if (contextMenuMessageId === id) hideContextMenu();

    const prevTop = feed.scrollTop;
    const keepBottom = shouldKeepFeedPinnedToBottom();
    renderThread();
    if (keepBottom) {
      scrollToBottom(false);
    } else {
      feed.scrollTop = prevTop;
      updateScrollDownButton();
    }
    if (removedFromLive) {
      enqueueSharedMutation(function () {
        return remoteDeleteSharedMessage(id);
      });
    }
    saveLocalHiddenMessageIds();
    return true;
  }

  function createDayNode(dayLabel) {
    const node = document.createElement("div");
    node.className = "shop-company-chat-day";
    node.textContent = dayLabel;
    return node;
  }

  function createWelcomeNode(text) {
    const node = document.createElement("div");
    node.className = "shop-company-chat-welcome";
    node.textContent = text;
    return node;
  }

  function formatChatOrderAmount(amount) {
    const safeAmount = Number(amount || 0);
    if (!Number.isFinite(safeAmount)) return "\u2014";
    return safeAmount.toLocaleString("ru-RU") + " \u20bd";
  }

  function resolveChatOrderDisplayNumber(orderLike) {
    const source = orderLike && typeof orderLike === "object" ? orderLike : {};
    const id = toPositiveOrderId(source.id || source.orderId || source.order_id);
    if (id) return "#" + String(id);
    const publicId = String(source.publicId || source.public_id || "").trim();
    if (publicId) return "#" + publicId;
    return "#";
  }

  function resolveChatOrderStatusTitle(orderLike) {
    const source = orderLike && typeof orderLike === "object" ? orderLike : {};
    return String(
      source.statusTitle || source.status_title || HOT_QUESTION_ORDER_STATUS_UNKNOWN
    ).trim() || HOT_QUESTION_ORDER_STATUS_UNKNOWN;
  }

  function resolveChatOrderCreatedAt(orderLike) {
    const source = orderLike && typeof orderLike === "object" ? orderLike : {};
    return String(source.createdAt || source.created_at || "");
  }

  function resolveChatOrderTotal(orderLike) {
    const source = orderLike && typeof orderLike === "object" ? orderLike : {};
    if (Object.prototype.hasOwnProperty.call(source, "totalPrice")) return Number(source.totalPrice || 0);
    return Number(source.total_price || 0);
  }

  function ensureChatOrderDetailsViewNode() {
    if (chatOrderDetailsView && chatOrderDetailsView.isConnected) return chatOrderDetailsView;
    const existing = modalBody.querySelector("#shopCompanyChatOrderDetailsView");
    if (existing) {
      chatOrderDetailsView = existing;
      return chatOrderDetailsView;
    }

    const node = document.createElement("div");
    node.id = "shopCompanyChatOrderDetailsView";
    node.className = "shop-company-chat-order-view hidden";
    const insertAnchor = (
      footerIsland && footerIsland.parentElement === modalBody
        ? footerIsland
        : (composer && composer.parentElement === modalBody ? composer : null)
    );
    if (insertAnchor) {
      modalBody.insertBefore(node, insertAnchor);
    } else {
      modalBody.appendChild(node);
    }
    chatOrderDetailsView = node;
    return chatOrderDetailsView;
  }

  function ensureChatOrderBackButton() {
    if (chatOrderBackBtn && chatOrderBackBtn.isConnected) return chatOrderBackBtn;
    const existing = modalHeader.querySelector("#shopCompanyChatBackBtn");
    if (existing) {
      chatOrderBackBtn = existing;
      return chatOrderBackBtn;
    }

    const btn = document.createElement("button");
    btn.id = "shopCompanyChatBackBtn";
    btn.type = "button";
    btn.className = "shop-company-chat-modal__back hidden";
    btn.setAttribute("aria-label", "\u041d\u0430\u0437\u0430\u0434");
    btn.innerHTML = '<i class="fas fa-arrow-left"></i>';
    modalHeader.insertBefore(btn, modalTitle);
    chatOrderBackBtn = btn;
    return chatOrderBackBtn;
  }

  function setChatOrderDetailsMode(active) {
    const isActive = active === true;
    const detailsView = ensureChatOrderDetailsViewNode();
    if (!detailsView) return;
    if (modalBody && modalBody.classList) {
      modalBody.classList.toggle("is-order-details-mode", isActive);
    }

    if (isActive) {
      if (!chatOrderUiSnapshot) {
        chatOrderUiSnapshot = {
          feedHidden: feed.classList.contains("hidden"),
          scrollDownHidden: scrollDownBtn.classList.contains("hidden"),
          reactionHidden: reactionBar.classList.contains("hidden"),
          footerHidden: footerIsland ? footerIsland.classList.contains("hidden") : true,
          composerHidden: composer.classList.contains("hidden"),
          selectionHidden: selectionToolbar.classList.contains("hidden"),
        };
      }
      feed.classList.add("hidden");
      scrollDownBtn.classList.add("hidden");
      reactionBar.classList.add("hidden");
      if (footerIsland) footerIsland.classList.add("hidden");
      composer.classList.add("hidden");
      selectionToolbar.classList.add("hidden");
      detailsView.classList.remove("hidden");
      return;
    }

    const snapshot = chatOrderUiSnapshot;
    chatOrderUiSnapshot = null;
    detailsView.classList.add("hidden");
    if (!snapshot) {
      feed.classList.remove("hidden");
      if (footerIsland) footerIsland.classList.remove("hidden");
      composer.classList.remove("hidden");
      return;
    }
    feed.classList.toggle("hidden", snapshot.feedHidden);
    scrollDownBtn.classList.toggle("hidden", snapshot.scrollDownHidden);
    reactionBar.classList.toggle("hidden", snapshot.reactionHidden);
    if (footerIsland) footerIsland.classList.toggle("hidden", snapshot.footerHidden);
    composer.classList.toggle("hidden", snapshot.composerHidden);
    selectionToolbar.classList.toggle("hidden", snapshot.selectionHidden);
  }

  function escapeChatHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function detachChatOrderFooterOutsideHandler() {
    if (!chatOrderFooterOutsideHandler) return;
    document.removeEventListener("pointerdown", chatOrderFooterOutsideHandler, true);
    chatOrderFooterOutsideHandler = null;
  }

  function renderChatOrderRepeatFooter(container, order) {
    if (!container) return;
    const source = order && typeof order === "object" ? order : {};
    const items = Array.isArray(source.items) ? source.items : [];

    const footer = document.createElement("div");
    footer.className = "shop-company-chat-order-footer";

    const repeatBtn = document.createElement("button");
    repeatBtn.type = "button";
    repeatBtn.className = "shop-checkout-back shop-order-details-repeat-btn";
    repeatBtn.setAttribute("aria-label", "\u041f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u044c \u0437\u0430\u043a\u0430\u0437");
    repeatBtn.innerHTML =
      '<i class="fas fa-rotate-right" aria-hidden="true"></i>'
      + '<span class="shop-order-details-repeat-text">\u041f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u044c \u0437\u0430\u043a\u0430\u0437</span>';

    const totalBtn = document.createElement("button");
    totalBtn.type = "button";
    totalBtn.className = "shop-checkout-submit-btn shop-company-chat-order-total-btn";
    totalBtn.innerHTML =
      '<span class="shop-checkout-total">' + formatChatOrderAmount(resolveChatOrderTotal(source)) + "</span>";

    totalBtn.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
    });

    repeatBtn.addEventListener("click", async function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (!repeatBtn.classList.contains("is-expanded")) {
        repeatBtn.classList.add("is-expanded");
        return;
      }
      if (!items.length) {
        window.alert("\u0412 \u0437\u0430\u043a\u0430\u0437\u0435 \u043d\u0435\u0442 \u0442\u043e\u0432\u0430\u0440\u043e\u0432");
        return;
      }
      if (repeatBtn.disabled) return;
      repeatBtn.disabled = true;
      try {
        if (typeof window.repeatOrderItemsToCart === "function") {
          await window.repeatOrderItemsToCart(items);
        } else {
          throw new Error("REPEAT_HANDLER_UNAVAILABLE");
        }
      } catch (_err) {
        window.alert("\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u044c \u0437\u0430\u043a\u0430\u0437");
      } finally {
        repeatBtn.disabled = false;
        repeatBtn.classList.remove("is-expanded");
      }
    });

    detachChatOrderFooterOutsideHandler();
    chatOrderFooterOutsideHandler = function (event) {
      if (!event) return;
      if (event.target instanceof Node && repeatBtn.contains(event.target)) return;
      repeatBtn.classList.remove("is-expanded");
    };
    document.addEventListener("pointerdown", chatOrderFooterOutsideHandler, true);

    footer.appendChild(repeatBtn);
    footer.appendChild(totalBtn);
    container.appendChild(footer);
  }

  function buildChatOrderDetailsHtml(order) {
    const source = order && typeof order === "object" ? order : {};
    let html = '<div class="shop-order-details' + (source.privacy_restricted ? ' is-restricted-order' : '') + '">';

    html += '<div class="shop-order-details-header">';
    html += '<div class="shop-order-details-title">\u0417\u0430\u043a\u0430\u0437 '
      + escapeChatHtml(resolveChatOrderDisplayNumber(source))
      + "</div>";
    if (resolveChatOrderStatusTitle(source)) {
      html += '<div class="shop-order-details-status">'
        + escapeChatHtml(resolveChatOrderStatusTitle(source))
        + "</div>";
    }
    html += "</div>";

    html += '<div class="shop-order-details-info">';
    html += '<div class="shop-order-info-row">';
    html += '<div class="shop-order-info-label">\u0414\u0430\u0442\u0430 \u0438 \u0432\u0440\u0435\u043c\u044f</div>';
    html += '<div class="shop-order-info-value">'
      + escapeChatHtml(formatHotQuestionOrderDateLong(resolveChatOrderCreatedAt(source)))
      + "</div>";
    html += "</div>";

    if (source.method_title || source.methodTitle) {
      html += '<div class="shop-order-info-row">';
      html += '<div class="shop-order-info-label">\u0421\u043f\u043e\u0441\u043e\u0431 \u0434\u043e\u0441\u0442\u0430\u0432\u043a\u0438</div>';
      html += '<div class="shop-order-info-value">'
        + escapeChatHtml(String(source.method_title || source.methodTitle || ""))
        + "</div>";
      html += "</div>";
    }

    if (source.time_option_title || source.timeOptionTitle) {
      html += '<div class="shop-order-info-row">';
      html += '<div class="shop-order-info-label">\u0412\u0440\u0435\u043c\u044f \u0434\u043e\u0441\u0442\u0430\u0432\u043a\u0438</div>';
      html += '<div class="shop-order-info-value">'
        + escapeChatHtml(String(source.time_option_title || source.timeOptionTitle || ""))
        + "</div>";
      html += "</div>";
    }

    const scheduledAt = String(source.scheduled_at || source.scheduledAt || "");
    if (scheduledAt) {
      html += '<div class="shop-order-info-row">';
      html += '<div class="shop-order-info-label">\u0417\u0430\u043f\u043b\u0430\u043d\u0438\u0440\u043e\u0432\u0430\u043d\u043e \u043d\u0430</div>';
      html += '<div class="shop-order-info-value">'
        + escapeChatHtml(formatHotQuestionOrderDateLong(scheduledAt))
        + "</div>";
      html += "</div>";
    }
    html += "</div>";

    const address = String(source.address || "").trim();
    if (address) {
      html += '<div class="shop-order-details-section">';
      html += '<div class="shop-order-section-title">\u0410\u0434\u0440\u0435\u0441 \u0434\u043e\u0441\u0442\u0430\u0432\u043a\u0438</div>';
      html += '<div class="shop-order-address">' + escapeChatHtml(address) + "</div>";
      html += "</div>";
    }

    const items = Array.isArray(source.items) ? source.items : [];
    if (items.length) {
      html += '<div class="shop-order-details-section">';
      html += '<div class="shop-order-section-title">\u0422\u043e\u0432\u0430\u0440\u044b</div>';
      html += '<div class="shop-cart-items">';
      items.forEach(function (item) {
        if (typeof window.formatOrderItem === "function") {
          try {
            html += String(window.formatOrderItem(item) || "");
            return;
          } catch (_err) {}
        }
        const safeItem = item && typeof item === "object" ? item : {};
        const qtyRaw = Number(safeItem.qty ?? safeItem.quantity ?? safeItem.count ?? 1);
        const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.trunc(qtyRaw) : 1;
        const linePriceRaw = Number(safeItem.total_price ?? safeItem.line_total ?? safeItem.totalPrice ?? 0);
        const linePrice = Number.isFinite(linePriceRaw) ? linePriceRaw : 0;
        html += '<div class="cart-row">';
        html += '<div class="cart-mid"><div class="cart-title">'
          + escapeChatHtml(String(safeItem.name || "\u2014"))
          + "</div></div>";
        html += '<div class="cart-right"><div class="cart-price">'
          + formatChatOrderAmount(linePrice)
          + '</div><div class="cart-qty">\u00d7' + String(qty) + "</div></div>";
        html += "</div>";
      });
      html += "</div>";
      html += "</div>";
    }

    if (source.cutlery_qty && Number(source.cutlery_qty) > 0) {
      html += '<div class="shop-order-details-section">';
      html += '<div class="shop-order-info-row">';
      html += '<div class="shop-order-info-label">\u041f\u0440\u0438\u0431\u043e\u0440\u044b</div>';
      html += '<div class="shop-order-info-value">' + escapeChatHtml(String(source.cutlery_qty)) + " \u0448\u0442.</div>";
      html += "</div>";
      html += "</div>";
    }

    if (source.comment) {
      html += '<div class="shop-order-details-section">';
      html += '<div class="shop-order-section-title">\u041a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439</div>';
      html += '<div class="shop-order-comment">' + escapeChatHtml(String(source.comment || "")) + "</div>";
      html += "</div>";
    }

    if (typeof window.renderOrderSummaryBlock === "function") {
      try {
        html += String(window.renderOrderSummaryBlock(source) || "");
      } catch (_err) {
        html += '<div class="shop-order-details-section shop-order-summary">';
        html += '<div class="shop-order-summary-title">\u0421\u0443\u043c\u043c\u044b:</div>';
        html += '<div class="shop-order-summary-total-row">';
        html += '<span class="shop-order-summary-total-label">\u0418\u0422\u041e\u0413\u041e</span>';
        html += '<span class="shop-order-summary-total-value">' + formatChatOrderAmount(resolveChatOrderTotal(source)) + "</span>";
        html += "</div></div>";
      }
    } else {
      html += '<div class="shop-order-details-section shop-order-summary">';
      html += '<div class="shop-order-summary-title">\u0421\u0443\u043c\u043c\u044b:</div>';
      html += '<div class="shop-order-summary-total-row">';
      html += '<span class="shop-order-summary-total-label">\u0418\u0422\u041e\u0413\u041e</span>';
      html += '<span class="shop-order-summary-total-value">' + formatChatOrderAmount(resolveChatOrderTotal(source)) + "</span>";
      html += "</div></div>";
    }

    html += '<div class="shop-company-chat-order-footer-spacer"></div>';
    html += "</div>";
    return html;
  }

  function renderChatOrderDetailsContent(container, order) {
    container.innerHTML = "";
    const source = order && typeof order === "object" ? order : null;
    if (!source) {
      const empty = document.createElement("div");
      empty.className = "shop-company-chat-order-empty";
      empty.textContent = CHAT_ORDER_LOAD_ERROR_TEXT;
      container.appendChild(empty);
      return;
    }

    container.innerHTML = buildChatOrderDetailsHtml(source);

    if (typeof window.bindOrderSummaryDiscountToggles === "function") {
      try {
        window.bindOrderSummaryDiscountToggles(container);
      } catch (_err) {}
    }
    if (typeof window.bindRepeatOrderItemRows === "function") {
      try {
        const reopen = function () {
          const sourceOrderId = toPositiveOrderId(source.id);
          if (!sourceOrderId) return;
          void openChatOrderDetailsView(sourceOrderId);
        };
        window.bindRepeatOrderItemRows(container, Array.isArray(source.items) ? source.items : [], {
          onBack: reopen,
          enableSwipeActions: true,
        });
      } catch (_err) {}
    }

    renderChatOrderRepeatFooter(container, source);
  }

  async function openChatOrderDetailsView(orderId) {
    const safeOrderId = toPositiveOrderId(orderId);
    if (!safeOrderId) return;

    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();

    if (!isAdminClientChatMode) {
      if (chatOrderDetailsOpening) return;
      chatOrderDetailsOpening = true;
      let suspended = false;
      const restoreChat = function () {
        suspendedMessageCenterScreen = "";
        suspendedImportantMessageId = 0;
        openCompanyChat();
      };
      try {
        if (typeof window.openShopOrderDetailsFromPush !== "function") await window.ensureShopLateLoaded();
        if (!overlay.classList.contains("is-open")) return;
        saveFeedScrollPosition({ persist: true });
        suspendMessageCenterForExternalView();
        suspended = true;
        await window.openShopOrderDetailsFromPush(safeOrderId, { sourceScreen: "chat", onBack: restoreChat });
      } catch (error) {
        console.error("Chat order details failed", error);
        if (suspended) restoreChat();
      } finally {
        chatOrderDetailsOpening = false;
      }
      return;
    }

    const detailsView = ensureChatOrderDetailsViewNode();
    const backBtn = ensureChatOrderBackButton();
    if (!detailsView || !backBtn) return;

    if (!chatOrderDetailsActive) {
      chatOrderDetailsPrevTitle = String(modalTitle.textContent || "").trim() || initialModalTitleText;
    }
    chatOrderDetailsActive = true;
    chatOrderDetailsId = safeOrderId;
    backBtn.classList.remove("hidden");
    modalTitle.textContent = CHAT_ORDER_DETAILS_TITLE;
    setChatOrderDetailsMode(true);
    detailsView.innerHTML =
      '<div class="shop-company-chat-order-empty">' + CHAT_ORDER_LOADING_TEXT + "</div>";

    try {
      const json = await chatApiJson(
        "/api/public/me/orders/" + encodeURIComponent(String(safeOrderId)) + "?_ts=" + Date.now()
      );
      if (!chatOrderDetailsActive || chatOrderDetailsId !== safeOrderId) return;
      const payload = json && json.data ? json.data : null;
      renderChatOrderDetailsContent(
        detailsView,
        payload || hotQuestionOrderCardsCache.get(safeOrderId) || null
      );
    } catch (_err) {
      if (!chatOrderDetailsActive || chatOrderDetailsId !== safeOrderId) return;
      const fallback = hotQuestionOrderCardsCache.get(safeOrderId) || null;
      if (fallback) {
        renderChatOrderDetailsContent(detailsView, fallback);
      } else {
        detailsView.innerHTML =
          '<div class="shop-company-chat-order-empty">' + CHAT_ORDER_LOAD_ERROR_TEXT + "</div>";
      }
    }
  }

  function hideChatOrderDetailsView() {
    if (!chatOrderDetailsActive && !chatOrderUiSnapshot) return;
    chatOrderDetailsActive = false;
    chatOrderDetailsId = 0;
    detachChatOrderFooterOutsideHandler();
    setChatOrderDetailsMode(false);
    if (chatOrderBackBtn && chatOrderBackBtn.isConnected) {
      chatOrderBackBtn.classList.toggle("hidden", isAdminClientChatMode || messageCenterScreen !== "support");
    }
    modalTitle.textContent = chatOrderDetailsPrevTitle || initialModalTitleText;
    syncModalTitleWithActiveProfile();
    updateScrollDownButton();
  }

  function renderHotQuestionOrderCard(button, preview, orderId) {
    const source = preview && typeof preview === "object"
      ? preview
      : {
          id: orderId,
          statusTitle: "\u041d\u0430\u0436\u043c\u0438\u0442\u0435, \u0447\u0442\u043e\u0431\u044b \u043e\u0442\u043a\u0440\u044b\u0442\u044c",
          totalPrice: Number.NaN,
          createdAt: "",
          photos: [],
        };
    const safeOrderId = toPositiveOrderId(source.id || orderId);
    const photos = Array.isArray(source.photos) ? source.photos.slice(0, HOT_QUESTION_ORDER_CARD_PHOTOS_MAX) : [];
    button.innerHTML = "";
    button.classList.toggle("is-restricted-order", !!source.privacy_restricted);

    const head = document.createElement("div");
    head.className = "shop-company-chat-order-card__head";

    const title = document.createElement("div");
    title.className = "shop-company-chat-order-card__title";
    title.textContent = "\u0417\u0430\u043a\u0430\u0437 " + resolveChatOrderDisplayNumber(source);

    const status = document.createElement("div");
    status.className = "shop-company-chat-order-card__status";
    status.textContent = resolveChatOrderStatusTitle(source);

    head.appendChild(title);
    head.appendChild(status);
    button.appendChild(head);

    const meta = document.createElement("div");
    meta.className = "shop-company-chat-order-card__meta";
    meta.textContent = formatHotQuestionOrderDateShort(resolveChatOrderCreatedAt(source));
    button.appendChild(meta);

    const total = document.createElement("div");
    total.className = "shop-company-chat-order-card__total";
    total.textContent = formatChatOrderAmount(resolveChatOrderTotal(source));
    button.appendChild(total);

    if (photos.length) {
      const photosRow = document.createElement("div");
      photosRow.className = "shop-company-chat-order-card__photos";
      photos.forEach(function (src) {
        const img = document.createElement("img");
        img.className = "shop-company-chat-order-card__photo";
        img.src = String(src || "");
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        photosRow.appendChild(img);
      });
      button.appendChild(photosRow);
    }

    if (!safeOrderId) button.disabled = true;
  }

  function createHotQuestionOrderCardNode(entry) {
    const resolvedList = resolveHotQuestionOrderCardPreviews(entry);
    if (!Array.isArray(resolvedList) || !resolvedList.length) return null;

    const strip = document.createElement("div");
    strip.className = "shop-company-chat-order-card-strip";

    resolvedList.forEach(function (resolved) {
      const orderId = toPositiveOrderId(resolved && resolved.orderId);
      if (!orderId) return;

      const card = document.createElement("button");
      card.type = "button";
      card.className = "shop-company-chat-order-card";
      card.dataset.chatOrderCardId = String(orderId);
      card.setAttribute("aria-label", "\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u0437\u0430\u043a\u0430\u0437");

      renderHotQuestionOrderCard(card, resolved.preview, orderId);

      ensureHotQuestionOrderCardPreview(orderId, true)
        .then(function (preview) {
          if (!card.isConnected || !preview) return;
          renderHotQuestionOrderCard(card, preview, orderId);
        })
        .catch(function () {});

      strip.appendChild(card);
    });

    return strip.childElementCount > 0 ? strip : null;
  }

  function createMessageNode(entry, renderKey) {
    const row = document.createElement("div");
    row.className = "shop-company-chat-row is-" + (entry.role || "agent");
    if (selectedMessageIds.size > 0) row.classList.add("is-selection-mode");
    if (entry.editedAt) row.classList.add("is-edited");
    row.dataset.messageId = String(entry.id || "");
    if (selectedMessageIds.has(String(entry.id || ""))) {
      row.classList.add("is-selected");
    }

    const selectBadge = document.createElement("span");
    selectBadge.className = "shop-company-chat-select-badge";
    selectBadge.setAttribute("aria-hidden", "true");
    selectBadge.innerHTML = '<i class="fas fa-check"></i>';

    const bubble = document.createElement("div");
    bubble.className = "shop-company-chat-bubble";
    bubble.dataset.messageId = String(entry.id || "");

    if (entry.author) {
      const author = document.createElement("div");
      author.className = "shop-company-chat-author";
      author.textContent = entry.author;
      bubble.appendChild(author);
    }

    const reply = entry.replyTo && typeof entry.replyTo === "object" ? entry.replyTo : null;
    if (reply && reply.text) {
      const snippet = document.createElement("div");
      snippet.className = "shop-company-chat-reply-snippet";
      if(reply.story){
        snippet.dataset.storyReplyId=String(entry.id);
        snippet.setAttribute('role','button');snippet.tabIndex=0;
        snippet.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();snippet.click();}});
        const thumb=document.createElement('img');thumb.className='story-reply-thumb';
        const selected=reply.story.slides?.find(slide=>slide.id===reply.story.slideId);
        if(selected?.image_url){thumb.src=selected.image_url;thumb.alt='';snippet.append(thumb);}
      }
      if (reply.id && !reply.story) {
        const orderRef = /^order:([1-9]\d*)$/.exec(reply.id);
        if (orderRef) {
          snippet.dataset.chatOrderCardId = orderRef[1];
          snippet.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); snippet.click(); }
          });
        } else snippet.dataset.replyJumpId = String(reply.id);
        snippet.setAttribute("role", "button");
        snippet.tabIndex = 0;
      }

      const snippetName = document.createElement("div");
      snippetName.className = "shop-company-chat-reply-name";
      snippetName.textContent = String(reply.sender || "\u0421\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435");
      snippet.appendChild(snippetName);

      const snippetLine = document.createElement("div");
      snippetLine.className = "shop-company-chat-reply-line";
      renderEmojiMessageText(
        snippetLine,
        getReplyPreviewText(reply.text || ""),
        "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--preview"
      );
      snippet.appendChild(snippetLine);
      bubble.appendChild(snippet);
    }

    const imageAttachment = getEntryImageAttachment(entry);
    const hasImageAttachment = !!imageAttachment;
    const hasText = String(entry.text || "").trim().length > 0;
    if (hasImageAttachment) {
      const attachmentWrap = document.createElement("div");
      attachmentWrap.className = "shop-company-chat-attachment";
      const img = document.createElement("img");
      const attachmentWidth = Math.max(0, Number(imageAttachment.width || 0));
      const attachmentHeight = Math.max(0, Number(imageAttachment.height || 0));
      img.className = "shop-company-chat-attachment-image";
      setChatAttachmentImageSource(img, getAttachmentImageSrc(imageAttachment));
      img.alt = String(imageAttachment.name || "\u0424\u043e\u0442\u043e");
      if (attachmentWidth > 0 && attachmentHeight > 0) {
        img.width = attachmentWidth;
        img.height = attachmentHeight;
      }
      img.draggable = false;
      img.loading = "lazy";
      img.decoding = "async";
      attachmentWrap.appendChild(img);
      bubble.appendChild(attachmentWrap);
    }

    const text = document.createElement("div");
    text.className = "shop-company-chat-text";
    renderRichMessageText(
      text,
      entry.text || "",
      "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--inline",
      "shop-company-chat-auto-link"
    );
    const emojiOnlyInfo = getEmojiOnlyInfo(entry.text || "");
    if (hasText) {
      bubble.appendChild(text);
    }

    const orderCardNode = createHotQuestionOrderCardNode(entry);
    if (orderCardNode) {
      bubble.classList.add("shop-company-chat-bubble--order-card");
      bubble.appendChild(orderCardNode);
    }

    if (hasImageAttachment) {
      bubble.classList.add("has-attachment");
      if (!hasText) bubble.classList.add("has-attachment-only");
    }
    if (emojiOnlyInfo.isEmojiOnly && !reply && !hasImageAttachment && !orderCardNode) {
      bubble.classList.add("is-emoji-only");
      if (emojiOnlyInfo.count <= 1) bubble.classList.add("is-emoji-only-single");
      else if (emojiOnlyInfo.count <= 3) bubble.classList.add("is-emoji-only-few");
      else bubble.classList.add("is-emoji-only-many");
    }

    if (entry.time) {
      const meta = document.createElement("div");
      meta.className = "shop-company-chat-meta";
      const metaMain = document.createElement("div");
      metaMain.className = "shop-company-chat-meta-main";
      const time = document.createElement("span");
      time.className = "shop-company-chat-time";
      time.textContent = entry.time;
      metaMain.appendChild(time);

      if (entry.role === "user") {
        const status = getOutgoingDeliveryStatus(entry);
        const statusEl = document.createElement("span");
        statusEl.className = "shop-company-chat-status shop-company-chat-status--" + status;
        statusEl.setAttribute("aria-label", status === "read" ? "\u041f\u0440\u043e\u0447\u0438\u0442\u0430\u043d\u043e" : status === "delivered" ? "\u0414\u043e\u0441\u0442\u0430\u0432\u043b\u0435\u043d\u043e" : "\u041e\u0442\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u043e");
        statusEl.innerHTML = getOutgoingStatusIconMarkup(status);
        metaMain.appendChild(statusEl);
      }

      meta.appendChild(metaMain);
      bubble.appendChild(meta);
    }

    const reactionItems = getEntryReactionItems(entry);
    const reactionAnimationMeta = getReactionAnimationMeta(reactionItems, entry.id, renderKey);
    if (reactionItems.length || reactionAnimationMeta.leavingItems.length) {
      bubble.classList.add("has-reaction");
      const reactionsWrap = document.createElement("div");
      reactionsWrap.className = "shop-company-chat-reactions" + (reactionAnimationMeta.animateAny ? " is-reaction-pop" : "");

      reactionItems.forEach(function (itemReaction, reactionIndex) {
        const reaction = document.createElement("button");
        reaction.type = "button";
        const reactionItemKey = getReactionAnimationItemKey(itemReaction && itemReaction.actor, itemReaction && itemReaction.reaction);
        const shouldAnimateItem = reactionAnimationMeta.itemKeys.has(reactionItemKey);
        reaction.className = "shop-company-chat-reaction-pill" + (shouldAnimateItem ? " is-reaction-pop" : "");
        reaction.style.zIndex = String(10 + Number(reactionIndex || 0));
        if (shouldAnimateItem) {
          reaction.style.setProperty("--reaction-pop-delay", String(Number(reactionIndex || 0) * 32) + "ms");
        }
        reaction.dataset.messageId = String(entry.id || "");
        reaction.dataset.reactionActor = String(itemReaction.actor || "");
        reaction.title = itemReaction.actor === CHAT_REACTION_ACTOR ? "\u0418\u0437\u043c\u0435\u043d\u0438\u0442\u044c \u0440\u0435\u0430\u043a\u0446\u0438\u044e" : "\u0420\u0435\u0430\u043a\u0446\u0438\u044f \u0441\u043e\u0431\u0435\u0441\u0435\u0434\u043d\u0438\u043a\u0430";
        reaction.dataset.reactionValue = String(itemReaction.reaction || "");
        reaction.setAttribute("aria-label", String(itemReaction.reaction || ""));
        setEmojiGlyph(reaction, itemReaction.reaction, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--pill");
        reactionsWrap.appendChild(reaction);
      });

      if (reactionAnimationMeta.leavingItems.length) {
        bindReactionLeavingCleanup(reactionsWrap, bubble);
        reactionAnimationMeta.leavingItems.forEach(function (itemReaction, reactionIndex) {
          const ghost = document.createElement("span");
          ghost.className = "shop-company-chat-reaction-pill is-reaction-leave";
          ghost.style.zIndex = String(Math.max(0, Number(reactionIndex || 0)));
          ghost.setAttribute("aria-hidden", "true");
          setEmojiGlyph(ghost, itemReaction.reaction, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--pill");
          reactionsWrap.appendChild(ghost);
        });
      }

      bubble.appendChild(reactionsWrap);
    }

    bubble.appendChild(selectBadge);
    row.appendChild(bubble);
    return row;
  }

  function createOptionsNode(entry) {
    const row = document.createElement("div");
    row.className = "shop-company-chat-row is-agent";

    const bubble = document.createElement("div");
    bubble.className = "shop-company-chat-bubble shop-company-chat-bubble--options";

    const text = document.createElement("div");
    text.className = "shop-company-chat-text";
    text.textContent = entry.text || "";
    bubble.appendChild(text);

    const optionsWrap = document.createElement("div");
    optionsWrap.className = "shop-company-chat-quick";

    (entry.options || []).forEach(function (label) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shop-company-chat-quick__btn";
      btn.dataset.quickLabel = label;
      btn.textContent = label;
      optionsWrap.appendChild(btn);
    });

    bubble.appendChild(optionsWrap);

    if (entry.time) {
      const time = document.createElement("div");
      time.className = "shop-company-chat-time";
      time.textContent = entry.time;
      bubble.appendChild(time);
    }

    row.appendChild(bubble);
    return row;
  }

  function renderEntry(entry, renderKey) {
    if (entry.type === "welcome") {
      return createWelcomeNode(entry.text || "");
    }

    if (entry.type === "options") {
      return createOptionsNode(entry);
    }

    return createMessageNode(entry, renderKey);
  }

  function safeRenderSignature(value) {
    try {
      return JSON.stringify(value);
    } catch (_err) {
      return String(value || "");
    }
  }

  function setRenderDescriptor(node, key, signature) {
    if (!node || !node.dataset) return node;
    node.dataset.renderKey = String(key || "");
    node.dataset.renderSignature = String(signature || "");
    return node;
  }

  function getEntryRenderKey(entry, index) {
    const source = entry && typeof entry === "object" ? entry : {};
    const type = String(source.type || "message");
    const id = String(source.id || "").trim();
    if (type === "message" && id) return "message:" + id;
    if (type === "options" && id) return "options:" + id;
    if (type === "welcome" && id) return "welcome:" + id;
    return "entry:" + type + ":" + String(index || 0);
  }

  function getEntryRenderSignature(entry) {
    const source = entry && typeof entry === "object" ? entry : {};
    const type = String(source.type || "message");
    if (type === "welcome") {
      return safeRenderSignature({
        type: "welcome",
        text: String(source.text || ""),
      });
    }

    if (type === "options") {
      return safeRenderSignature({
        type: "options",
        id: String(source.id || ""),
        text: String(source.text || ""),
        time: String(source.time || ""),
        options: Array.isArray(source.options) ? source.options.map(function (label) {
          return String(label || "");
        }) : [],
      });
    }

    const imageAttachment = getEntryImageAttachment(source);
    const reactionItems = getEntryReactionItems(source).map(function (itemReaction) {
      return {
        actor: String(itemReaction && itemReaction.actor || ""),
        reaction: String(itemReaction && itemReaction.reaction || ""),
      };
    });
    const orderCards = resolveHotQuestionOrderCardPreviews(source).map(function (resolved) {
      const item = resolved && typeof resolved === "object"
        ? (resolved.preview && typeof resolved.preview === "object" ? resolved.preview : resolved)
        : {};
      return {
        orderId: toPositiveOrderId(
          (resolved && typeof resolved === "object" ? resolved.orderId : 0) || item.id
        ),
        statusTitle: String(item.statusTitle || item.status_title || ""),
        totalPrice: Number(item.totalPrice || item.total_price || 0),
        createdAt: String(item.createdAt || item.created_at || ""),
        photos: Array.isArray(item.photos) ? item.photos.map(function (src) {
          return String(src || "");
        }) : [],
      };
    });
    return safeRenderSignature({
      type: "message",
      id: String(source.id || ""),
      role: String(source.role || ""),
      author: String(source.author || ""),
      time: String(source.time || ""),
      text: String(source.text || ""),
      editedAt: String(source.editedAt || ""),
      replyTo: source.replyTo && typeof source.replyTo === "object"
        ? {
            id: String(source.replyTo.id || ""),
            ...( source.replyTo.story ? {story:source.replyTo.story} : {}),
            sender: String(source.replyTo.sender || ""),
            text: String(source.replyTo.text || ""),
          }
        : null,
      attachment: imageAttachment
        ? {
            src: getAttachmentImageSrc(imageAttachment),
            name: String(imageAttachment.name || ""),
          }
        : null,
      deliveryStatus: String(getOutgoingDeliveryStatus(source) || ""),
      reactions: reactionItems,
      orderCards: orderCards,
    });
  }

  function syncRenderedMessageSelectionState() {
    const hasSelection = selectedMessageIds.size > 0;
    thread.querySelectorAll(".shop-company-chat-row[data-message-id]").forEach(function (row) {
      const messageId = String(row.getAttribute("data-message-id") || "");
      row.classList.toggle("is-selection-mode", hasSelection);
      row.classList.toggle("is-selected", !!messageId && selectedMessageIds.has(messageId));
    });
  }

  function reconcileThreadChildren(descriptors) {
    const canAnimateLayoutShift = (
      descriptors.length > 0
      && thread.childElementCount > 0
      && thread.childElementCount <= 180
      && document.visibilityState !== "hidden"
      && !(typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    );
    const firstRectsByKey = new Map();
    if (canAnimateLayoutShift) {
      Array.from(thread.children).forEach(function (node) {
        if (!(node instanceof HTMLElement) || !node.dataset) return;
        const key = String(node.dataset.renderKey || "");
        if (!key || firstRectsByKey.has(key)) return;
        firstRectsByKey.set(key, node.getBoundingClientRect());
      });
    }

    const existingByKey = new Map();
    Array.from(thread.children).forEach(function (node) {
      const key = node && node.dataset ? String(node.dataset.renderKey || "") : "";
      if (key && !existingByKey.has(key)) existingByKey.set(key, node);
    });

    let anchor = thread.firstElementChild;
    descriptors.forEach(function (descriptor) {
      const key = String(descriptor && descriptor.key || "");
      const signature = String(descriptor && descriptor.signature || "");
      if (!key || typeof descriptor.create !== "function") return;

      const current = existingByKey.get(key) || null;
      const currentSignature = current && current.dataset
        ? String(current.dataset.renderSignature || "")
        : "";
      let nextNode = null;
      if (current && currentSignature === signature) {
        nextNode = setRenderDescriptor(current, key, signature);
      } else if (current && current.parentNode === thread) {
        nextNode = setRenderDescriptor(descriptor.create(), key, signature);
        thread.replaceChild(nextNode, current);
        if (anchor === current) {
          anchor = nextNode;
        }
      } else {
        nextNode = setRenderDescriptor(descriptor.create(), key, signature);
      }

      if (nextNode !== anchor) {
        thread.insertBefore(nextNode, anchor);
      } else {
        anchor = anchor ? anchor.nextElementSibling : null;
        return;
      }

      anchor = nextNode.nextElementSibling;
    });

    while (anchor) {
      const next = anchor.nextElementSibling;
      thread.removeChild(anchor);
      anchor = next;
    }

    if (!canAnimateLayoutShift || firstRectsByKey.size === 0) return;
    const movedDurationMs = 460;
    const movedEasing = "cubic-bezier(.2,.8,.2,1)";
    Array.from(thread.children).forEach(function (node) {
      if (!(node instanceof HTMLElement) || !node.dataset) return;
      const key = String(node.dataset.renderKey || "");
      if (!key) return;
      const lastRect = node.getBoundingClientRect();
      const firstRect = firstRectsByKey.get(key) || null;
      if (!firstRect) {
        if (typeof node.animate === "function") {
          node.animate(
            [
              { transform: "translateY(10px)", opacity: 0.01 },
              { transform: "translateY(0px)", opacity: 1 },
            ],
            { duration: 340, easing: movedEasing, fill: "both" }
          );
        }
        return;
      }
      const deltaY = firstRect.top - lastRect.top;
      if (Math.abs(deltaY) < 0.5) return;
      if (typeof node.animate === "function") {
        node.animate(
          [
            { transform: "translateY(" + String(deltaY) + "px)" },
            { transform: "translateY(0px)" },
          ],
          { duration: movedDurationMs, easing: movedEasing, fill: "both" }
        );
      }
    });
  }

  function renderThread() {
    const entries = getAllEntries();
    const descriptors = [];
    let prevDay = null;
    entries.forEach(function (entry, index) {
      if (entry.day && entry.day !== prevDay) {
        const dayKey = "day:" + String(entry.day || "");
        descriptors.push({
          key: dayKey,
          signature: safeRenderSignature({ type: "day", label: String(entry.day || "") }),
          create: function () {
            return createDayNode(entry.day);
          },
        });
        prevDay = entry.day;
      }
      const renderKey = getEntryRenderKey(entry, index);
      descriptors.push({
        key: renderKey,
        signature: getEntryRenderSignature(entry),
        create: function () {
          return renderEntry(entry, renderKey);
        },
      });
    });
    reconcileThreadChildren(descriptors);
    if (!hasFeedMessagesForEdgeSpring()) {
      releaseFeedEdgeSpring({ immediate: true });
    }

    if (reactionMessageId) {
      const exists = Array.from(thread.querySelectorAll("[data-message-id]")).some(function (el) {
        return String(el.dataset.messageId || "") === reactionMessageId;
      });
      if (!exists) hideReactionBar();
    }

    if (contextMenuMessageId) {
      const exists = Array.from(thread.querySelectorAll("[data-message-id]")).some(function (el) {
        return String(el.dataset.messageId || "") === contextMenuMessageId;
      });
      if (!exists) {
        hideContextMenu();
        hideReactionBar();
      }
    }

    syncPendingFeedCountByViewport();
    saveFeedScrollPosition();
    updateScrollDownButton();
    syncSelectionUi();
    renderTypingIndicator();
    applyThreadImageLoadingStrategy();
    scheduleVisibleChatReadSync();
    flushPendingPushMessageFocus();
  }

  function hideReactionBar() {
    reactionBar.classList.add("hidden");
    setReactionBarExpanded(false);
    reactionBar.style.left = "";
    reactionBar.style.top = "";
    reactionMessageId = "";
  }

  function remountEmojiPopover(target) {
    if (!emojiPopover) return;
    const normalizedTarget = target === "attach-preview" ? "attach-preview" : "composer";
    const canMountToAttachPreview = (
      normalizedTarget === "attach-preview"
      && attachPreviewOverlay
      && !attachPreviewOverlay.classList.contains("hidden")
    );
    const desiredParent = canMountToAttachPreview ? attachPreviewOverlay : emojiPopoverHomeParent;
    if (!desiredParent) return;
    if (emojiPopover.parentElement === desiredParent) return;
    desiredParent.appendChild(emojiPopover);
  }

  function updateEmojiPopoverViewportMode() {
    if (!emojiPopover) return;
    const useMobileSheet = isMobileChatViewport();
    emojiPopover.classList.toggle("is-mobile-sheet", useMobileSheet);
  }

  function setComposerEmojiButtonMode(isKeyboardMode) {
    if (!emojiBtn) return;
    const keyboardMode = isKeyboardMode === true;
    emojiBtn.classList.toggle("is-keyboard-mode", keyboardMode);
    emojiBtn.setAttribute(
      "aria-label",
      keyboardMode ? "\u041a\u043b\u0430\u0432\u0438\u0430\u0442\u0443\u0440\u0430" : "\u042d\u043c\u043e\u0434\u0437\u0438"
    );
    const icon = emojiBtn.querySelector("i");
    if (!icon) return;
    icon.classList.remove("far", "fas", "fa-smile", "fa-keyboard");
    if (keyboardMode) {
      icon.classList.add("far", "fa-keyboard");
    } else {
      icon.classList.add("far", "fa-smile");
    }
  }

  function syncEmojiSheetOpenState() {
    if (!modalBody || !emojiPopover) return;
    const wasMobileSheetOpen = modalBody.classList.contains("is-emoji-sheet-open");
    const isMobileSheetOpen = (
      !emojiPopover.classList.contains("hidden")
      && emojiPopover.classList.contains("is-mobile-sheet")
      && !emojiPopover.classList.contains("is-attach-preview")
    );
    const feedBottomDistance = wasMobileSheetOpen !== isMobileSheetOpen
      ? getFeedBottomDistanceSnapshot()
      : null;
    modalBody.classList.toggle("is-emoji-sheet-open", isMobileSheetOpen);
    setComposerEmojiButtonMode(isMobileSheetOpen);
    if (feedBottomDistance != null) {
      stabilizeFeedBottomDistance(feedBottomDistance, CHAT_EMOJI_SHEET_SETTLE_MS);
    }
  }

  function setEmojiDefaultOpenCategory() {
    const categories = getEmojiCategoriesForRender();
    const recent = Array.isArray(categories.recent) ? categories.recent : [];
    if (recent.length > 0) {
      emojiActiveCategory = "recent";
      return;
    }
    const firstAvailable = EMOJI_CATEGORY_META
      .map(function (meta) { return meta.key; })
      .find(function (key) {
        const list = Array.isArray(categories[key]) ? categories[key] : [];
        return list.length > 0;
      });
    emojiActiveCategory = firstAvailable || "people";
  }

  function syncEmojiPickerViewportPosition() {
    if (!emojiPopover || emojiPopover.classList.contains("hidden")) return;
    const body = emojiPopover.querySelector(".shop-company-chat-emoji-body");
    if (!body) return;
    const sections = Array.from(body.querySelectorAll(".shop-company-chat-emoji-section"));
    if (!sections.length) return;
    const activeSection = sections.find(function (section) {
      return String(section.getAttribute("data-emoji-category") || "") === String(emojiActiveCategory || "");
    });
    const fallbackSection = sections[0];
    const targetSection = activeSection || fallbackSection;
    if (!targetSection) return;
    if (emojiPopover.classList.contains("is-mobile-sheet")) {
      body.scrollTo({
        left: Math.max(0, targetSection.offsetLeft || 0),
        behavior: "auto",
      });
      return;
    }
    body.scrollTop = Math.max(0, targetSection.offsetTop - 2);
  }

  function hideEmojiPopover() {
    stopEmojiSheetBottomDistanceStabilization();
    remountEmojiPopover("composer");
    emojiPopover.classList.add("hidden");
    emojiPopover.classList.remove("is-attach-preview");
    emojiPopover.classList.remove("is-mobile-sheet");
    emojiPopoverMode = "composer";
    emojiPopoverReactionMessageId = "";
    syncEmojiSheetOpenState();
  }

  function toggleEmojiPopover(target) {
    const normalizedTarget = target === "attach-preview" ? "attach-preview" : "composer";
    if (shouldUseNativeMobileEmojiKeyboard()) {
      hideEmojiPopover();
      if (normalizedTarget === "attach-preview") {
        focusChatTextField(attachPreviewCaption);
      } else if (!input.disabled) {
        focusChatTextField(input);
      }
      return;
    }
    const isPreviewTarget = normalizedTarget === "attach-preview";
    const isOpen = !emojiPopover.classList.contains("hidden");
    const hasSameTarget = emojiPopover.classList.contains("is-attach-preview") === isPreviewTarget;
    const willOpen = !isOpen || !hasSameTarget;

    remountEmojiPopover(normalizedTarget);
    emojiPopover.classList.toggle("is-attach-preview", isPreviewTarget);
    updateEmojiPopoverViewportMode();
    emojiPopover.classList.toggle("hidden", !willOpen);
    if (!willOpen) {
      remountEmojiPopover("composer");
      emojiPopoverMode = "composer";
      emojiPopoverReactionMessageId = "";
      emojiPopover.classList.remove("is-mobile-sheet");
    }
    syncEmojiSheetOpenState();
    if (willOpen) {
      if (normalizedTarget !== "attach-preview") {
        emojiPopoverMode = "composer";
        emojiPopoverReactionMessageId = "";
        setEmojiDefaultOpenCategory();
      }
      renderEmojiPicker();
      ensureEmojiDatasetLoaded().catch(function () {});
      requestAnimationFrame(syncEmojiPickerViewportPosition);
    }
  }

  function showEmojiPopover(target, options) {
    const normalizedTarget = target === "attach-preview" ? "attach-preview" : "composer";
    const isPreviewTarget = normalizedTarget === "attach-preview";
    const opts = options && typeof options === "object" ? options : {};
    const mode = opts.mode === "reaction" ? "reaction" : "composer";
    const messageId = mode === "reaction" ? String(opts.messageId || "") : "";
    if (shouldUseNativeMobileEmojiKeyboard() && mode !== "reaction") {
      hideEmojiPopover();
      if (normalizedTarget === "attach-preview") {
        focusChatTextField(attachPreviewCaption);
      } else if (!input.disabled) {
        focusChatTextField(input);
      }
      return;
    }

    remountEmojiPopover(normalizedTarget);
    emojiPopover.classList.toggle("is-attach-preview", isPreviewTarget);
    updateEmojiPopoverViewportMode();
    emojiPopover.classList.remove("hidden");
    emojiPopoverMode = mode;
    emojiPopoverReactionMessageId = messageId;
    if (mode !== "reaction" && normalizedTarget !== "attach-preview") {
      setEmojiDefaultOpenCategory();
    }
    syncEmojiSheetOpenState();
    renderEmojiPicker();
    ensureEmojiDatasetLoaded().catch(function () {});
    requestAnimationFrame(syncEmojiPickerViewportPosition);
  }

  function normalizeEmojiCategoryName(rawCategory) {
    const value = String(rawCategory || "").trim().toLowerCase();
    if (!value) return "";

    if (
      value.includes("smileys")
      || value.includes("emotion")
      || value.includes("people")
      || value.includes("body")
    ) return "people";
    if (value.includes("animals") || value.includes("nature")) return "nature";
    if (value.includes("food") || value.includes("drink")) return "food";
    if (value.includes("activities") || value.includes("activity")) return "activity";
    if (value.includes("travel") || value.includes("places")) return "travel";
    if (value.includes("objects")) return "objects";
    if (value.includes("symbols")) return "symbols";
    if (value.includes("flags")) return "flags";
    return "";
  }

  function unifiedToEmoji(unified) {
    const parts = String(unified || "")
      .trim()
      .split("-")
      .filter(Boolean);
    if (!parts.length) return "";
    try {
      return parts
        .map(function (part) { return Number.parseInt(part, 16); })
        .filter(function (cp) { return Number.isFinite(cp) && cp > 0; })
        .map(function (cp) { return String.fromCodePoint(cp); })
        .join("");
    } catch {
      return "";
    }
  }

  function normalizeEmojiList(list) {
    const input = Array.isArray(list) ? list : [];
    const seen = new Set();
    const out = [];
    input.forEach(function (item) {
      const raw = String(item || "").trim().normalize("NFC");
      if (!raw) return;
      const graphemes = segmentGraphemes(raw).filter(Boolean);
      const emoji = emojiGraphemeSegmenter
        ? (graphemes.length === 1 ? String(graphemes[0] || "").trim().normalize("NFC") : "")
        : raw;
      if (!emoji || !isEmojiGrapheme(emoji)) return;
      const key = normalizeReactionValue(emoji);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(emoji);
    });
    return out;
  }

  function normalizeEmojiCategoryMap(input) {
    const base = {};
    EMOJI_CATEGORY_META.forEach(function (meta) {
      if (meta.key !== "recent") base[meta.key] = [];
    });

    const source = input && typeof input === "object" ? input : {};
    Object.entries(source).forEach(function (entry) {
      const rawKey = entry[0];
      const rawList = entry[1];
      const normalizedKey = normalizeEmojiCategoryName(rawKey) || rawKey;
      if (!base[normalizedKey]) return;
      const merged = base[normalizedKey].concat(normalizeEmojiList(rawList));
      base[normalizedKey] = normalizeEmojiList(merged);
    });

    return base;
  }

  function loadRecentEmojis() {
    try {
      const raw = localStorage.getItem(EMOJI_RECENT_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const normalized = normalizeEmojiList(parsed).slice(0, 42);
      try {
        localStorage.setItem(EMOJI_RECENT_STORAGE_KEY, JSON.stringify(normalized));
      } catch {}
      return normalized;
    } catch {
      return [];
    }
  }

  function saveRecentEmojis(list) {
    try {
      const next = normalizeEmojiList(list).slice(0, 42);
      localStorage.setItem(EMOJI_RECENT_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }

  function rememberRecentEmoji(emoji) {
    const value = String(emoji || "").trim();
    if (!value) return;
    const norm = normalizeReactionValue(value);
    emojiRecentList = [value].concat(
      emojiRecentList.filter(function (item) { return normalizeReactionValue(item) !== norm; })
    );
    emojiRecentList = normalizeEmojiList(emojiRecentList).slice(0, 42);
    saveRecentEmojis(emojiRecentList);
  }

  function buildEmojiCategoriesFromDataset(entries) {
    const categories = normalizeEmojiCategoryMap({});
    const list = Array.isArray(entries) ? entries : [];

    const pushUnified = function (target, unified) {
      const emoji = unifiedToEmoji(unified);
      if (emoji) categories[target].push(emoji);
    };

    list.forEach(function (entry) {
      if (!entry || typeof entry !== "object") return;
      if (entry.has_img_google === false) return;
      const category = normalizeEmojiCategoryName(entry.category);
      if (!category || !categories[category]) return;

      pushUnified(category, entry.unified);

      if (entry.skin_variations && typeof entry.skin_variations === "object") {
        Object.values(entry.skin_variations).forEach(function (variant) {
          if (!variant || typeof variant !== "object") return;
          pushUnified(category, variant.unified);
        });
      }
    });

    Object.keys(categories).forEach(function (key) {
      categories[key] = normalizeEmojiList(categories[key]);
    });
    return categories;
  }

  function getFirstAvailableEmojiCategory(preferred) {
    const pref = String(preferred || "people");
    if (pref && pref !== "recent" && (emojiCategories[pref] || []).length) return pref;
    const found = EMOJI_CATEGORY_META
      .map(function (meta) { return meta.key; })
      .find(function (key) { return key !== "recent" && (emojiCategories[key] || []).length; });
    return found || "people";
  }

  function getEmojiCategoriesForRender() {
    const output = {};
    EMOJI_CATEGORY_META.forEach(function (meta) {
      if (meta.key === "recent") {
        output[meta.key] = normalizeEmojiList(emojiRecentList).slice(0, 42);
        return;
      }
      output[meta.key] = Array.isArray(emojiCategories[meta.key]) ? emojiCategories[meta.key] : [];
    });
    return output;
  }

  async function ensureEmojiDatasetLoaded() {
    if (!EMOJI_REMOTE_DATASET_ENABLED) {
      if (!emojiDatasetPromise) emojiDatasetPromise = Promise.resolve();
      return emojiDatasetPromise;
    }
    if (emojiDatasetPromise) return emojiDatasetPromise;

    emojiDatasetPromise = (async function () {
      try {
        const res = await fetch(EMOJI_DATASET_URL, { cache: "force-cache" });
        if (!res.ok) throw new Error("EMOJI_DATASET_HTTP_" + String(res.status));
        const payload = await res.json();
        const next = buildEmojiCategoriesFromDataset(payload);
        const hasAny = Object.values(next).some(function (list) {
          return Array.isArray(list) && list.length;
        });
        if (!hasAny) return;

        emojiCategories = next;
        if (!(getEmojiCategoriesForRender()[emojiActiveCategory] || []).length) {
          emojiActiveCategory = getFirstAvailableEmojiCategory(emojiActiveCategory);
        }

        if (!emojiPopover.classList.contains("hidden")) {
          renderEmojiPicker();
        }
      } catch (err) {
        console.error("emoji dataset load failed", err);
        emojiDatasetPromise = null;
      }
    })();

    return emojiDatasetPromise;
  }

  function insertEmojiIntoInput(emoji) {
    const value = String(emoji || "");
    if (!value) return;

    const attachPreviewOpen = !attachPreviewOverlay.classList.contains("hidden");
    const attachPreviewTargetFocused = document.activeElement === attachPreviewCaption;
    const useAttachPreviewCaption = (
      attachPreviewOpen
      && (
        attachPreviewTargetFocused
        || emojiPopover.classList.contains("is-attach-preview")
      )
    );
    if (useAttachPreviewCaption) {
      const startPreview = attachPreviewCaption.selectionStart ?? attachPreviewCaption.value.length;
      const endPreview = attachPreviewCaption.selectionEnd ?? attachPreviewCaption.value.length;
      attachPreviewCaption.value =
        attachPreviewCaption.value.slice(0, startPreview) +
        value +
        attachPreviewCaption.value.slice(endPreview);
      focusChatTextField(attachPreviewCaption);
      const nextPreviewPos = startPreview + value.length;
      attachPreviewCaption.setSelectionRange(nextPreviewPos, nextPreviewPos);
      return;
    }

    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + value + input.value.slice(end);
    focusChatTextField(input);
    const pos = start + value.length;
    input.setSelectionRange(pos, pos);
    syncComposerRichPreview({});
    handleComposerTypingActivity();
  }

  function bindEmojiPickerDragScroll(body, isMobileSheet) {
    if (!body || body.dataset.emojiDragScrollBound === "1") return;
    body.dataset.emojiDragScrollBound = "1";

    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let startScrollLeft = 0;
    let dragAxis = "";
    let didDrag = false;
    let suppressClickUntil = 0;
    let prevScrollSnapType = "";

    const isEnabled = function () {
      return typeof isMobileSheet === "function"
        ? isMobileSheet()
        : !!isMobileSheet;
    };

    const setScrollLeft = function (nextLeft) {
      const safeLeft = Math.max(0, Number(nextLeft) || 0);
      if (typeof body.scrollTo === "function") {
        body.scrollTo({ left: safeLeft, behavior: "auto" });
        return;
      }
      body.scrollLeft = safeLeft;
    };

    const finish = function () {
      if (activePointerId != null && typeof body.releasePointerCapture === "function") {
        try {
          body.releasePointerCapture(activePointerId);
        } catch {}
      }
      body.style.scrollSnapType = prevScrollSnapType;
      prevScrollSnapType = "";
      activePointerId = null;
      startX = 0;
      startY = 0;
      startScrollLeft = 0;
      dragAxis = "";
      if (didDrag) suppressClickUntil = Date.now() + 180;
      didDrag = false;
    };

    body.addEventListener("pointerdown", function (event) {
      if (!isEnabled()) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      activePointerId = event.pointerId;
      startX = Number(event.clientX || 0);
      startY = Number(event.clientY || 0);
      startScrollLeft = Number(body.scrollLeft || 0);
      dragAxis = "";
      didDrag = false;
      prevScrollSnapType = body.style.scrollSnapType || "";
      body.style.scrollSnapType = "none";
      if (typeof body.setPointerCapture === "function") {
        try {
          body.setPointerCapture(activePointerId);
        } catch {}
      }
    });

    body.addEventListener("pointermove", function (event) {
      if (activePointerId == null || event.pointerId !== activePointerId || !isEnabled()) return;
      const deltaX = Number(event.clientX || 0) - startX;
      const deltaY = Number(event.clientY || 0) - startY;

      if (!dragAxis) {
        if (Math.abs(deltaX) < 4 && Math.abs(deltaY) < 4) return;
        dragAxis = Math.abs(deltaX) >= Math.abs(deltaY) ? "x" : "y";
      }
      if (dragAxis !== "x") return;
      if (!didDrag && Math.abs(deltaX) < 6) return;

      didDrag = true;
      event.preventDefault();
      setScrollLeft(startScrollLeft - deltaX);
    }, { passive: false });

    body.addEventListener("wheel", function (event) {
      if (!isEnabled()) return;
      const maxLeft = Math.max(0, body.scrollWidth - body.clientWidth);
      if (maxLeft <= 0) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;

      const prevLeft = Math.max(0, Number(body.scrollLeft || 0));
      const nextLeft = Math.max(0, Math.min(maxLeft, prevLeft + event.deltaY));
      if (Math.abs(nextLeft - prevLeft) < 0.5) return;

      setScrollLeft(nextLeft);
      event.preventDefault();
    }, { passive: false });

    body.addEventListener("click", function (event) {
      if (Date.now() >= suppressClickUntil) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);

    ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (eventName) {
      body.addEventListener(eventName, finish);
    });
  }

  function renderEmojiPicker() {
    emojiPopover.innerHTML = "";

    const categories = getEmojiCategoriesForRender();
    const visibleCategories = EMOJI_CATEGORY_META.filter(function (category) {
      const list = Array.isArray(categories[category.key]) ? categories[category.key] : [];
      return list.length > 0;
    });

    if (!visibleCategories.length) {
      const empty = document.createElement("div");
      empty.className = "shop-company-chat-emoji-empty";
      empty.textContent = "\u041d\u0435\u0442 \u044d\u043c\u043e\u0434\u0437\u0438";
      emojiPopover.appendChild(empty);
      return;
    }

    if (!visibleCategories.some(function (category) { return category.key === emojiActiveCategory; })) {
      emojiActiveCategory = visibleCategories[0].key;
    }

    const tabs = document.createElement("div");
    tabs.className = "shop-company-chat-emoji-categories";
    emojiPopover.appendChild(tabs);

    const body = document.createElement("div");
    body.className = "shop-company-chat-emoji-body";
    emojiPopover.appendChild(body);

    const tabByKey = new Map();
    const sectionByKey = new Map();

    const updateActiveTabUi = function (nextKey) {
      tabByKey.forEach(function (tab, key) {
        tab.classList.toggle("is-active", key === nextKey);
      });
    };

    visibleCategories.forEach(function (category) {
      const list = Array.isArray(categories[category.key]) ? categories[category.key] : [];

      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "shop-company-chat-emoji-category-btn"
        + (emojiActiveCategory === category.key ? " is-active" : "");
      tab.setAttribute("aria-label", category.label);
      tab.title = category.label;
      tab.innerHTML = '<i class="' + category.iconClass + '" aria-hidden="true"></i>';
      tab.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        const section = sectionByKey.get(category.key);
        if (!section) return;
        emojiActiveCategory = category.key;
        updateActiveTabUi(emojiActiveCategory);
        if (emojiPopover.classList.contains("is-mobile-sheet")) {
          const left = Math.max(0, section.offsetLeft || 0);
          body.scrollTo({
            left: left,
            behavior: "smooth",
          });
          return;
        }
        body.scrollTo({
          top: Math.max(0, section.offsetTop - 2),
          behavior: "smooth",
        });
      });
      tabByKey.set(category.key, tab);
      tabs.appendChild(tab);

      const section = document.createElement("section");
      section.className = "shop-company-chat-emoji-section";
      section.setAttribute("data-emoji-category", category.key);
      if (emojiPopover.classList.contains("is-mobile-sheet")) {
        const mobileRows = 4;
        const mobileColWidth = 40;
        const mobileGap = 6;
        const columns = Math.max(1, Math.ceil(list.length / mobileRows));
        const computedWidth = (columns * mobileColWidth) + ((columns - 1) * mobileGap);
        section.style.width = String(computedWidth) + "px";
        section.style.minWidth = String(computedWidth) + "px";
        section.style.maxWidth = String(computedWidth) + "px";
        section.style.flex = "0 0 auto";
      } else {
        section.style.width = "";
        section.style.minWidth = "";
        section.style.maxWidth = "";
        section.style.flex = "";
      }

      const title = document.createElement("div");
      title.className = "shop-company-chat-emoji-title";
      title.textContent = category.label;
      if (emojiPopover.classList.contains("is-mobile-sheet")) {
        title.style.whiteSpace = "nowrap";
        title.style.width = "max-content";
        title.style.maxWidth = "none";
      } else {
        title.style.whiteSpace = "";
        title.style.width = "";
        title.style.maxWidth = "";
      }
      section.appendChild(title);

      const grid = document.createElement("div");
      grid.className = "shop-company-chat-emoji-grid";
      if (emojiPopover.classList.contains("is-mobile-sheet")) {
        grid.style.width = "max-content";
        grid.style.gridAutoFlow = "column";
        grid.style.gridTemplateRows = "repeat(4, 40px)";
        grid.style.gridAutoColumns = "40px";
      } else {
        grid.style.width = "";
        grid.style.gridAutoFlow = "";
        grid.style.gridTemplateRows = "";
        grid.style.gridAutoColumns = "";
      }
      list.forEach(function (emoji) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "shop-company-chat-emoji-btn";
        btn.setAttribute("aria-label", emoji);
        btn.title = emoji;
        setEmojiGlyph(btn, emoji, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--picker");
        btn.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          if (emojiPopoverMode === "reaction" && emojiPopoverReactionMessageId) {
            toggleReaction(emojiPopoverReactionMessageId, emoji);
            rememberRecentEmoji(emoji);
            hideEmojiPopover();
            return;
          }
          insertEmojiIntoInput(emoji);
          rememberRecentEmoji(emoji);
        });
        grid.appendChild(btn);
      });
      section.appendChild(grid);
      sectionByKey.set(category.key, section);
      body.appendChild(section);
    });

    const syncActiveCategoryByScroll = function () {
      if (emojiPopover.classList.contains("is-mobile-sheet")) {
        const left = Math.max(0, body.scrollLeft || 0);
        let nextKey = emojiActiveCategory;
        visibleCategories.forEach(function (category) {
          const section = sectionByKey.get(category.key);
          if (!section) return;
          const sectionLeft = Math.max(0, section.offsetLeft || 0);
          if (sectionLeft <= (left + 8)) {
            nextKey = category.key;
          }
        });
        if (nextKey && nextKey !== emojiActiveCategory) {
          emojiActiveCategory = nextKey;
          updateActiveTabUi(emojiActiveCategory);
        }
        return;
      }
      const threshold = body.scrollTop + 12;
      let currentKey = emojiActiveCategory;
      visibleCategories.forEach(function (category) {
        const section = sectionByKey.get(category.key);
        if (!section) return;
        if (section.offsetTop <= threshold) currentKey = category.key;
      });
      if (currentKey !== emojiActiveCategory) {
        emojiActiveCategory = currentKey;
        updateActiveTabUi(emojiActiveCategory);
      }
    };

    bindEmojiPickerDragScroll(body, function () {
      return emojiPopover.classList.contains("is-mobile-sheet");
    });
    body.addEventListener("scroll", syncActiveCategoryByScroll, { passive: true });
    updateActiveTabUi(emojiActiveCategory);

    requestAnimationFrame(function () {
      if (emojiPopover.classList.contains("is-mobile-sheet")) {
        const activeSection = sectionByKey.get(emojiActiveCategory);
        body.scrollTo({
          left: Math.max(0, activeSection ? (activeSection.offsetLeft || 0) : 0),
          behavior: "auto",
        });
      } else {
        const activeSection = sectionByKey.get(emojiActiveCategory);
        if (!activeSection) return;
        body.scrollTop = Math.max(0, activeSection.offsetTop - 2);
      }
      requestAnimationFrame(syncActiveCategoryByScroll);
    });
  }

  function bindEmojiPopoverGuard() {
    if (!emojiPopover) return;
    if (emojiPopover.dataset.clickGuardBound === "1") return;
    emojiPopover.dataset.clickGuardBound = "1";
    emojiPopover.addEventListener("click", function (event) {
      event.stopPropagation();
    });
    emojiPopover.addEventListener("mousedown", function (event) {
      event.stopPropagation();
    });
  }

  function normalizeQuickReactionButtons() {
    const quickBtns = Array.from(reactionBar.querySelectorAll('[data-reaction-slot="quick"]'));
    quickBtns.forEach(function (btn, index) {
      const emoji = QUICK_REACTIONS[index] || QUICK_REACTIONS[QUICK_REACTIONS.length - 1];
      btn.setAttribute("data-reaction", emoji);
      btn.setAttribute("aria-label", emoji);
      btn.title = emoji;
      setEmojiGlyph(btn, emoji, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--reaction");
    });

    const extraBtns = Array.from(reactionBar.querySelectorAll('[data-reaction-slot="extra"]'));
    extraBtns.forEach(function (btn, index) {
      const emoji = EXTRA_REACTIONS[index] || EXTRA_REACTIONS[EXTRA_REACTIONS.length - 1];
      btn.setAttribute("data-reaction", emoji);
      btn.setAttribute("aria-label", emoji);
      btn.title = emoji;
      setEmojiGlyph(btn, emoji, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--reaction");
    });
  }

  function collectAllReactionEmojis() {
    const out = [];
    const seen = new Set();
    const push = function (value) {
      const raw = String(value || "").trim();
      if (!raw) return;
      const normalized = normalizeReactionValue(raw) || raw;
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      out.push(raw);
    };

    const peopleSource = (emojiCategories.people && emojiCategories.people.length)
      ? emojiCategories.people
      : (EMOJI_FALLBACK_CATEGORIES.people || []);
    peopleSource.forEach(push);
    return out.slice(0, EMOJI_REACTION_POOL_LIMIT);
  }

  function ensureReactionBarAllEmojiButtons() {
    Array.from(reactionBar.querySelectorAll('[data-reaction-slot="extra-all"]')).forEach(function (node) {
      node.remove();
    });

    const toggleBtn = reactionBar.querySelector('[data-reaction="__toggle_more__"]');
    if (!toggleBtn) return;

    const skip = new Set();
    QUICK_REACTIONS.forEach(function (emoji) {
      const key = normalizeReactionValue(emoji);
      if (key) skip.add(key);
    });
    EXTRA_REACTIONS.forEach(function (emoji) {
      const key = normalizeReactionValue(emoji);
      if (key) skip.add(key);
    });

    const fragment = document.createDocumentFragment();
    collectAllReactionEmojis().forEach(function (emoji) {
      const key = normalizeReactionValue(emoji);
      if (!key || skip.has(key)) return;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shop-company-chat-reaction-btn shop-company-chat-reaction-extra shop-company-chat-reaction-extra--dynamic";
      btn.setAttribute("data-reaction-slot", "extra-all");
      btn.setAttribute("data-reaction", emoji);
      btn.setAttribute("aria-label", emoji);
      btn.title = emoji;
      setEmojiGlyph(btn, emoji, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--reaction");
      fragment.appendChild(btn);
    });

    toggleBtn.before(fragment);
  }

  function ensureContextMenuAllEmojiButtons(menuRoot) {
    if (!menuRoot) return;
    Array.from(menuRoot.querySelectorAll('[data-chat-msg-reaction-slot="extra-all"]')).forEach(function (node) {
      node.remove();
    });

    const toggleBtn = menuRoot.querySelector('[data-chat-msg-reaction="__toggle_more__"]');
    if (!toggleBtn) return;

    const skip = new Set();
    QUICK_REACTIONS.forEach(function (emoji) {
      const key = normalizeReactionValue(emoji);
      if (key) skip.add(key);
    });
    EXTRA_REACTIONS.forEach(function (emoji) {
      const key = normalizeReactionValue(emoji);
      if (key) skip.add(key);
    });

    const fragment = document.createDocumentFragment();
    collectAllReactionEmojis().forEach(function (emoji) {
      const key = normalizeReactionValue(emoji);
      if (!key || skip.has(key)) return;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shop-company-chat-context-reaction shop-company-chat-context-reaction--extra shop-company-chat-context-reaction--dynamic";
      btn.setAttribute("data-chat-msg-reaction-slot", "extra-all");
      btn.setAttribute("data-chat-msg-reaction", emoji);
      btn.setAttribute("aria-label", emoji);
      btn.title = emoji;
      setEmojiGlyph(btn, emoji, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--reaction");
      fragment.appendChild(btn);
    });

    toggleBtn.before(fragment);
  }

  function normalizeContextMenuReactionButtons(menuRoot) {
    if (!menuRoot) return;

    const quickBtns = Array.from(menuRoot.querySelectorAll('[data-chat-msg-reaction-slot="quick"]'));
    quickBtns.forEach(function (btn, index) {
      const emoji = QUICK_REACTIONS[index] || QUICK_REACTIONS[QUICK_REACTIONS.length - 1];
      btn.setAttribute("data-chat-msg-reaction", emoji);
      btn.setAttribute("aria-label", emoji);
      btn.title = emoji;
      setEmojiGlyph(btn, emoji, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--reaction");
    });

    const extraBtns = Array.from(menuRoot.querySelectorAll('[data-chat-msg-reaction-slot="extra"]'));
    extraBtns.forEach(function (btn, index) {
      const emoji = EXTRA_REACTIONS[index] || EXTRA_REACTIONS[EXTRA_REACTIONS.length - 1];
      btn.setAttribute("data-chat-msg-reaction", emoji);
      btn.setAttribute("aria-label", emoji);
      btn.title = emoji;
      setEmojiGlyph(btn, emoji, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--reaction");
    });
  }

  function setContextMenuReactionsExpanded(expanded) {
    if (!contextMenuEl) return;
    const isExpanded = !!expanded;
    const wasExpanded = contextMenuEl.classList.contains("is-reactions-expanded");
    const scheduleContextSceneRelayout = function (doubleFrame) {
      requestAnimationFrame(function () {
        const run = function () {
          if (!contextMenuEl || contextMenuEl.classList.contains("hidden")) return;
          if ((contextMenuEl.classList.contains("is-reactions-expanded")) !== isExpanded) return;
          refreshContextMenuReactionBoxPosition();
        };
        if (doubleFrame) {
          requestAnimationFrame(run);
        } else {
          run();
        }
      });
    };
    if (isExpanded) {
      ensureContextMenuAllEmojiButtons(contextMenuEl);
      ensureEmojiDatasetLoaded().then(function () {
        if (!contextMenuEl || contextMenuEl.classList.contains("hidden")) return;
        if (!contextMenuEl.classList.contains("is-reactions-expanded")) return;
        ensureContextMenuAllEmojiButtons(contextMenuEl);
        scheduleContextSceneRelayout(true);
      }).catch(function () {});
    }
    contextMenuEl.classList.toggle("is-reactions-expanded", isExpanded);
    if (wasExpanded !== isExpanded) {
      scheduleContextSceneRelayout(true);
    }
    const toggleBtn = contextMenuEl.querySelector('[data-chat-msg-reaction="__toggle_more__"]');
    if (!toggleBtn) return;
    toggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
    toggleBtn.setAttribute("aria-label", isExpanded ? "Hide extra reactions" : "Show more reactions");
  }

  function refreshContextMenuReactionBoxPosition() {
    if (!contextMenuEl || contextMenuEl.classList.contains("hidden")) return;
    if (mobileContextSceneState) {
      if (!layoutMobileContextScene({ animateRelayout: true })) hideContextMenu();
      return;
    }
    const anchor = contextMenuAnchorPoint;
    if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
      positionFloatingBox(contextMenuEl, anchor.x, anchor.y, 8);
      return;
    }
    const left = Number.parseFloat(contextMenuEl.style.left || "");
    const top = Number.parseFloat(contextMenuEl.style.top || "");
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    positionFloatingBox(contextMenuEl, left, top, 8);
  }

  function setReactionBarExpanded(expanded) {
    const isExpanded = !!expanded;
    if (isExpanded) {
      ensureReactionBarAllEmojiButtons();
      ensureEmojiDatasetLoaded().then(function () {
        if (!reactionBar.classList.contains("is-expanded")) return;
        ensureReactionBarAllEmojiButtons();
        if (reactionMessageId) {
          const anchor = thread.querySelector('[data-message-id="' + cssEscape(reactionMessageId) + '"]');
          if (anchor) positionReactionBar(anchor);
        }
      }).catch(function () {});
    }
    reactionBar.classList.toggle("is-expanded", isExpanded);
    if (!reactionBar.classList.contains("hidden") && reactionMessageId) {
      const anchor = thread.querySelector('[data-message-id="' + cssEscape(reactionMessageId) + '"]');
      if (anchor) positionReactionBar(anchor);
    }
    const toggleBtn = reactionBar.querySelector('[data-reaction="__toggle_more__"]');
    if (!toggleBtn) return;
    toggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
    toggleBtn.setAttribute("aria-label", isExpanded ? "\u0421\u043a\u0440\u044b\u0442\u044c \u0434\u043e\u043f\u043e\u043b\u043d\u0438\u0442\u0435\u043b\u044c\u043d\u044b\u0435 \u0440\u0435\u0430\u043a\u0446\u0438\u0438" : "\u041f\u043e\u043a\u0430\u0437\u0430\u0442\u044c \u0435\u0449\u0451 \u0440\u0435\u0430\u043a\u0446\u0438\u0438");
  }

  function decorateComposerEmojiControls() {
    if (emojiBtn) {
      emojiBtn.classList.remove("has-emoji-content");
      emojiBtn.textContent = "";
      const smileIcon = document.createElement("i");
      smileIcon.className = "far fa-smile";
      smileIcon.setAttribute("aria-hidden", "true");
      emojiBtn.appendChild(smileIcon);
      emojiBtn.setAttribute("aria-label", "\u042d\u043c\u043e\u0434\u0437\u0438");
      emojiBtn.title = "\u042d\u043c\u043e\u0434\u0437\u0438";
    }

    Array.from(composer.querySelectorAll("button")).forEach(function (btn) {
      if (btn === emojiBtn) return;
      const raw = String(btn.getAttribute("data-emoji") || btn.textContent || "").trim();
      if (!raw) return;
      const emojiOnlyInfo = getEmojiOnlyInfo(raw);
      if (!emojiOnlyInfo.isEmojiOnly) return;
      btn.classList.add("has-emoji-content");
      if (emojiOnlyInfo.count === 1) {
        setEmojiGlyph(btn, raw, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--composer");
      } else {
        renderEmojiMessageText(btn, raw, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--composer-inline");
      }
      btn.setAttribute("aria-label", raw);
      if (!btn.title) btn.title = raw;
    });
  }

  function shouldKeepFeedPinnedToBottom() {
    if (!feed) return false;
    if (isFeedEdgeSpringPositionControlled()) return false;
    return (feed.scrollHeight - feed.scrollTop - feed.clientHeight) <= 28;
  }

  function syncComposerRichPreview(options) {
    if (!input || typeof input.__syncEmojiPreview !== "function") return;
    input.__syncEmojiPreview(options || {});
    scheduleScrollDownComposerExtraOffsetSync();
  }

  function setupComposerRichPreview() {
    if (!input) return;
    if (input.dataset.emojiPreviewReady === "1") return;
    const parent = input.parentElement;
    if (!parent) return;

    const wrap = document.createElement("div");
    wrap.className = "shop-company-chat-input-rich-wrap";
    parent.insertBefore(wrap, input);
    wrap.appendChild(input);

    const preview = document.createElement("div");
    preview.className = "shop-company-chat-input-rich-preview hidden";
    preview.setAttribute("aria-hidden", "true");
    wrap.appendChild(preview);

    const sync = function (options) {
      const opts = options || {};
      const stickToBottom = opts.stickToBottom === true;
      const wasNearBottom = shouldKeepFeedPinnedToBottom();
      const prevBottomDistance = getFeedBottomDistanceSnapshot();
      const prevComposerHeight = getElementOuterHeightPx(composer);

      const inputStyles = window.getComputedStyle(input);
      const minHeight = parseFloat(inputStyles.minHeight) || 45;
      const maxHeight = parseFloat(inputStyles.maxHeight) || 160;

      input.style.height = "auto";
      const fullHeight = input.scrollHeight || minHeight;
      const nextHeight = Math.max(minHeight, Math.min(maxHeight, fullHeight));
      input.style.height = nextHeight + "px";
      input.style.overflowY = fullHeight > maxHeight + 1 ? "auto" : "hidden";

      const nextComposerHeight = getElementOuterHeightPx(composer);
      const composerHeightDelta = Math.abs(nextComposerHeight - prevComposerHeight);
      const composerHeightChanged = composerHeightDelta > 0.5;
      const keepBottomPinned = (
        stickToBottom
        || wasNearBottom
        || (
          Number.isFinite(prevBottomDistance)
          && prevBottomDistance <= Math.max(40, composerHeightDelta + 24)
        )
      );
      const targetBottomDistance = keepBottomPinned && Number.isFinite(prevBottomDistance)
        ? Math.max(0, prevBottomDistance)
        : null;

      const value = String(input.value || "");
      if (!value || !hasEmojiInText(value)) {
        preview.classList.add("hidden");
        preview.textContent = "";
        input.classList.remove("is-rich-emoji-preview");
        syncScrollDownComposerExtraOffsetNow();
        if (targetBottomDistance != null) {
          if (composerHeightChanged) {
            applyFeedBottomDistanceSnapshot(targetBottomDistance);
          } else {
            stabilizeFeedBottomDistance(targetBottomDistance, 140);
          }
          saveFeedScrollPosition({ force: true });
        } else {
          updateScrollDownButton();
        }
        return;
      }

      preview.classList.remove("hidden");
      input.classList.add("is-rich-emoji-preview");
      renderEmojiMessageText(preview, value, "shop-company-chat-emoji-glyph shop-company-chat-emoji-glyph--input-inline");
      preview.style.transform = "translate(" + (-Math.max(0, input.scrollLeft)) + "px, " + (-Math.max(0, input.scrollTop)) + "px)";
      syncScrollDownComposerExtraOffsetNow();

      if (targetBottomDistance != null) {
        if (composerHeightChanged) {
          applyFeedBottomDistanceSnapshot(targetBottomDistance);
        } else {
          stabilizeFeedBottomDistance(targetBottomDistance, 140);
        }
        saveFeedScrollPosition({ force: true });
      } else {
        updateScrollDownButton();
      }
    };

    input.__syncEmojiPreview = sync;
    input.addEventListener("input", function () {
      sync({});
    });
    ["scroll", "click", "keyup", "focus", "blur"].forEach(function (eventName) {
      input.addEventListener(eventName, function () {
        sync({});
      });
    });
    window.addEventListener("resize", function () { sync({}); });

    input.dataset.emojiPreviewReady = "1";
    sync({});
  }

  function updateReactionBarActiveButton(messageId) {
    const entry = findMessageEntry(messageId);
    const current = getEntryActorReaction(entry, CHAT_REACTION_ACTOR);
    const buttons = Array.from(reactionBar.querySelectorAll("[data-reaction]"));
    buttons.forEach(function (btn) {
      const reaction = btn.getAttribute("data-reaction") || "";
      if (reaction === "__toggle_more__") return;
      btn.classList.toggle("is-active", normalizeReactionValue(current) === normalizeReactionValue(reaction));
    });
  }

  function positionReactionBar(anchorEl) {
    if (!anchorEl) return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const barRect = reactionBar.getBoundingClientRect();

    let top = anchorRect.top - barRect.height - 8;
    if (top < 8) top = anchorRect.bottom + 8;

    const minLeft = 8;
    const maxLeft = Math.max(8, window.innerWidth - barRect.width - 8);
    let left = anchorRect.right - barRect.width;
    if (left < minLeft) left = minLeft;
    if (left > maxLeft) left = maxLeft;

    reactionBar.style.left = Math.round(left) + "px";
    reactionBar.style.top = Math.round(top) + "px";
  }

  function showReactionBar(messageId, anchorEl) {
    const id = String(messageId || "");
    if (!id || !anchorEl) return;
    reactionMessageId = id;
    setReactionBarExpanded(false);
    reactionBar.classList.remove("hidden");
    updateReactionBarActiveButton(id);
    positionReactionBar(anchorEl);
  }

  function toggleReaction(messageId, reaction) {
    const entry = findMessageEntry(messageId);
    if (!entry) return false;

    const next = String(reaction || "").trim();
    if (!next) return false;
    if (!setEntryActorReaction(entry, CHAT_REACTION_ACTOR, next)) return false;
    markSharedThreadMutated();
    setPendingReactionOverride(messageId, getEntryActorReaction(entry, CHAT_REACTION_ACTOR));
    markPendingReactionPop(messageId);
    window.triggerShopLightFeedback();

    const prevTop = feed.scrollTop;
    renderThread();
    feed.scrollTop = prevTop;
    updateScrollDownButton();
    if (liveEntries.some(function (item) { return String(item.id || "") === String(messageId || ""); })) {
      const messageIdStr = String(messageId || "");
      enqueueSharedMutation(function () {
        return remotePatchSharedMessage(messageIdStr, {
          reaction: String(getEntryActorReaction(entry, CHAT_REACTION_ACTOR) || ""),
          reactions: ensureEntryReactions(entry),
        });
      });
    }
    return true;
  }

  function canUseMessageHeartShortcutTarget(target) {
    const targetEl = target && target.closest ? target : null;
    if (!targetEl) return true;
    return !(
      targetEl.closest("[data-chat-autolink]")
      || targetEl.closest(".shop-company-chat-reaction-pill")
      || targetEl.closest("[data-chat-order-card-id]")
      || targetEl.closest("[data-reply-jump-id]")
      || targetEl.closest("[data-quick-label]")
      || targetEl.closest(".shop-company-chat-attachment")
    );
  }

  function clearMessageHeartTap() {
    lastMessageHeartTap = null;
  }

  function consumeMessageHeartDoubleTap(messageId, point) {
    const nextMessageId = String(messageId || "").trim();
    if (!nextMessageId) {
      clearMessageHeartTap();
      return false;
    }
    const dataPoint = point || {};
    const now = Date.now();
    const x = Number(dataPoint.x || 0);
    const y = Number(dataPoint.y || 0);
    const prev = lastMessageHeartTap;
    lastMessageHeartTap = {
      messageId: nextMessageId,
      x: x,
      y: y,
      at: now,
    };
    if (!prev) return false;
    if (prev.messageId !== nextMessageId) return false;
    if ((now - prev.at) > HEART_DOUBLE_TAP_MS) return false;
    if (Math.abs(prev.x - x) > HEART_DOUBLE_TAP_MOVE_PX) return false;
    if (Math.abs(prev.y - y) > HEART_DOUBLE_TAP_MOVE_PX) return false;
    clearMessageHeartTap();
    return true;
  }

  function toggleHeartReactionForMessage(messageId) {
    const id = String(messageId || "").trim();
    if (!id) return false;
    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    return toggleReaction(id, "\u{2764}\u{FE0F}");
  }

  function setMessageDeliveryStatus(messageId, nextStatus, options) {
    const opts = options || {};
    const entry = findMessageEntry(messageId);
    if (!entry || entry.role !== "user") return false;

    const target = String(nextStatus || "").toLowerCase();
    if (!["sent", "delivered", "read"].includes(target)) return false;

    const current = getOutgoingDeliveryStatus(entry);
    if (getDeliveryStatusRank(target) <= getDeliveryStatusRank(current)) return false;

    entry.deliveryStatus = target;
    if (target === "delivered" && !entry.deliveredAt) entry.deliveredAt = new Date().toISOString();
    if (target === "read" && !entry.readAt) entry.readAt = new Date().toISOString();
    markSharedThreadMutated();

    const prevTop = feed.scrollTop;
    const wasNearBottom = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 40;
    renderThread();
    if (wasNearBottom) {
      scrollToBottom(false);
    } else {
      feed.scrollTop = prevTop;
      updateScrollDownButton();
    }
    if (opts.persistRemote !== false && liveEntries.some(function (item) { return String(item.id || "") === String(messageId || ""); })) {
      const messageIdStr = String(messageId || "");
      const patch = {
        deliveryStatus: String(entry.deliveryStatus || ""),
        deliveredAt: String(entry.deliveredAt || ""),
        readAt: String(entry.readAt || ""),
      };
      if (target === "read") patch.read = true;
      enqueueSharedMutation(function () {
        return remotePatchSharedMessage(messageIdStr, patch);
      });
    }
    return true;
  }

  function scheduleOutgoingDeliveryProgress(messageId) {
    const id = String(messageId || "");
    if (!id) return;

    window.setTimeout(function () {
      setMessageDeliveryStatus(id, "delivered", { persistRemote: false });
    }, 700);
  }

  function loadOlderMessages(batchSize, keepScrollPosition) {
    if (isLoadingOlder) return;

    if (visibleStart > 0) {
      isLoadingOlder = true;
      const prevHeight = feed.scrollHeight;
      const prevTop = feed.scrollTop;
      const nextStart = Math.max(0, visibleStart - batchSize);
      visibleStart = nextStart;
      renderThread();
      if (keepScrollPosition) {
        const nextHeight = feed.scrollHeight;
        feed.scrollTop = prevTop + (nextHeight - prevHeight);
      }
      isLoadingOlder = false;
      return;
    }

    if (sharedHistoryHasMore !== true || sharedHistoryLoading) return;

    isLoadingOlder = true;
    const prevHeight = feed.scrollHeight;
    const prevTop = feed.scrollTop;
    loadOlderSharedMessagesFromServer({
      limit: CHAT_THREAD_PAGE_SIZE,
      preserveHistory: true,
    })
      .then(function (changed) {
        if (!changed || keepScrollPosition !== true) return;
        const nextHeight = feed.scrollHeight;
        feed.scrollTop = Math.max(0, prevTop + (nextHeight - prevHeight));
        saveFeedScrollPosition({ force: true });
        updateScrollDownButton();
      })
      .catch(function () {})
      .finally(function () {
        isLoadingOlder = false;
      });
  }

  function isMobileChatViewport() {
    return typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(max-width: 768px)").matches;
  }

  function shouldUseNativeMobileEmojiKeyboard() {
    if (!isMobileChatViewport()) return false;
    const hasTouchPoints = Number(navigator.maxTouchPoints || 0) > 0;
    const hasCoarsePointer = typeof window.matchMedia === "function"
      && window.matchMedia("(pointer: coarse)").matches;
    return hasTouchPoints || hasCoarsePointer;
  }

  function parseCssLengthPx(value) {
    const parsed = parseFloat(String(value || ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function readDefinedCssLengthPx(styles, propertyName) {
    if (!styles || !propertyName) return null;
    const raw = styles.getPropertyValue(propertyName);
    if (typeof raw !== "string" || !raw.trim()) return null;
    const parsed = parseCssLengthPx(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function getMobileChatSheetTopOffsetPx() {
    const rootStyles = window.getComputedStyle(document.documentElement);
    const bodyStyles = document.body ? window.getComputedStyle(document.body) : null;
    const overlayStyles = overlay ? window.getComputedStyle(overlay) : null;
    const explicitChatTopGap = [
      readDefinedCssLengthPx(overlayStyles, "--shop-company-chat-sheet-top-gap"),
      readDefinedCssLengthPx(rootStyles, "--shop-company-chat-sheet-top-gap"),
      readDefinedCssLengthPx(bodyStyles, "--shop-company-chat-sheet-top-gap"),
    ].find((value) => value !== null);
    if (explicitChatTopGap !== undefined) {
      return Math.max(0, Math.round(explicitChatTopGap));
    }

    const topGap = Math.max(
      readDefinedCssLengthPx(rootStyles, "--shop-sheet-top-gap") || 0,
      readDefinedCssLengthPx(bodyStyles, "--shop-sheet-top-gap") || 0
    );
    return Math.max(0, Math.round(topGap));
  }

  function clearIosKeyboardSheetLock() {
    delete overlay.dataset.iosSheetViewportHeight;
    delete overlay.dataset.iosSheetHeight;
    overlay.style.removeProperty("--shop-chat-ios-sheet-height");
    overlay.classList.remove("is-ios-sheet-locked");
  }

  function clearIosOverlayViewportShift() {
    delete overlay.dataset.iosOverlayShift;
    overlay.style.removeProperty("--shop-chat-ios-overlay-shift");
  }

  function getIosSheetViewportHeight() {
    const viewport = window.visualViewport;
    const visualViewportHeight = viewport ? Number(viewport.height || 0) : 0;
    if (Number.isFinite(visualViewportHeight) && visualViewportHeight > 0) {
      return Math.max(0, Math.round(visualViewportHeight));
    }
    return Math.max(
      0,
      Math.round(
        Math.max(
          Number(window.innerHeight || 0),
          Number(document.documentElement && document.documentElement.clientHeight || 0)
        )
      )
    );
  }

  function syncIosOverlayViewportShift() {
    if (!isIOSMobileBrowser() || !overlay.classList.contains("is-open")) {
      clearIosOverlayViewportShift();
      return 0;
    }
    const rect = overlay.getBoundingClientRect();
    const currentShift = Number(overlay.dataset.iosOverlayShift || 0);
    const currentTop = Number(rect && rect.top || 0);
    if (!Number.isFinite(currentTop)) return currentShift || 0;
    const nextShiftRaw = currentShift - currentTop;
    const nextShift = Math.abs(nextShiftRaw) < 1 ? 0 : Math.round(nextShiftRaw);
    if (nextShift === currentShift) return nextShift;
    if (!nextShift) {
      clearIosOverlayViewportShift();
      return 0;
    }
    overlay.dataset.iosOverlayShift = String(nextShift);
    overlay.style.setProperty("--shop-chat-ios-overlay-shift", String(nextShift) + "px");
    return nextShift;
  }

  function syncIosKeyboardSheetLock(options) {
    if (!isIOSMobileBrowser() || !isMobileChatViewport() || !overlay.classList.contains("is-open")) {
      clearIosKeyboardSheetLock();
      return;
    }
    // Installed iOS apps use the full display when the keyboard is closed.
    // A visualViewport lock here also constrains the messages home screen.
    if (window.navigator.standalone === true && !hasFocusedChatTextInput()) {
      clearIosKeyboardSheetLock();
      return;
    }

    const opts = options || {};
    const hintedViewportHeight = Number(opts.viewportHeight || 0);
    const viewportHeight = Number.isFinite(hintedViewportHeight) && hintedViewportHeight > 0
      ? Math.round(hintedViewportHeight)
      : getIosSheetViewportHeight();
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return;

    const prevBaseHeight = Number(overlay.dataset.iosSheetViewportHeight || 0);
    const allowShrink = opts.allowShrink === true;
    const nextBaseHeight = allowShrink
      ? viewportHeight
      : Math.max(prevBaseHeight || 0, viewportHeight);
    if (!Number.isFinite(nextBaseHeight) || nextBaseHeight <= 0) return;

    const installedPage = window.navigator.standalone === true && document.body.classList.contains('shop-company-chat-page-active');
    const topOffset = installedPage
      ? Math.max(0, parseCssLengthPx(window.getComputedStyle(modal).top))
      : getMobileChatSheetTopOffsetPx();
    const nextHeight = Math.max(0, Math.round(nextBaseHeight - topOffset));
    if (nextHeight <= 0) return;

    overlay.dataset.iosSheetViewportHeight = String(nextBaseHeight);
    overlay.dataset.iosSheetHeight = String(nextHeight);
    overlay.style.setProperty("--shop-chat-ios-sheet-height", String(nextHeight) + "px");
    overlay.classList.add("is-ios-sheet-locked");
  }

  function getElementOuterHeightPx(node) {
    if (!node || !node.isConnected) return 0;
    const rect = node.getBoundingClientRect();
    const styles = window.getComputedStyle(node);
    const marginTop = parseCssLengthPx(styles.marginTop);
    const marginBottom = parseCssLengthPx(styles.marginBottom);
    const height = Number(rect && rect.height || 0);
    if (!Number.isFinite(height) || height <= 0) return 0;
    return Math.max(0, height + marginTop + marginBottom);
  }

  function setScrollDownComposerExtraOffset(valuePx) {
    const raw = Number(valuePx || 0);
    const next = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    const prev = Number(overlay.dataset.scrollDownComposerExtra || 0);
    if (prev === next) return;
    overlay.dataset.scrollDownComposerExtra = String(next);
    overlay.style.setProperty("--shop-chat-scroll-down-composer-extra", String(next) + "px");
  }

  function setMobileFooterOverlayHeight(valuePx) {
    const raw = Number(valuePx || 0);
    const next = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    const prev = Number(overlay.dataset.mobileFooterOverlayHeight || 0);
    if (prev === next) return;
    overlay.dataset.mobileFooterOverlayHeight = String(next);
    overlay.style.setProperty("--shop-chat-mobile-footer-overlay-height", String(next) + "px");
  }

  function setMobileThreadBottomInset(valuePx) {
    const raw = Number(valuePx || 0);
    const next = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    const prev = Number(overlay.dataset.mobileThreadBottomInset || 0);
    if (prev === next) return;
    overlay.dataset.mobileThreadBottomInset = String(next);
    overlay.style.setProperty("--shop-chat-mobile-thread-bottom-inset", String(next) + "px");
  }

  function syncMobileScrollDownPosition() {
    if (!scrollDownBtn) return;
    if (!overlay.classList.contains("is-open") || !isMobileChatViewport()) {
      scrollDownBtn.style.removeProperty("right");
      scrollDownBtn.style.removeProperty("bottom");
      return;
    }

    const root = scrollDownBtn.offsetParent instanceof HTMLElement ? scrollDownBtn.offsetParent : scrollDownBtn.parentElement;
    if (!(root instanceof HTMLElement) || !(sendBtn instanceof HTMLElement)) {
      scrollDownBtn.style.removeProperty("right");
      scrollDownBtn.style.removeProperty("bottom");
      return;
    }

    const rootRect = root.getBoundingClientRect();
    const sendRect = sendBtn.getBoundingClientRect();
    const btnRect = scrollDownBtn.getBoundingClientRect();
    const btnWidth = Math.max(
      0,
      Number(scrollDownBtn.offsetWidth || 0),
      Number(btnRect.width || 0)
    );
    if (
      rootRect.width <= 0
      || rootRect.height <= 0
      || sendRect.width <= 0
      || sendRect.height <= 0
      || btnWidth <= 0
      || btnRect.height <= 0
    ) {
      scrollDownBtn.style.removeProperty("right");
      scrollDownBtn.style.removeProperty("bottom");
      return;
    }

    const sendCenterX = sendRect.left + (sendRect.width / 2);
    const nextRight = Math.max(0, rootRect.right - sendCenterX - (btnWidth / 2));
    const nextBottom = Math.max(18, rootRect.bottom - sendRect.top + 16);
    scrollDownBtn.style.right = String(nextRight) + "px";
    scrollDownBtn.style.bottom = String(nextBottom) + "px";
  }

  function getMobileFooterOverlayAnchor() {
    const selectionModeActive = (
      modalBody
      && modalBody.classList.contains("is-selection-mode")
      && !selectionToolbar.classList.contains("hidden")
    );
    if (selectionModeActive) return selectionToolbar;
    if (footerIsland && !footerIsland.classList.contains("hidden")) return footerIsland;
    return composer;
  }

  function computeMobileFooterOverlayHeight() {
    if (!overlay.classList.contains("is-open") || !isMobileChatViewport()) return 0;
    const anchor = getMobileFooterOverlayAnchor();
    if (!anchor || anchor.classList.contains("hidden")) return 0;
    const outerHeight = getElementOuterHeightPx(anchor);
    if (!Number.isFinite(outerHeight) || outerHeight <= 0) return 0;
    return Math.max(0, Math.ceil(outerHeight));
  }

  function computeMobileThreadBottomInset() {
    if (!overlay.classList.contains("is-open") || !isMobileChatViewport()) return 0;
    return computeMobileFooterOverlayHeight();
  }

  function computeScrollDownComposerExtraOffset() {
    if (!overlay.classList.contains("is-open")) return 0;
    const anchor = getMobileFooterOverlayAnchor();
    if (!anchor || anchor.classList.contains("hidden")) return 0;
    const outerHeight = getElementOuterHeightPx(anchor);
    if (!Number.isFinite(outerHeight) || outerHeight <= 0) return 0;
    const base = isMobileChatViewport() ? 60 : 72;
    return Math.max(0, outerHeight - base);
  }

  function syncScrollDownComposerExtraOffsetNow() {
    setMobileFooterOverlayHeight(computeMobileFooterOverlayHeight());
    setMobileThreadBottomInset(computeMobileThreadBottomInset());
    setScrollDownComposerExtraOffset(computeScrollDownComposerExtraOffset());
    syncMobileScrollDownPosition();
  }

  function scheduleScrollDownComposerExtraOffsetSync() {
    if (scrollDownComposerOffsetRaf) return;
    scrollDownComposerOffsetRaf = requestAnimationFrame(function () {
      scrollDownComposerOffsetRaf = 0;
      syncScrollDownComposerExtraOffsetNow();
    });
  }

  function getVisualViewportBottom() {
    const viewport = window.visualViewport;
    const viewportOffsetTop = viewport ? Number(viewport.offsetTop || 0) : 0;
    const viewportHeight = viewport ? Number(viewport.height || 0) : 0;
    const viewportBottom = (
      Number.isFinite(viewportHeight)
      && viewportHeight > 0
      && Number.isFinite(viewportOffsetTop)
      && viewportOffsetTop >= 0
    )
      ? viewportOffsetTop + viewportHeight
      : 0;
    return Math.max(0, Math.round(viewportBottom));
  }

  function getCurrentMobileViewportBottom() {
    const viewportBottom = getVisualViewportBottom();
    const fallbackBottom = Math.max(
      Number(window.innerHeight || 0),
      Number(document.documentElement && document.documentElement.clientHeight || 0)
    );
    if (isIOSMobileBrowser() && viewportBottom > 0) {
      return viewportBottom;
    }
    return Math.max(0, Math.round(Math.max(viewportBottom, fallbackBottom)));
  }

  function captureMobileKeyboardViewportBaseBottom(options) {
    const opts = options || {};
    const nextBottom = getCurrentMobileViewportBottom();
    if (!nextBottom) return mobileKeyboardViewportBaseBottom;
    if (opts.force === true || !mobileKeyboardViewportBaseBottom || nextBottom > mobileKeyboardViewportBaseBottom) {
      mobileKeyboardViewportBaseBottom = nextBottom;
    }
    return mobileKeyboardViewportBaseBottom;
  }

  function setMobileKeyboardTrackedFeedBottomDistance(value) {
    const next = Number(value);
    if (!Number.isFinite(next) || next < 0) {
      mobileKeyboardTrackedFeedBottomDistance = null;
      return null;
    }
    mobileKeyboardTrackedFeedBottomDistance = Math.max(0, next);
    return mobileKeyboardTrackedFeedBottomDistance;
  }

  function rememberMobileKeyboardTrackedFeedBottomDistance(options) {
    if (!isAndroidMobileBrowser()) return null;
    const snapshot = getFeedBottomDistanceSnapshot();
    if (snapshot == null) return mobileKeyboardTrackedFeedBottomDistance;
    const opts = options || {};
    if (opts.force === true || mobileKeyboardTrackedFeedBottomDistance == null) {
      return setMobileKeyboardTrackedFeedBottomDistance(snapshot);
    }
    return mobileKeyboardTrackedFeedBottomDistance;
  }

  function isMobileKeyboardViewportCompressed(viewportBottom) {
    const currentBottom = Number(viewportBottom || 0);
    const baseBottom = Number(mobileKeyboardViewportBaseBottom || 0);
    if (!Number.isFinite(currentBottom) || currentBottom <= 0) return false;
    if (!Number.isFinite(baseBottom) || baseBottom <= 0) return false;
    return currentBottom < (baseBottom - 6);
  }

  function setAndroidKeyboardViewportVisualShift(valuePx) {
    const raw = Number(valuePx || 0);
    const next = Number.isFinite(raw) && Math.abs(raw) >= 1 ? Math.round(raw) : 0;
    if (mobileKeyboardViewportVisualShift === next) return next;
    mobileKeyboardViewportVisualShift = next;
    overlay.style.setProperty("--shop-chat-android-viewport-shift", String(next) + "px");
    return next;
  }

  function computeAndroidKeyboardViewportVisualShift(viewportBottom) {
    if (!isAndroidMobileBrowser()) return 0;
    if (!overlay.classList.contains("is-open") || !modalBody) return 0;
    const currentBottom = Number(viewportBottom || 0);
    if (!Number.isFinite(currentBottom) || currentBottom <= 0) return 0;

    const bodyRect = modalBody.getBoundingClientRect();
    const bodyBottom = Number(bodyRect && bodyRect.bottom || 0);
    if (!Number.isFinite(bodyBottom) || bodyBottom <= 0) return 0;

    const baseBottom = Number(mobileKeyboardViewportBaseBottom || 0);
    const maxCompensation = Number.isFinite(baseBottom) && baseBottom > 0
      ? Math.max(0, Math.abs(baseBottom - currentBottom))
      : Number.POSITIVE_INFINITY;
    const desiredShift = currentBottom - bodyBottom;
    const limitedShift = Number.isFinite(maxCompensation)
      ? Math.max(-maxCompensation, Math.min(maxCompensation, desiredShift))
      : desiredShift;

    if (
      !hasFocusedChatTextInput()
      && !isMobileKeyboardViewportCompressed(currentBottom)
      && Math.abs(limitedShift) < 1
    ) {
      return 0;
    }
    return limitedShift;
  }

  function setMobileKeyboardInset(valuePx, options) {
    const opts = options || {};
    const raw = Number(valuePx || 0);
    const rounded = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
    const zeroThreshold = isIOSMobileBrowser() ? 2 : 8;
    const next = rounded < zeroThreshold ? 0 : rounded;
    const prev = Number(overlay.dataset.keyboardInset || 0);
    const forceFeedBottomSync = opts.forceFeedBottomSync === true;
    const viewportBottom = Number(opts.viewportBottom || 0);
    const currentFeedBottomDistance = getFeedBottomDistanceSnapshot();
    const trackedFeedBottomDistance = Number(mobileKeyboardTrackedFeedBottomDistance);
    const shouldUseTrackedFeedBottomDistance = isAndroidMobileBrowser() && (
      forceFeedBottomSync
      || prev > 0
      || next > 0
      || hasFocusedChatTextInput()
      || isMobileKeyboardViewportCompressed(viewportBottom)
    );
    const canSyncFeedBottomDistance = !isFeedEdgeSpringPositionControlled();
    const targetFeedBottomDistance = shouldUseTrackedFeedBottomDistance && Number.isFinite(trackedFeedBottomDistance)
      ? trackedFeedBottomDistance
      : currentFeedBottomDistance;
    if (next <= 0 && !hasFocusedChatTextInput()) {
      const currentViewportBottom = Number.isFinite(viewportBottom) && viewportBottom > 0
        ? viewportBottom
        : getCurrentMobileViewportBottom();
      if (
        !mobileKeyboardViewportBaseBottom
        || currentViewportBottom >= (Number(mobileKeyboardViewportBaseBottom || 0) - 6)
      ) {
        captureMobileKeyboardViewportBaseBottom({ force: true });
      }
    }
    if (prev === next && !forceFeedBottomSync) {
      scheduleScrollDownComposerExtraOffsetSync();
      return;
    }
    if (prev !== next) {
      overlay.dataset.keyboardInset = String(next);
      overlay.style.setProperty("--shop-chat-mobile-keyboard-inset", String(next) + "px");
      overlay.classList.toggle("is-mobile-keyboard-open", next > 0);
    }
    scheduleScrollDownComposerExtraOffsetSync();
    if (canSyncFeedBottomDistance && targetFeedBottomDistance != null) {
      applyFeedBottomDistanceSnapshot(targetFeedBottomDistance);
      requestAnimationFrame(function () {
        applyFeedBottomDistanceSnapshot(targetFeedBottomDistance);
      });
    }
    if (isAndroidMobileBrowser()) {
      if (canSyncFeedBottomDistance && targetFeedBottomDistance != null && (
        next > 0
        || forceFeedBottomSync
        || hasFocusedChatTextInput()
        || isMobileKeyboardViewportCompressed(viewportBottom)
      )) {
        setMobileKeyboardTrackedFeedBottomDistance(targetFeedBottomDistance);
      } else if (canSyncFeedBottomDistance && !hasFocusedChatTextInput()) {
        setMobileKeyboardTrackedFeedBottomDistance(currentFeedBottomDistance);
      }
    }
  }

  function hasFocusedChatTextInput() {
    const active = document.activeElement;
    return active === input || active === attachPreviewCaption;
  }

  function computeMobileKeyboardInset() {
    if (!overlay.classList.contains("is-open")) return 0;
    if (!shouldUseNativeMobileEmojiKeyboard()) return 0;
    if (!hasFocusedChatTextInput()) return 0;
    captureMobileKeyboardViewportBaseBottom();
    const viewport = window.visualViewport;
    if (!viewport) return 0;
    const viewportOffsetTop = Number(viewport.offsetTop || 0);
    const viewportHeight = Number(viewport.height || 0);
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0;
    if (!Number.isFinite(viewportOffsetTop) || viewportOffsetTop < 0) return 0;
    const viewportBottom = viewportOffsetTop + viewportHeight;
    const keyboardAnchor = modal || modalBody || overlay;
    const anchorRect = keyboardAnchor ? keyboardAnchor.getBoundingClientRect() : null;
    const anchorBottom = Number(anchorRect && anchorRect.bottom || 0);
    const overlap = anchorBottom - viewportBottom;
    const needsFallbackInset = !Number.isFinite(anchorBottom) || anchorBottom <= 0;
    const fallbackInset = !isAndroidMobileBrowser() && needsFallbackInset && mobileKeyboardViewportBaseBottom > 0
      ? Math.max(0, mobileKeyboardViewportBaseBottom - viewportBottom)
      : 0;
    const nextInset = Math.max(
      0,
      Number.isFinite(overlap) ? overlap : 0,
      fallbackInset
    );
    return nextInset;
  }

  function syncMobileKeyboardInsetNow() {
    const viewportBottom = getCurrentMobileViewportBottom();
    const prevViewportBottom = mobileKeyboardLastViewportBottom || viewportBottom;
    mobileKeyboardLastViewportBottom = viewportBottom;
    const viewportChanged = Math.abs(viewportBottom - prevViewportBottom) >= 1;
    syncIosOverlayViewportShift();
    syncIosKeyboardSheetLock({
      viewportHeight: getIosSheetViewportHeight(),
    });
    const forceFeedBottomSync = viewportChanged && (
      hasFocusedChatTextInput()
      || isMobileKeyboardViewportCompressed(prevViewportBottom)
      || isMobileKeyboardViewportCompressed(viewportBottom)
    );
    setMobileKeyboardInset(computeMobileKeyboardInset(), {
      forceFeedBottomSync: forceFeedBottomSync,
      viewportBottom: viewportBottom,
    });
    setAndroidKeyboardViewportVisualShift(computeAndroidKeyboardViewportVisualShift(viewportBottom));
    // Continuous body relock during keyboard viewport sync causes visible jitter on iOS.
    // Keep the relock only for Android where viewport motion compensation needs it.
    if (chatBodyScrollLockState && isAndroidMobileBrowser()) {
      restoreLockedPageScrollForChat();
    }
    if (isIOSMobileBrowser()) {
      requestAnimationFrame(syncIosOverlayViewportShift);
    }
  }

  function stopAndroidKeyboardViewportMotionSync() {
    if (mobileKeyboardViewportMotionRaf) {
      cancelAnimationFrame(mobileKeyboardViewportMotionRaf);
      mobileKeyboardViewportMotionRaf = 0;
    }
    mobileKeyboardViewportMotionUntil = 0;
    mobileKeyboardViewportMotionLastBottom = 0;
    setAndroidKeyboardViewportVisualShift(0);
  }

  // Reused on iOS as a high-frequency viewport sampler so keyboard motion stays fluid.
  function scheduleAndroidKeyboardViewportMotionSync(durationMs) {
    if (!isAndroidMobileBrowser() && !isIOSMobileBrowser()) return;
    if (!overlay.classList.contains("is-open")) return;
    const now = typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
    const duration = Math.max(160, Number(durationMs || 0) || 0);
    mobileKeyboardViewportMotionUntil = Math.max(mobileKeyboardViewportMotionUntil, now + duration);
    if (mobileKeyboardViewportMotionRaf) return;

    const step = function () {
      mobileKeyboardViewportMotionRaf = 0;
      if (!overlay.classList.contains("is-open")) {
        stopAndroidKeyboardViewportMotionSync();
        return;
      }

      syncMobileKeyboardInsetNow();

      const currentBottom = getCurrentMobileViewportBottom();
      const prevBottom = mobileKeyboardViewportMotionLastBottom || currentBottom;
      mobileKeyboardViewportMotionLastBottom = currentBottom;
      const viewportChanged = Math.abs(currentBottom - prevBottom) >= 1;
      const currentNow = typeof performance !== "undefined" && typeof performance.now === "function"
        ? performance.now()
        : Date.now();

      if (viewportChanged) {
        mobileKeyboardViewportMotionUntil = Math.max(mobileKeyboardViewportMotionUntil, currentNow + 140);
      }

      if (
        hasFocusedChatTextInput()
        || isMobileKeyboardViewportCompressed(currentBottom)
        || currentNow < mobileKeyboardViewportMotionUntil
      ) {
        mobileKeyboardViewportMotionRaf = requestAnimationFrame(step);
        return;
      }

      mobileKeyboardViewportMotionUntil = 0;
      mobileKeyboardViewportMotionLastBottom = 0;
    };

    mobileKeyboardViewportMotionRaf = requestAnimationFrame(step);
  }

  function handleMobileKeyboardViewportSyncEvent() {
    if (isIOSMobileBrowser()) {
      syncMobileKeyboardInsetNow();
    }
    scheduleMobileKeyboardInsetSync();
    if (!isIOSMobileBrowser() || shouldRunLockedPageScrollRepair()) {
      scheduleLockedPageScrollRepair();
    }
    scheduleAndroidKeyboardViewportMotionSync(
      isIOSMobileBrowser()
        ? IOS_CHAT_KEYBOARD_MOTION_SYNC_BURST_MS
        : 260
    );
  }

  function scheduleMobileKeyboardInsetSync() {
    if (mobileKeyboardInsetSyncRaf) return;
    mobileKeyboardInsetSyncRaf = requestAnimationFrame(function () {
      mobileKeyboardInsetSyncRaf = 0;
      syncMobileKeyboardInsetNow();
    });
  }

  function scheduleMobileKeyboardInsetSyncBurst() {
    scheduleMobileKeyboardInsetSync();
    scheduleLockedPageScrollRepair();
    if (isAndroidMobileBrowser()) {
      scheduleAndroidKeyboardViewportMotionSync(520);
      window.setTimeout(scheduleMobileKeyboardInsetSync, 40);
      window.setTimeout(scheduleMobileKeyboardInsetSync, 120);
      window.setTimeout(scheduleMobileKeyboardInsetSync, 260);
      window.setTimeout(scheduleMobileKeyboardInsetSync, 420);
      return;
    }
    if (isIOSMobileBrowser()) {
      syncMobileKeyboardInsetNow();
      scheduleAndroidKeyboardViewportMotionSync(IOS_CHAT_KEYBOARD_MOTION_SYNC_BURST_MS);
      IOS_CHAT_KEYBOARD_SCROLL_REPAIR_DELAYS_MS.forEach(function (delayMs) {
        window.setTimeout(scheduleLockedPageScrollRepair, delayMs);
      });
      IOS_CHAT_KEYBOARD_SYNC_BURST_DELAYS_MS.forEach(function (delayMs) {
        window.setTimeout(scheduleMobileKeyboardInsetSync, delayMs);
      });
      return;
    }
    window.setTimeout(scheduleLockedPageScrollRepair, 40);
    window.setTimeout(scheduleLockedPageScrollRepair, 120);
    window.setTimeout(scheduleLockedPageScrollRepair, 260);
    window.setTimeout(scheduleLockedPageScrollRepair, 420);
    window.setTimeout(scheduleMobileKeyboardInsetSync, 60);
    window.setTimeout(scheduleMobileKeyboardInsetSync, 180);
    window.setTimeout(scheduleMobileKeyboardInsetSync, 320);
  }

  function scheduleAndroidFocusedComposerLift() {
    if (!overlay.classList.contains("is-open")) return;
    if (isAndroidMobileBrowser()) {
      rememberMobileKeyboardTrackedFeedBottomDistance({ force: true });
      scheduleAndroidKeyboardViewportMotionSync(720);
      return;
    }
    if (isIOSMobileBrowser()) {
      scheduleAndroidKeyboardViewportMotionSync(IOS_CHAT_KEYBOARD_FOCUSED_LIFT_SYNC_MS);
      scheduleMobileKeyboardInsetSync();
    }
  }

  function handleChatTextInputFocus() {
    if (!overlay.classList.contains("is-open")) return;
    mobileKeyboardFocusSessionActive = isIOSMobileBrowser();
    armLockedPageScrollRepair(900);
    restoreLockedPageScrollForChat();
    captureMobileKeyboardViewportBaseBottom({ force: true });
    rememberMobileKeyboardTrackedFeedBottomDistance({ force: true });
    scheduleMobileKeyboardInsetSyncBurst();
    scheduleLockedPageScrollRepair();
    scheduleAndroidFocusedComposerLift();
  }

  function handleChatTextInputBlur() {
    disarmLockedPageScrollRepair();
    scheduleMobileKeyboardInsetSyncBurst();
    window.setTimeout(function () {
      if (hasFocusedChatTextInput()) return;
      mobileKeyboardFocusSessionActive = false;
      scheduleMobileKeyboardInsetSync();
    }, 40);
  }

  function bindMobileKeyboardViewportSync() {
    if (mobileKeyboardViewportSyncBound) return;
    mobileKeyboardViewportSyncBound = true;
    const viewport = window.visualViewport;
    if (viewport) {
      viewport.addEventListener("resize", handleMobileKeyboardViewportSyncEvent);
      viewport.addEventListener("scroll", handleMobileKeyboardViewportSyncEvent);
    }
    window.addEventListener("orientationchange", handleMobileKeyboardViewportSyncEvent);
    window.addEventListener("scroll", handleLockedPageScrollRepairEvent, { passive: true });
  }

  function unbindMobileKeyboardViewportSync() {
    if (!mobileKeyboardViewportSyncBound) return;
    mobileKeyboardViewportSyncBound = false;
    const viewport = window.visualViewport;
    if (viewport) {
      viewport.removeEventListener("resize", handleMobileKeyboardViewportSyncEvent);
      viewport.removeEventListener("scroll", handleMobileKeyboardViewportSyncEvent);
    }
    window.removeEventListener("orientationchange", handleMobileKeyboardViewportSyncEvent);
    window.removeEventListener("scroll", handleLockedPageScrollRepairEvent);
    if (mobileKeyboardInsetSyncRaf) {
      cancelAnimationFrame(mobileKeyboardInsetSyncRaf);
      mobileKeyboardInsetSyncRaf = 0;
    }
    if (mobilePageScrollRepairRaf) {
      cancelAnimationFrame(mobilePageScrollRepairRaf);
      mobilePageScrollRepairRaf = 0;
    }
    disarmLockedPageScrollRepair();
    stopAndroidKeyboardViewportMotionSync();
    if (scrollDownComposerOffsetRaf) {
      cancelAnimationFrame(scrollDownComposerOffsetRaf);
      scrollDownComposerOffsetRaf = 0;
    }
    mobileKeyboardViewportBaseBottom = 0;
    mobileKeyboardLastViewportBottom = 0;
    mobileKeyboardViewportVisualShift = 0;
    mobileKeyboardTrackedFeedBottomDistance = null;
    mobileKeyboardFocusSessionActive = false;
    setMobileFooterOverlayHeight(0);
    setMobileThreadBottomInset(0);
    setScrollDownComposerExtraOffset(0);
    setMobileKeyboardInset(0);
    clearIosKeyboardSheetLock();
    clearIosOverlayViewportShift();
  }

  function ensureTopVisibleEntryNotClipped() {
    if (!feed || !thread || !isMobileChatViewport()) return;
    const feedRect = feed.getBoundingClientRect();
    const topEdge = feedRect.top + 1;
    const children = Array.from(thread.children || []);
    if (!children.length) return;

    const currentTop = Math.max(0, Number(feed.scrollTop || 0));
    if (currentTop <= 56) {
      const firstRect = children[0].getBoundingClientRect();
      const firstItemClipped = firstRect.top < (topEdge - 1) || firstRect.bottom <= (topEdge + 1);
      if (firstItemClipped) {
        feed.scrollTop = 0;
        updateScrollDownButton();
        return;
      }
    }

    const firstVisible = children.find(function (node) {
      const rect = node.getBoundingClientRect();
      return rect.bottom > topEdge + 1;
    });
    if (!firstVisible) return;

    const rect = firstVisible.getBoundingClientRect();
    const clippedBy = topEdge - rect.top;
    if (clippedBy > 1) {
      feed.scrollTop = Math.max(0, feed.scrollTop - Math.ceil(clippedBy));
      updateScrollDownButton();
    }
  }

  function stopFeedSmoothScroll() {
    if (!feedScrollRaf) return;
    cancelAnimationFrame(feedScrollRaf);
    feedScrollRaf = 0;
  }

  function scrollToBottom(smooth, fixTopClip, bottomGapPx) {
    releaseFeedEdgeSpring({ immediate: true });
    const gapValue = Number(bottomGapPx);
    const gap = Number.isFinite(gapValue) && gapValue > 0 ? gapValue : 0;
    const target = Math.max(0, feed.scrollHeight - feed.clientHeight - gap);
    const shouldFixTopClip = fixTopClip === true;

    if (!smooth) {
      stopFeedSmoothScroll();
      feed.scrollTop = target;
      clearPendingFeedNewCount();
      saveFeedScrollPosition();
      updateScrollDownButton();
      if (shouldFixTopClip) {
        requestAnimationFrame(function () {
          ensureTopVisibleEntryNotClipped();
        });
      }
      return;
    }

    const startTop = feed.scrollTop;
    const delta = target - startTop;
    if (Math.abs(delta) < 1) {
      if (shouldFixTopClip) {
        requestAnimationFrame(function () {
          ensureTopVisibleEntryNotClipped();
        });
      }
      return;
    }

    stopFeedSmoothScroll();
    const startedAt = typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();

    const step = function (now) {
      const current = typeof now === "number" ? now : Date.now();
      const progress = Math.min(1, (current - startedAt) / CHAT_AUTOSCROLL_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      feed.scrollTop = startTop + (delta * eased);
      if (progress < 1) {
        feedScrollRaf = requestAnimationFrame(step);
        return;
      }
      feedScrollRaf = 0;
      feed.scrollTop = target;
      clearPendingFeedNewCount();
      saveFeedScrollPosition();
      updateScrollDownButton();
      if (shouldFixTopClip) {
        requestAnimationFrame(function () {
          ensureTopVisibleEntryNotClipped();
        });
      }
    };

    feedScrollRaf = requestAnimationFrame(step);
  }

  function updateScrollDownButton() {
    const hiddenDistance = feed.scrollHeight - feed.clientHeight - feed.scrollTop;
    const badgeCount = getFeedScrollDownBadgeCount(liveEntries);
    const hasPending = badgeCount > 0;
    const shouldShow = hasPending || hiddenDistance >= CHAT_SCROLL_DOWN_SHOW_DISTANCE_PX;
    const wasHidden = scrollDownBtn.classList.contains("hidden");
    scrollDownBtn.classList.toggle("hidden", !shouldShow);
    if (shouldShow && wasHidden) {
      requestAnimationFrame(syncMobileScrollDownPosition);
    }

    const badge = ensureScrollDownBadge();
    if (!badge) return;
    if (!hasPending) {
      badge.textContent = "";
      badge.classList.add("hidden");
      return;
    }

    const nextText = badgeCount > 99 ? "99+" : String(badgeCount);
    if (badge.textContent !== nextText) {
      badge.textContent = nextText;
      animateCountBadgeTick(badge);
    }
    badge.classList.remove("hidden");
  }

  function pushLiveMessage(role, text, options) {
    const opts = options || {};
    const trimmed = normalizeComposerText(text);
    const attachment = isImageAttachment(opts.attachment) ? opts.attachment : null;
    const orderCards = cacheHotQuestionOrderPreviews(opts.orderCards);
    if (!trimmed && !attachment) return;
    const replyTo = opts.replyTo && opts.replyTo.id
      ? {
          id: String(opts.replyTo.id),
          ...(opts.replyTo.story?{story:opts.replyTo.story}:{}),
          sender: String(opts.replyTo.sender || ""),
          text: String(opts.replyTo.text || ""),
        }
      : null;

    messageSeq += 1;
    const createdAt = new Date().toISOString();
    const direction = getDirectionForRole(role);
    const status = role === "user" ? "sent" : "";
    const messageId = String(
      opts.messageId || (Date.now() + "-" + messageSeq + "-" + Math.random().toString(36).slice(2, 7))
    );
    const message = {
      id: messageId,
      type: "message",
      role: role,
      day: formatDayLabelFromIso(createdAt),
      time: formatTimeFromIso(createdAt),
      text: trimmed,
      attachment: attachment,
      author: String(
        opts.author || (role === "agent" ? resolveAgentAuthorNameByMessageId(messageId) : "")
      ),
      replyTo: replyTo,
      reaction: "",
      reactions: { in: "", out: "" },
      deliveryStatus: status,
      createdAt: createdAt,
      read: role === "user" ? false : true,
      deliveredAt: "",
      readAt: "",
      orderCards: orderCards,
      _sharedDirection: direction,
      _localAuto:!isAdminClientChatMode && chatIdentity?.isVisitor && !chatIdentity.sessionStarted && role==='agent',
    };
    if (role === "user" && !message._localAuto) {
      markLocalOutgoingEntryRemotePending(message, true);
      protectLocalOutgoingEntry(message);
    }

    liveEntries.push(message);
    markSharedThreadMutated();

    renderThread();
    scrollToBottom(false);
    if (attachment) {
      scheduleMessageAttachmentBottomPin(message.id, { bottomDistance: 0 });
    }
    if (opts.persistRemote !== false && !message._localAuto) {
      enqueueSharedMutation(function () {
        return remoteCreateSharedMessage(message);
      });
    }

    if (role === "user") {
      scheduleOutgoingDeliveryProgress(message.id);
    }
    return message.id;
  }

  function updateMessageAttachmentById(messageId, attachment, options) {
    const id = String(messageId || "").trim();
    const entry = findMessageEntry(id);
    if (!entry || entry.type !== "message") return false;
    const nextAttachment = isImageAttachment(attachment) ? attachment : null;
    const prevAttachment = isImageAttachment(entry.attachment) ? entry.attachment : null;
    const sameSrc = String(getAttachmentImageSrc(prevAttachment) || "") === String(getAttachmentImageSrc(nextAttachment) || "");
    if (sameSrc) return true;

    entry.attachment = nextAttachment;
    markSharedThreadMutated();
    protectLocalOutgoingEntry(entry);

    const opts = options || {};
    const prevTop = feed.scrollTop;
    const wasNearBottom = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 40;
    const shouldKeepBottom = wasNearBottom || opts.keepBottom === true;
    const patchedInPlace = patchRenderedMessageAttachment(entry);
    if (!patchedInPlace) {
      renderThread();
    }
    if (shouldKeepBottom) {
      scrollToBottom(false);
      scheduleMessageAttachmentBottomPin(id, { bottomDistance: 0 });
    } else if (!patchedInPlace) {
      feed.scrollTop = prevTop;
      updateScrollDownButton();
    } else {
      updateScrollDownButton();
    }
    return true;
  }

  function normalizeHotQuestionKey(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/\u0451/g, "\u0435")
      .replace(/[!?.,;:()[\]{}"'`~]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function hasHotQuestionAlias(aliasSet, normalizedText, options) {
    const text = String(normalizedText || "");
    if (!text) return false;
    const aliases = aliasSet instanceof Set ? Array.from(aliasSet) : [];
    const opts = options || {};
    const useIncludes = opts.includes === true;
    for (let idx = 0; idx < aliases.length; idx += 1) {
      const alias = String(aliases[idx] || "");
      if (!alias) continue;
      if (useIncludes) {
        if (text.includes(alias)) return true;
      } else if (text === alias) {
        return true;
      }
    }
    return false;
  }

  function isWhereIsOrderHotQuestion(normalizedText) {
    return hasHotQuestionAlias(hotQuestionAliases.order, normalizedText, { includes: true });
  }

  function formatHotQuestionOrderNumber(order) {
    const source = order && typeof order === "object" ? order : {};
    const orderId = toPositiveOrderId(source.id || source.orderId || source.order_id);
    if (orderId) return "#" + String(orderId);
    const publicId = String(source.public_id || "").trim();
    if (publicId) return "#" + publicId;
    return "#";
  }

  function formatHotQuestionOrderAmount(order) {
    const amount = Number(order && order.total_price);
    if (!Number.isFinite(amount) || amount <= 0) return "";
    return amount.toLocaleString("ru-RU") + " \u20bd";
  }

  function formatHotQuestionOrderLine(order) {
    const source = order && typeof order === "object" ? order : {};
    const numberLabel = formatHotQuestionOrderNumber(source);
    const statusLabel = String(source.status_title || HOT_QUESTION_ORDER_STATUS_UNKNOWN).trim();
    const amountLabel = formatHotQuestionOrderAmount(source);
    const parts = [numberLabel, statusLabel];
    if (amountLabel) parts.push(amountLabel);
    return "\u2022 " + parts.join(" - ");
  }

  function toPositiveOrderId(rawValue) {
    const id = Number(rawValue || 0);
    if (!Number.isFinite(id) || id <= 0) return 0;
    return Math.trunc(id);
  }

  function formatHotQuestionOrderDateShort(isoValue) {
    const date = new Date(String(isoValue || ""));
    if (Number.isNaN(date.getTime())) return "\u2014";
    return date.toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function formatHotQuestionOrderDateLong(isoValue) {
    const date = new Date(String(isoValue || ""));
    if (Number.isNaN(date.getTime())) return "\u2014";
    return date.toLocaleString("ru-RU", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function collectHotQuestionOrderPreviewPhotos(items, maxPhotos) {
    const result = [];
    const limit = Math.max(1, Math.min(8, Number(maxPhotos || HOT_QUESTION_ORDER_CARD_PHOTOS_MAX)));

    const pushPhoto = function (rawPhoto) {
      if (result.length >= limit) return;
      const src = String(rawPhoto || "").trim();
      if (!src) return;
      result.push(src);
    };

    (Array.isArray(items) ? items : []).forEach(function (item) {
      if (result.length >= limit) return;
      const source = item && typeof item === "object" ? item : {};
      const photos = Array.isArray(source.photos) ? source.photos : [];
      if (photos.length) {
        pushPhoto(photos[0]);
        return;
      }
      pushPhoto(source.photo || source.product_photo || "");
    });

    return result;
  }

  function mapHotQuestionOrderPreview(rawOrder) {
    const source = rawOrder && typeof rawOrder === "object" ? rawOrder : {};
    const id = toPositiveOrderId(source.id);
    if (!id) return null;
    const items = Array.isArray(source.items)
      ? source.items
      : (Array.isArray(source.orderItems) ? source.orderItems : []);
    const itemPhotos = collectHotQuestionOrderPreviewPhotos(items, HOT_QUESTION_ORDER_CARD_PHOTOS_MAX);
    const directPhotos = Array.isArray(source.photos)
      ? source.photos
        .map(function (photo) { return String(photo || "").trim(); })
        .filter(Boolean)
        .slice(0, HOT_QUESTION_ORDER_CARD_PHOTOS_MAX)
      : [];
    const preview = {
      id: id,
      privacy_restricted: source.privacy_restricted === true,
      publicId: String(source.public_id || source.publicId || "").trim(),
      statusTitle: String(
        source.status_title || source.statusTitle || HOT_QUESTION_ORDER_STATUS_UNKNOWN
      ).trim() || HOT_QUESTION_ORDER_STATUS_UNKNOWN,
      totalPrice: Number(source.total_price ?? source.totalPrice ?? 0),
      createdAt: String(source.created_at || source.createdAt || ""),
      photos: itemPhotos.length ? itemPhotos : directPhotos,
      items: items,
      methodTitle: String(source.method_title || source.methodTitle || ""),
      timeOptionTitle: String(source.time_option_title || source.timeOptionTitle || ""),
      scheduledAt: String(source.scheduled_at || source.scheduledAt || ""),
      address: String(source.address || ""),
      cutleryQty: Number(source.cutlery_qty ?? source.cutleryQty ?? 0),
      comment: String(source.comment || ""),
    };
    return preview;
  }

  function cacheHotQuestionOrderPreview(rawOrder) {
    const preview = mapHotQuestionOrderPreview(rawOrder);
    if (!preview) return null;
    hotQuestionOrderCardsCache.set(preview.id, preview);
    return preview;
  }

  function cacheHotQuestionOrderPreviews(rawOrders) {
    if (!Array.isArray(rawOrders)) return [];
    const out = [];
    rawOrders.forEach(function (order) {
      const preview = cacheHotQuestionOrderPreview(order);
      if (preview) out.push(preview);
    });
    return out;
  }

  function extractHotQuestionOrderIdsFromText(value) {
    const text = String(value || "");
    if (!text) return [];
    const found = [];
    const seen = new Set();
    const pattern = /#\s*(\d{1,12})/g;
    let match = pattern.exec(text);
    while (match) {
      const id = toPositiveOrderId(match[1]);
      if (id && !seen.has(id)) {
        seen.add(id);
        found.push(id);
      }
      match = pattern.exec(text);
    }
    return found;
  }

  function resolveHotQuestionOrderCardIdsByMessageId(messageId) {
    const id = String(messageId || "");
    if (!id) return [];
    const match = id.match(HOT_QUESTION_ORDER_CARD_MESSAGE_RE);
    if (!match) return [];
    const raw = String(match[1] || "");
    if (!raw) return [];
    const seen = new Set();
    return raw
      .split("_")
      .map(function (part) { return toPositiveOrderId(part); })
      .filter(function (orderId) {
        if (!orderId || seen.has(orderId)) return false;
        seen.add(orderId);
        return true;
      });
  }

  function resolveHotQuestionOrderCardPreviews(entry) {
    const source = entry && typeof entry === "object" ? entry : {};
    const resolved = [];
    const seen = new Set();

    const references=isAdminClientChatMode ? cacheHotQuestionOrderPreviews(source.orderCards)
      : (Array.isArray(source.orderCards) ? source.orderCards : []).map(card => hotQuestionOrderCardsCache.get(toPositiveOrderId(card.id)) || {id:toPositiveOrderId(card.id)});
    references.forEach(function (preview) {
      const orderId = toPositiveOrderId(preview && preview.id);
      if (!orderId || seen.has(orderId)) return;
      seen.add(orderId);
      resolved.push({
        orderId: orderId,
        preview: preview,
      });
    });

    resolveHotQuestionOrderCardIdsByMessageId(source.id).forEach(function (orderId) {
      if (!orderId || seen.has(orderId)) return;
      seen.add(orderId);
      resolved.push({
        orderId: orderId,
        preview: hotQuestionOrderCardsCache.get(orderId) || null,
      });
    });

    if (resolved.length > 0) {
      extractHotQuestionOrderIdsFromText(source.text).forEach(function (id) {
        if (!id || seen.has(id)) return;
        seen.add(id);
        resolved.push({
          orderId: id,
          preview: hotQuestionOrderCardsCache.get(id) || null,
        });
      });
    }

    return resolved;
  }

  function getHotQuestionOrderLookupPhone() {
    const metaPhone = normalizePhoneForHotQuestion(
      String(sharedThreadMeta && sharedThreadMeta.phone || "")
      || String(chatClientProfile && chatClientProfile.phone || "")
    );
    if (metaPhone) return metaPhone;
    for (let idx = liveEntries.length - 1; idx >= 0; idx -= 1) {
      const entry = liveEntries[idx];
      const phone = extractPhoneCandidateFromHotQuestionText(entry && entry.text);
      if (phone) return phone;
    }
    return "";
  }

  async function fetchHotQuestionOrderPreviewByPhone(orderId) {
    const safeOrderId = toPositiveOrderId(orderId);
    const phone = getHotQuestionOrderLookupPhone();
    if (!safeOrderId || !phone) return null;
    const qs = new URLSearchParams({
      phone: phone,
      limit: "200",
      _ts: String(Date.now()),
    });
    const json = await chatApiJson("/api/public/orders/by-phone?" + qs.toString());
    const rows = Array.isArray(json && json.data) ? json.data : [];
    const matched = rows.find(function (order) {
      return toPositiveOrderId(order && (order.id || order.order_id)) === safeOrderId;
    });
    return matched ? cacheHotQuestionOrderPreview(matched) : null;
  }

  async function fetchHotQuestionOrderPreviewById(orderId) {
    const safeOrderId = toPositiveOrderId(orderId);
    if (!safeOrderId) return null;
    if (isAdminClientChatMode) {
      const byPhone = await fetchHotQuestionOrderPreviewByPhone(safeOrderId).catch(function () {
        return null;
      });
      if (byPhone) return byPhone;
    }
    const json = await chatApiJson(
      "/api/public/me/orders/" + encodeURIComponent(String(safeOrderId)) + "?_ts=" + Date.now()
    );
    const order = json && json.data ? json.data : null;
    return mapHotQuestionOrderPreview(order);
  }

  async function ensureHotQuestionOrderCardPreview(orderId, refresh) {
    const safeOrderId = toPositiveOrderId(orderId);
    if (!safeOrderId) return null;
    if (!refresh && hotQuestionOrderCardsCache.has(safeOrderId)) {
      return hotQuestionOrderCardsCache.get(safeOrderId) || null;
    }
    if (hotQuestionOrderCardsFetchInFlight.has(safeOrderId)) {
      return hotQuestionOrderCardsFetchInFlight.get(safeOrderId);
    }
    const requestToken=getCustomerToken();
    const pending = fetchHotQuestionOrderPreviewById(safeOrderId)
      .then(function (preview) {
        if (requestToken!==getCustomerToken()) return null;
        hotQuestionOrderCardsCache.set(safeOrderId, preview || null);
        return preview || null;
      })
      .catch(function () {
        if(requestToken!==getCustomerToken()) return null;
        hotQuestionOrderCardsCache.set(safeOrderId, null);
        return null;
      })
      .finally(function () {
        if(hotQuestionOrderCardsFetchInFlight.get(safeOrderId)===pending) hotQuestionOrderCardsFetchInFlight.delete(safeOrderId);
      });
    hotQuestionOrderCardsFetchInFlight.set(safeOrderId, pending);
    return pending;
  }

  async function fetchActiveOrdersForHotQuestion() {
    const qs = new URLSearchParams({
      limit: "200",
      offset: "0",
      status_is_final: "0",
      _ts: String(Date.now()),
    });
    const json = await chatApiJson("/api/public/me/orders?" + qs.toString());
    const rows = Array.isArray(json && json.data) ? json.data : [];
    return rows;
  }

  async function fetchActiveOrdersByPhoneForHotQuestion(phone) {
    const normalizedPhone = normalizePhoneForHotQuestion(phone);
    if (!normalizedPhone) return [];
    const qs = new URLSearchParams({
      phone: normalizedPhone,
      limit: "200",
      _ts: String(Date.now()),
    });
    const json = await chatApiJson("/api/public/orders/by-phone?" + qs.toString());
    const rows = Array.isArray(json && json.data) ? json.data : [];
    return rows;
  }

  function normalizePhoneForHotQuestion(value) {
    const digits = String(value || "").replace(/\D+/g, "");
    if (!digits) return "";
    if (digits.length === 11 && (digits[0] === "7" || digits[0] === "8")) {
      return "7" + digits.slice(1);
    }
    if (digits.length === 10) {
      return "7" + digits;
    }
    if (digits.length > 11) {
      const tail11 = digits.slice(-11);
      if (/^[78]\d{10}$/.test(tail11)) return "7" + tail11.slice(1);
      const tail10 = digits.slice(-10);
      if (/^\d{10}$/.test(tail10)) return "7" + tail10;
    }
    return digits.length >= 10 ? digits : "";
  }

  function extractPhoneCandidateFromHotQuestionText(value) {
    const source = String(value || "");
    if (!source) return "";
    const matches = source.match(HOT_QUESTION_PHONE_PATTERN) || [];
    for (let idx = 0; idx < matches.length; idx += 1) {
      const normalized = normalizePhoneForHotQuestion(matches[idx]);
      if (normalized) return normalized;
    }
    return normalizePhoneForHotQuestion(source);
  }

  function buildWhereIsOrderGuestReply() {
    return HOT_QUESTION_GUEST_PHONE_REPLY;
  }

  function buildWhereIsOrderReplyFromOrders(activeOrders) {
    if (!Array.isArray(activeOrders) || activeOrders.length === 0) {
      return getGenderedAssistantText(
        HOT_QUESTION_NO_ACTIVE_ORDERS_REPLY,
        HOT_QUESTION_NO_ACTIVE_ORDERS_REPLY_FEMALE
      );
    }
    return getGenderedAssistantText(
      HOT_QUESTION_ORDER_LIST_PREFIX,
      HOT_QUESTION_ORDER_LIST_PREFIX_FEMALE
    );
  }

  function buildWhereIsOrderReplyPayloadFromOrders(activeOrders) {
    const safeOrders = Array.isArray(activeOrders) ? activeOrders : [];
    const orderCards = cacheHotQuestionOrderPreviews(safeOrders);
    return {
      text: buildWhereIsOrderReplyFromOrders(safeOrders),
      orderCards: orderCards,
    };
  }

  async function buildWhereIsOrderAutoReplyPayload(options) {
    const opts = options && typeof options === "object" ? options : {};
    const phoneCandidate = normalizePhoneForHotQuestion(opts.phone);
    try {
      const token = getCustomerToken();
      if (token.startsWith("g_")) {
        const activeOrders = await fetchActiveOrdersForHotQuestion();
        clearPendingOrderPhoneLookup(getActiveChatClientId());
        return buildWhereIsOrderReplyPayloadFromOrders(activeOrders);
      }
      if (phoneCandidate) {
        const byPhoneOrders = await fetchActiveOrdersByPhoneForHotQuestion(phoneCandidate);
        return buildWhereIsOrderReplyPayloadFromOrders(byPhoneOrders);
      }

      if (!token) {
        return {
          text: buildWhereIsOrderGuestReply(),
          orderCards: [],
        };
      }

      const activeOrders = await fetchActiveOrdersForHotQuestion();
      clearPendingOrderPhoneLookup(getActiveChatClientId());
      return buildWhereIsOrderReplyPayloadFromOrders(activeOrders);
    } catch (err) {
      const errText = String(err && err.message || "").toUpperCase();
      if (errText.includes("UNAUTHORIZED")) {
        return {
          text: buildWhereIsOrderGuestReply(),
          orderCards: [],
        };
      }
      return {
        text: "\u0421\u0435\u0439\u0447\u0430\u0441 \u043d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c " +
          "\u043f\u043e\u043b\u0443\u0447\u0438\u0442\u044c \u0441\u0442\u0430\u0442\u0443\u0441 \u0437\u0430\u043a\u0430\u0437\u0430. " +
          "\u041f\u043e\u043f\u0440\u043e\u0431\u0443\u0439\u0442\u0435 \u0435\u0449\u0435 \u0440\u0430\u0437 \u0447\u0443\u0442\u044c \u043f\u043e\u0437\u0436\u0435.",
        orderCards: [],
      };
    }
  }

  async function buildWhereIsOrderAutoReplyText(options) {
    const payload = await buildWhereIsOrderAutoReplyPayload(options);
    return String(payload && payload.text || "");
  }

  function pushAssistantAutoReply(activeClientId, text, idSuffix, options) {
    const opts = options && typeof options === "object" ? options : {};
    const readyText = String(text || "").trim();
    if (!readyText) return;
    if (String(getActiveChatClientId() || "") !== String(activeClientId || "")) return;
    let suffix = String(idSuffix || "msg");
    const orderIds = [];
    const seen = new Set();
    (Array.isArray(opts.orderCards) ? opts.orderCards : []).forEach(function (card) {
      const orderId = toPositiveOrderId(card && card.id);
      if (!orderId || seen.has(orderId)) return;
      seen.add(orderId);
      orderIds.push(orderId);
      cacheHotQuestionOrderPreview(card);
    });
    if (orderIds.length) {
      suffix += "-o" + orderIds.join("_");
    }
    pushLiveMessage(isAdminClientChatMode ? "user" : "agent", readyText, {
      messageId: makeAssistantMessageId(suffix),
      author: String(chatRuntimeSettings.assistantName || DEFAULT_CHAT_ASSISTANT_NAME),
      orderCards: opts.orderCards,
    });
  }

  function findMatchedCustomQuickQuestionConfig(normalizedText) {
    const key = String(normalizedText || "");
    if (!key) return null;
    const configList = Array.isArray(chatRuntimeSettings.quickQuestionsConfig)
      ? chatRuntimeSettings.quickQuestionsConfig
      : [];
    for (let idx = 0; idx < configList.length; idx += 1) {
      const item = configList[idx];
      if (!item || item.enabled === false) continue;
      const id = String(item.id || "").toLowerCase();
      const type = String(item.type || "").toLowerCase();
      if (id === CHAT_QUICK_ORDER_ID || type === "order") continue;
      const questionKey = normalizeHotQuestionKey(item.question);
      if (!questionKey) continue;
      if (key === questionKey || key.includes(questionKey)) return item;
    }
    return null;
  }

  function resolveConfiguredQuickQuestionReply(normalizedText) {
    const matched = findMatchedCustomQuickQuestionConfig(normalizedText);
    if (!matched) return null;
    const answer = normalizeChatQuickQuestionAnswer(matched.answer || "");
    if (!answer) return null;
    return {
      id: String(matched.id || ""),
      text: answer,
    };
  }

  function emulateAssistantTypingBeforeReply(activeClientId, callback) {
    if (assistantHotReplyTimer) {
      window.clearTimeout(assistantHotReplyTimer);
      assistantHotReplyTimer = 0;
    }
    const replyDelayMs = Math.max(
      CHAT_ASSISTANT_QUICK_REPLY_DELAY_MIN_MS,
      Math.min(
        CHAT_ASSISTANT_QUICK_REPLY_DELAY_MAX_MS,
        Math.round(
          CHAT_ASSISTANT_QUICK_REPLY_DELAY_MIN_MS
          + (Math.random() * (CHAT_ASSISTANT_QUICK_REPLY_DELAY_MAX_MS - CHAT_ASSISTANT_QUICK_REPLY_DELAY_MIN_MS))
        )
      )
    );
    assistantHotReplyToken += 1;
    const token = assistantHotReplyToken;
    const startedAt = new Date();
    const updatedAt = startedAt.toISOString();
    const expiresAt = new Date(startedAt.getTime() + replyDelayMs + 200).toISOString();
    assistantTypingEmulationUntilMs = startedAt.getTime() + replyDelayMs + 220;
    applyPeerTypingState({
      active: true,
      text: getAssistantTypingLabel(),
      updatedAt: updatedAt,
      expiresAt: expiresAt,
    }, { source: "assistant-emulation" });
    assistantHotReplyTimer = window.setTimeout(function () {
      assistantHotReplyTimer = 0;
      if (token !== assistantHotReplyToken) return;
      assistantTypingEmulationUntilMs = 0;
      applyPeerTypingState({
        active: false,
        text: "",
        updatedAt: new Date().toISOString(),
        expiresAt: "",
      }, { source: "assistant-emulation" });
      if (String(getActiveChatClientId() || "") !== String(activeClientId || "")) return;
      callback();
    }, replyDelayMs);
  }

  function scheduleAssistantHotQuestionReply(userText, options) {
    const opts = options && typeof options === "object" ? options : {};
    const normalized = normalizeHotQuestionKey(userText);
    if (!normalized) return;

    const activeClientId = String(getActiveChatClientId() || "");
    if (!activeClientId) return;
    const userMessageId = String(opts.userMessageId || "").trim();
    const markAssistantAnsweredMessageRead = !!userMessageId;
    const orderQuickQuestionEnabled = isOrderQuickQuestionEnabled();

    const phoneCandidate = extractPhoneCandidateFromHotQuestionText(userText);
    const waitOrderPhoneLookup = isPendingOrderPhoneLookup(activeClientId);
    if (phoneCandidate && orderQuickQuestionEnabled && waitOrderPhoneLookup) {
      clearPendingOrderPhoneLookup(activeClientId);
      emulateAssistantTypingBeforeReply(activeClientId, function () {
        buildWhereIsOrderAutoReplyPayload({ phone: phoneCandidate })
          .then(function (payload) {
            if (markAssistantAnsweredMessageRead) {
              setMessageDeliveryStatus(userMessageId, "read");
            }
            pushAssistantAutoReply(
              activeClientId,
              String(payload && payload.text || ""),
              "phone-order",
              { orderCards: Array.isArray(payload && payload.orderCards) ? payload.orderCards : [] }
            );
          })
          .catch(function () {});
      });
      return;
    }

    if (orderQuickQuestionEnabled && isWhereIsOrderHotQuestion(normalized)) {
      setPendingOrderPhoneLookup(activeClientId);
      emulateAssistantTypingBeforeReply(activeClientId, function () {
        buildWhereIsOrderAutoReplyPayload()
          .then(function (payload) {
            const replyText = String(payload && payload.text || "");
            if (markAssistantAnsweredMessageRead) {
              setMessageDeliveryStatus(userMessageId, "read");
            }
            pushAssistantAutoReply(
              activeClientId,
              replyText,
              "where-order",
              { orderCards: Array.isArray(payload && payload.orderCards) ? payload.orderCards : [] }
            );
          })
          .catch(function () {});
      });
      return;
    }

    if (waitOrderPhoneLookup) {
      clearPendingOrderPhoneLookup(activeClientId);
    }

    const quickReply = (
      chatRuntimeSettings.quickQuestionsEnabled === false
    )
      ? null
      : resolveConfiguredQuickQuestionReply(normalized);
    if (quickReply && quickReply.text) {
      const suffixSource = String(quickReply.id || "custom");
      const suffixSafe = suffixSource.replace(/[^\w-]+/g, "").slice(0, 32) || "custom";
      clearPendingOrderPhoneLookup(activeClientId);
      emulateAssistantTypingBeforeReply(activeClientId, function () {
        if (markAssistantAnsweredMessageRead) {
          setMessageDeliveryStatus(userMessageId, "read");
        }
        pushAssistantAutoReply(activeClientId, quickReply.text, "quick-" + suffixSafe);
      });
      return;
    }
  }

  window.sendShopStoryReply=async ({text,messageId,story,onSent})=>{
    if(!chatRuntimeSettings.isEnabled)throw new Error('CHAT_UNAVAILABLE');
    await syncServerChatIdentity();
    if(!chatIdentity?.id || chatIdentity.token!==getCustomerToken())throw new Error('CHAT_IDENTITY_UNAVAILABLE');
    const identity=chatIdentity;
    let entry=findMessageEntry(messageId);
    if(!entry){
      const slideNumber=story.slides.findIndex(slide=>String(slide.id)===String(story.slideId))+1;
      pushLiveMessage('user',text,{messageId,persistRemote:false,replyTo:{id:'story:'+story.sourceType+':'+story.sourceId+':'+story.slideId,sender:'Ответ на историю',text:story.title+' · '+slideNumber,story}});
      entry=findMessageEntry(messageId);
    }
    if(!entry)throw new Error('CHAT_MESSAGE_UNAVAILABLE');
    await remoteCreateSharedMessage(entry);
    if(chatIdentity!==identity)throw new Error('CHAT_IDENTITY_CHANGED');
    await onSent?.();
    openCompanyChat();
  };

  function sendUserMessage(text, options) {
    if (!isAdminClientChatMode && (!chatIdentity?.id || chatIdentity.token !== getCustomerToken())) return false;
    const opts = options || {};
    const trimmed = normalizeComposerText(text);
    const attachment = isImageAttachment(opts.attachment) ? opts.attachment : null;

    if (editingMessageId) {
      const done = updateMessageTextById(editingMessageId, trimmed);
      if (!done) return false;
      cancelEditingMessage();
      clearPersistedComposerDraft(getActiveChatClientId());
      hideContextMenu();
      hideReactionBar();
      hideEmojiPopover();
      return true;
    }

    if (!trimmed && !attachment) return false;

    const replySnapshot = replyDraft && replyDraft.id
      ? {
          id: String(replyDraft.id),
          sender: String(replyDraft.sender || ""),
          text: String(replyDraft.text || ""),
        }
      : null;

    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    const userMessageId = pushLiveMessage("user", trimmed, { replyTo: replySnapshot, attachment: attachment });
    playOutgoingMessageSendTone();
    if (trimmed) {
      scheduleAssistantHotQuestionReply(trimmed, {
        quickQuestion: opts.quickQuestion === true,
        userMessageId: String(userMessageId || ""),
      });
    }
    stopLocalTypingSession({ flush: true });
    clearReplyDraft();
    if (opts.quickQuestion === true) {
      persistComposerDraft(getActiveChatClientId());
    } else {
      clearPersistedComposerDraft(getActiveChatClientId());
    }
    return true;
  }

  function getAttachPreviewTitle(count) {
    const total = Number(count) || 0;
    if (total <= 1) return "1 \u0444\u043e\u0442\u043e\u0433\u0440\u0430\u0444\u0438\u044f";
    if (total >= 2 && total <= 4) return String(total) + " \u0444\u043e\u0442\u043e\u0433\u0440\u0430\u0444\u0438\u0438";
    return String(total) + " \u0444\u043e\u0442\u043e\u0433\u0440\u0430\u0444\u0438\u0439";
  }

  function clearAttachPreviewObjectUrls() {
    if (!Array.isArray(attachPreviewObjectUrls) || !attachPreviewObjectUrls.length) return;
    attachPreviewObjectUrls.forEach(function (url) {
      try { URL.revokeObjectURL(String(url || "")); } catch {}
    });
    attachPreviewObjectUrls = [];
  }

  function closeAttachPreview(options) {
    const opts = options || {};
    if (!opts.afterAnimation && window.AppModal?.animateClose(attachPreviewOverlay.querySelector(".chat-attach-preview-card"), {
      backdrop: attachPreviewOverlay,
      onFinish: () => closeAttachPreview({ ...opts, afterAnimation: true }),
    })) return;
    const clearItems = opts.clearItems !== false;
    const focusComposer = opts.focusComposer !== false;
    const clearCaption = opts.clearCaption !== false;
    const clearPersistedDraft = opts.clearPersistedDraft !== false;

    attachPreviewOverlay.classList.add("hidden");
    attachPreviewOverlay.setAttribute("aria-hidden", "true");

    if (clearItems) {
      clearAttachPreviewObjectUrls();
      attachPreviewItems = [];
      attachPreviewActiveIndex = 0;
      attachPreviewSourceFiles = [];
      attachPreviewSending = false;
    }
    if (clearCaption) {
      attachPreviewCaption.value = "";
    }

    attachPreviewThumbs.innerHTML = "";
    attachPreviewThumbs.classList.add("hidden");
    attachPreviewSendBtn.disabled = false;
    if (emojiPopover.classList.contains("is-attach-preview")) hideEmojiPopover();
    attachInput.value = "";
    if (focusComposer && !input.disabled) focusChatTextField(input);
    if (clearItems && clearPersistedDraft) {
      clearPersistedAttachPreviewDraft().catch(function () {});
    }
  }

  function isMessageImageViewerOpen() {
    return !imageViewerOverlay.classList.contains("hidden");
  }

  function syncMessageImageViewerViewportMode() {
    if (!modal || !modal.classList) return;
    const useDesktopViewport = isMessageImageViewerOpen() && !isMobileChatViewport();
    modal.classList.toggle("is-image-viewer-open", useDesktopViewport);
  }

  function clearMessageImageViewerLayout() {
    imageViewerOverlay.style.removeProperty("--chat-image-viewer-max-width");
    imageViewerOverlay.style.removeProperty("--chat-image-viewer-max-height");
    imageViewerOverlay.style.removeProperty("--chat-image-viewer-target-width");
    imageViewerOverlay.style.removeProperty("--chat-image-viewer-target-height");
  }

  function updateMessageImageViewerLayout() {
    if (!isMessageImageViewerOpen()) return;
    if (!imageViewerOverlay || !imageViewerOverlay.isConnected) return;
    const naturalWidth = Number(imageViewerImage.naturalWidth || 0);
    const naturalHeight = Number(imageViewerImage.naturalHeight || 0);
    if (!Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight) || naturalWidth <= 0 || naturalHeight <= 0) return;

    const overlayRect = imageViewerOverlay.getBoundingClientRect();
    const overlayWidth = Number(overlayRect && overlayRect.width || 0);
    const overlayHeight = Number(overlayRect && overlayRect.height || 0);
    const viewportWidth = overlayWidth > 0
      ? overlayWidth
      : Math.max(
        Number(window.innerWidth || 0),
        Number(document.documentElement && document.documentElement.clientWidth || 0)
      );
    const viewportHeight = overlayHeight > 0
      ? overlayHeight
      : Math.max(
        Number(window.innerHeight || 0),
        Number(document.documentElement && document.documentElement.clientHeight || 0)
      );
    if (!viewportWidth || !viewportHeight) return;

    const compact = viewportWidth <= 640;
    const padding = compact ? 12 : 18;
    const closeButtonReserve = compact ? 18 : 24;
    const maxWidth = Math.max(220, viewportWidth - padding * 2);
    const maxHeight = Math.max(180, viewportHeight - padding * 2 - closeButtonReserve);
    const scale = Math.min(maxWidth / naturalWidth, maxHeight / naturalHeight, 1);
    const targetWidth = Math.max(160, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(120, Math.round(naturalHeight * scale));

    imageViewerOverlay.style.setProperty("--chat-image-viewer-max-width", maxWidth + "px");
    imageViewerOverlay.style.setProperty("--chat-image-viewer-max-height", maxHeight + "px");
    imageViewerOverlay.style.setProperty("--chat-image-viewer-target-width", targetWidth + "px");
    imageViewerOverlay.style.setProperty("--chat-image-viewer-target-height", targetHeight + "px");
  }

  function closeMessageImageViewer(immediate = false) {
    if (immediate !== true && window.AppModal?.animateClose(imageViewerCard, {
      backdrop: imageViewerOverlay,
      onFinish: () => closeMessageImageViewer(true),
    })) return;
    imageViewerOverlay.classList.add("hidden");
    imageViewerOverlay.setAttribute("aria-hidden", "true");
    imageViewerImage.removeAttribute("src");
    clearMessageImageViewerLayout();
    syncMessageImageViewerViewportMode();
  }

  function openMessageImageViewer(imageSrc, imageAlt) {
    const src = String(imageSrc || "").trim();
    if (!src) return false;
    clearMessageImageViewerLayout();
    imageViewerImage.src = src;
    imageViewerImage.alt = String(imageAlt || "Image preview");
    imageViewerOverlay.classList.remove("hidden");
    imageViewerOverlay.setAttribute("aria-hidden", "false");
    window.AppModal?.animateOpen(imageViewerCard, { backdrop: imageViewerOverlay });
    syncMessageImageViewerViewportMode();
    if (imageViewerImage.complete) {
      updateMessageImageViewerLayout();
    }
    return true;
  }

  function initMessageImageViewerModal() {
    if (imageViewerOverlay.dataset.bound === "1") return;
    imageViewerOverlay.dataset.bound = "1";

    imageViewerCloseBtn.addEventListener("click", function () {
      closeMessageImageViewer();
    });

    imageViewerOverlay.addEventListener("click", function (event) {
      if (event.target !== imageViewerOverlay) return;
      closeMessageImageViewer();
    });

    imageViewerImage.addEventListener("load", function () {
      updateMessageImageViewerLayout();
    });
  }

  function renderAttachPreview() {
    const list = Array.isArray(attachPreviewItems) ? attachPreviewItems : [];
    const total = list.length;
    if (!total) {
      closeAttachPreview({ focusComposer: false });
      return;
    }

    const index = Math.max(0, Math.min(Number(attachPreviewActiveIndex) || 0, total - 1));
    attachPreviewActiveIndex = index;
    const active = list[index] || null;

    attachPreviewTitle.textContent = getAttachPreviewTitle(total);
    if (active) {
      attachPreviewImage.src = getAttachmentImageSrc(active);
      attachPreviewImage.alt = String(active.name || "\u0418\u0437\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0438\u0435");
    }

    attachPreviewThumbs.innerHTML = "";
    if (total > 1) {
      attachPreviewThumbs.classList.remove("hidden");
      list.forEach(function (item, idx) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chat-attach-preview-thumb";
        if (idx === index) btn.classList.add("is-active");
        btn.setAttribute("data-chat-attach-preview-index", String(idx));

        const img = document.createElement("img");
        img.src = getAttachmentImageSrc(item);
        img.alt = String(item.name || ("\u0424\u043e\u0442\u043e " + String(idx + 1)));
        img.loading = "eager";
        img.decoding = "async";
        img.draggable = false;

        btn.appendChild(img);
        attachPreviewThumbs.appendChild(btn);
      });
    } else {
      attachPreviewThumbs.classList.add("hidden");
    }
  }

  function openAttachPreview(attachments, options) {
    const opts = options || {};
    const list = Array.isArray(attachments)
      ? attachments.filter(function (item) { return isImageAttachment(item); })
      : [];
    if (!list.length) return false;

    attachPreviewItems = list;
    attachPreviewActiveIndex = 0;
    attachPreviewSending = false;
    attachPreviewSendBtn.disabled = false;
    attachPreviewCaption.value = String(opts.caption || "");

    renderAttachPreview();
    attachPreviewOverlay.classList.remove("hidden");
    attachPreviewOverlay.setAttribute("aria-hidden", "false");
    window.AppModal?.animateOpen(attachPreviewOverlay.querySelector(".chat-attach-preview-card"), { backdrop: attachPreviewOverlay });
    const shouldFocusCaption = (
      opts.focusCaption === true
      || (opts.focusCaption !== false && !shouldUseNativeMobileEmojiKeyboard())
    );
    if (shouldFocusCaption) {
      focusChatTextField(attachPreviewCaption);
    } else {
      attachPreviewCaption.blur();
    }
    return true;
  }

  function sendPreparedImageAttachments(attachments, options) {
    if (chatRuntimeSettings.isEnabled === false) return 0;
    const opts = options || {};
    const list = Array.isArray(attachments)
      ? attachments.filter(function (item) { return isImageAttachment(item); })
      : [];
    if (!list.length) return 0;
    if (editingMessageId) cancelEditingMessage();

    const replySnapshot = replyDraft && replyDraft.id
      ? {
          id: String(replyDraft.id),
          sender: String(replyDraft.sender || ""),
          text: String(replyDraft.text || ""),
        }
      : null;

    const captionText = normalizeComposerText(opts.caption || "");
    let sent = 0;
    list.forEach(function (attachment) {
      pushLiveMessage("user", sent === 0 ? captionText : "", {
        replyTo: sent === 0 ? replySnapshot : null,
        attachment: attachment,
      });
      sent += 1;
    });

    if (sent > 0) {
      stopLocalTypingSession({ flush: true });
      hideContextMenu();
      hideReactionBar();
      hideEmojiPopover();
      clearReplyDraft();
      playOutgoingMessageSendTone();
    }
    return sent;
  }

  function buildOptimisticImageAttachmentFromFile(file) {
    if (!(file instanceof File)) return null;
    if (!isLikelyImageFile(file)) return null;
    let objectUrl = "";
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {
      return null;
    }
    return {
      kind: "image",
      name: String(file.name || "image"),
      mime: String(file.type || "image/*"),
      url: String(objectUrl || ""),
      width: 0,
      height: 0,
      size: Number(file.size || 0),
    };
  }

  async function buildInlineImageAttachmentFromFile(file) {
    if (!(file instanceof File)) return null;
    if (!isLikelyImageFile(file)) return null;
    const dataUrl = await readFileAsDataUrl(file);
    const dataUrlText = String(dataUrl || "");
    if (!dataUrlText || dataUrlText.length > MAX_IMAGE_DATA_URL_LENGTH) return null;
    const imageSize = await getImageSizeFromDataUrl(dataUrlText);
    return {
      kind: "image",
      name: String(file.name || "image"),
      mime: String(getDataUrlMime(dataUrlText) || file.type || "image/*"),
      dataUrl: dataUrlText,
      url: "",
      width: Number(imageSize && imageSize.width || 0),
      height: Number(imageSize && imageSize.height || 0),
      size: Number(file.size || estimateDataUrlSizeBytes(dataUrlText)),
    };
  }

  function sendImageAttachments(files, options) {
    if (chatRuntimeSettings.isEnabled === false) return 0;
    const list = Array.isArray(files) ? files : [];
    if (!list.length) return 0;
    if (editingMessageId) cancelEditingMessage();
    const opts = options || {};
    const captionText = normalizeComposerText(opts.caption || "");
    const replySnapshot = replyDraft && replyDraft.id
      ? {
          id: String(replyDraft.id),
          sender: String(replyDraft.sender || ""),
          text: String(replyDraft.text || ""),
        }
      : null;

    const tasks = [];
    let sent = 0;
    list.forEach(function (file) {
      const optimisticAttachment = buildOptimisticImageAttachmentFromFile(file);
      if (!optimisticAttachment) return;
      const messageId = pushLiveMessage("user", sent === 0 ? captionText : "", {
        replyTo: sent === 0 ? replySnapshot : null,
        attachment: optimisticAttachment,
        persistRemote: false,
      });
      sent += 1;
      tasks.push({ messageId: String(messageId || ""), file: file, previewUrl: String(optimisticAttachment.url || "") });
    });
    if (!sent) return 0;

    stopLocalTypingSession({ flush: true });
    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    clearReplyDraft();
    playOutgoingMessageSendTone();

    const uploadIdentity = chatIdentity;
    const uploadClientId = getActiveChatClientId();
    Promise.allSettled(tasks.map(async function (task) {
      if (!task || !task.messageId || !(task.file instanceof File)) return;
      let finalAttachment = null;
      try {
        finalAttachment = await uploadSharedImageAttachment(task.file);
      } catch {}
      if (!isImageAttachment(finalAttachment)) {
        try {
          finalAttachment = await buildInlineImageAttachmentFromFile(task.file);
        } catch {}
      }
      if (!isImageAttachment(finalAttachment)) return;

      if (uploadIdentity !== chatIdentity || uploadClientId !== getActiveChatClientId()) return;
      const entry = findMessageEntry(task.messageId);
      if (!entry) return;
      enqueueSharedMutation(async function () {
        await remoteCreateSharedMessage({ ...entry, attachment: finalAttachment });
        if (uploadIdentity !== chatIdentity || uploadClientId !== getActiveChatClientId()) return;
        updateMessageAttachmentById(task.messageId, finalAttachment, { keepBottom: true });
        if (task.previewUrl && task.previewUrl !== getAttachmentImageSrc(finalAttachment)) {
          URL.revokeObjectURL(task.previewUrl);
        }
      });
    })).catch(function () {});

    return sent;
  }

  async function openAttachPreviewFromFiles(files, options) {
    if (chatRuntimeSettings.isEnabled === false) return false;
    const opts = options || {};
    const list = Array.isArray(files) ? files : [];
    if (!list.length) return false;
    if (editingMessageId) cancelEditingMessage();
    clearAttachPreviewObjectUrls();
    attachPreviewSourceFiles = [];

    const prepared = [];
    list.forEach(function (file) {
      if (!(file instanceof File)) return;
      if (!isLikelyImageFile(file)) return;
      const previewAttachment = buildLocalAttachPreviewItemFromFile(file);
      if (!previewAttachment) return;
      prepared.push({ file: file, attachment: previewAttachment });
    });

    if (!prepared.length) return false;
    attachPreviewSourceFiles = prepared.map(function (item) { return item.file; });
    const attachments = prepared.map(function (item) { return item.attachment; });
    const previewOptions = {
      caption: String(opts.caption || ""),
    };
    if (Object.prototype.hasOwnProperty.call(opts, "focusCaption")) {
      previewOptions.focusCaption = opts.focusCaption === true;
    }
    const opened = openAttachPreview(attachments, previewOptions);
    if (opened) schedulePersistAttachPreviewDraft(0);
    return opened;
  }

  function initAttachPreviewModal() {
    if (attachPreviewOverlay.dataset.bound === "1") return;
    attachPreviewOverlay.dataset.bound = "1";

    attachPreviewCloseBtn.addEventListener("click", function () {
      closeAttachPreview();
    });

    attachPreviewThumbs.addEventListener("click", function (event) {
      const btn = event.target.closest("[data-chat-attach-preview-index]");
      if (!btn) return;
      const idx = Number(btn.getAttribute("data-chat-attach-preview-index") || 0);
      if (!Number.isFinite(idx)) return;
      attachPreviewActiveIndex = idx;
      renderAttachPreview();
    });

    attachPreviewEmojiBtn.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (shouldUseNativeMobileEmojiKeyboard()) {
        hideEmojiPopover();
        focusChatTextField(attachPreviewCaption);
        return;
      }
      toggleEmojiPopover("attach-preview");
      focusChatTextField(attachPreviewCaption);
    });

    attachPreviewSendBtn.addEventListener("click", async function () {
      if (attachPreviewSending) return;
      const caption = String(attachPreviewCaption.value || "");
      const sourceFiles = Array.isArray(attachPreviewSourceFiles)
        ? attachPreviewSourceFiles.filter(function (file) { return file instanceof File; })
        : [];
      attachPreviewSending = true;
      attachPreviewSendBtn.disabled = true;
      try {
        const sent = sourceFiles.length
          ? sendImageAttachments(sourceFiles, { caption: caption })
          : sendPreparedImageAttachments(attachPreviewItems, { caption: caption });
        if (sent > 0) {
          closeAttachPreview({ clearCaption: true });
        }
      } finally {
        attachPreviewSending = false;
        if (!attachPreviewOverlay.classList.contains("hidden")) {
          attachPreviewSendBtn.disabled = false;
        }
      }
    });

    attachPreviewCaption.addEventListener("keydown", function (event) {
      if (event.key !== "Enter") return;
      event.preventDefault();
      attachPreviewSendBtn.click();
    });

    attachPreviewCaption.addEventListener("input", function () {
      schedulePersistAttachPreviewDraft();
    });
    attachPreviewCaption.addEventListener("touchend", guardIOSNativeTextFocus, { passive: false });
    attachPreviewCaption.addEventListener("click", repairIosTextFocusOnClick);

    attachPreviewCaption.addEventListener("focus", handleChatTextInputFocus);

    attachPreviewCaption.addEventListener("blur", handleChatTextInputBlur);

    attachPreviewOverlay.addEventListener("click", function (event) {
      if (event.target !== attachPreviewOverlay) return;
      closeAttachPreview();
    });
  }

  if (!Object.keys(emojiCategories).length) {
    emojiCategories = normalizeEmojiCategoryMap(EMOJI_FALLBACK_CATEGORIES);
  }
  if (!emojiRecentList.length) {
    emojiRecentList = loadRecentEmojis();
  }
  if (!(emojiCategories[emojiActiveCategory] || []).length) {
    emojiActiveCategory = getFirstAvailableEmojiCategory(emojiActiveCategory);
  }

  function startChatRuntime() {
    pendingPushChatOpenRequest = pendingPushChatOpenRequest || readPushChatOpenRequestFromLocation();
    preloadEmojiAtlas();
    initMessageAlerts();
    bindEmojiPopoverGuard();
    initAttachPreviewModal();
    initFeedImageDrop();
    initFeedImagePaste();
    initMessageImageViewerModal();
    setupComposerRichPreview();
  // probeEmojiAssetsAvailability intentionally deferred until first chat open
    ensureChatBootstrapLoader();
    refreshChatClientProfileIfNeeded({ pull: false });
    if (!isAdminClientChatMode) {
      syncImportantMessagesCacheScope();
      const cachedImportantMessages = readImportantMessagesCache();
      if (cachedImportantMessages) applyImportantMessagesItems(cachedImportantMessages.items, cachedImportantMessages);
      importantMessagesCacheChecked = true;
      loadImportantMessages().catch(function () {});
    }
    renderUnreadBadge(liveEntries);
    const importantMessagesOpenRequest = readImportantMessagesOpenRequestFromLocation();
    if (importantMessagesOpenRequest) {
      clearImportantMessagesOpenRequestFromLocation();
      openImportantMessagesFromRequest(importantMessagesOpenRequest);
    }
    if (!isAdminClientChatMode || chatRuntimeSettings.isEnabled) {
      queueWebPushSubscriptionSync({ clientId: getActiveChatClientId(), immediate: true });
    }
    if (!chatRuntimeSettings.isEnabled) {
      stopSharedThreadPolling();
      stopUnreadPolling();
      return;
    }
    startUnreadPolling({ forceRefresh: true });
    flushPendingPushChatOpenRequest();
  }

  window.__shopChatReady = initChatRuntimeSettings({ fetchRemote: true, force: true, refreshUi: true })
    .catch(function () {})
    .then(function () {
      startChatRuntime();
    });

  window.addEventListener("shop:tenant-chat-widget-changed", function (event) {
    const detail = event && event.detail && typeof event.detail === "object"
      ? event.detail
      : {};
    const rawEnabled =
      detail.chat_widget_enabled
      ?? detail.is_enabled
      ?? detail.enabled;
    if (rawEnabled === undefined) return;
    applyLiveChatWidgetEnabledPatch(rawEnabled);
    flushPendingPushChatOpenRequest();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", function (event) {
      const payload = event && event.data && typeof event.data === "object"
        ? (event.data.payload && typeof event.data.payload === "object" ? event.data.payload : event.data)
        : null;
      const eventType = String(event && event.data && event.data.type || "").trim().toLowerCase();
      if (eventType === "important-message-notification-received") {
        if (!isAdminClientChatMode) loadImportantMessages({ force: true }).catch(function () {});
        return;
      }
      if (eventType === "important-message-notification-click") {
        openImportantMessagesFromRequest(payload, { clearLocation: false });
        return;
      }
      if (eventType === "order-status-notification-click") {
        const orderId = Number(payload && (payload.order_id || payload.orderId) || 0);
        if (!(orderId > 0)) return;
        const openOrderDetails = function () {
          if (typeof window.openShopOrderDetailsFromPush === "function") {
            window.openShopOrderDetailsFromPush(orderId);
          }
        };
        if (typeof window.openShopOrderDetailsFromPush === "function") openOrderDetails();
        else if (typeof window.ensureShopLateLoaded === "function") window.ensureShopLateLoaded().then(openOrderDetails).catch(function () {});
        return;
      }
      if (eventType !== "chat-notification-click") return;
      queuePushChatOpenRequest(payload, { clearLocation: false });
    });
  }

  if ("serviceWorker" in navigator && navigator.serviceWorker.ready) {
    navigator.serviceWorker.ready
      .then(function () {
        if (isAdminClientChatMode && !chatRuntimeSettings.isEnabled) return;
        queueWebPushSubscriptionSync({
          clientId: getActiveChatClientId(),
          immediate: true,
        });
      })
      .catch(function () {});
  }

  getChatOpenButtons().forEach(function (button) {
    button.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      initChatRuntimeSettings({ fetchRemote: true, force: true, refreshUi: true }).catch(function () {});
      if (button === headerOpenBtn && !isAdminClientChatMode) showImportantMessagesList({ fromSiteMenu: true });
      else openMessageCenterEntry();
    });
  });

  messagesBackBtn.addEventListener("click", function (event) {
    event.preventDefault();
    event.stopPropagation();
    navigateMessageCenterBack();
  });

  importantMessagesOpenBtn.addEventListener("click", function () {
    showImportantMessagesList();
  });

  supportChatOpenBtn.addEventListener("click", function () {
    openCompanyChat();
  });

  function trackPromoClick(button,action,targetId=null,messageId=null){
    const card=button.closest('.shop-important-message-card');
    const id=Number(messageId || card?.querySelector('[data-important-message-id]')?.dataset.importantMessageId || (importantMessageDetailsView.contains(button)?activeImportantMessageId:0));
    if(id>0)void sendPromoEvent(id,'button_click',{action,target_id:Number(targetId) || null});
  }
  async function handleImportantMessagesAction(event) {
    const copy=event.target.closest('[data-copy-promo]');
    if(copy){
      event.preventDefault();
      event.stopPropagation();
      const item=getImportantMessageById(Number(copy.dataset.copyPromo));
      if(!hasPromoAccount() || !item?.promo_claimed || item.promo_code_masked || !item.promo_code)return;
      const ok=await copyToClipboard(item.promo_code);
      if(!copy.isConnected)return;
      clearTimeout(copy.resetIcon);
      copy.firstElementChild.className=ok?'fas fa-check':'fas fa-exclamation-circle';
      copy.setAttribute('aria-label',ok?'Промокод скопирован':'Не удалось скопировать промокод');
      copy.resetIcon=setTimeout(()=>{
        copy.firstElementChild.className='far fa-copy';
        copy.setAttribute('aria-label','Скопировать промокод '+item.promo_code);
      },1500);
      return;
    }
    const productButton = event.target.closest("[data-important-product-id]");
    if (productButton) {
      event.preventDefault();
      event.stopPropagation();
      trackPromoClick(productButton,'product',productButton.dataset.importantProductId);
      openImportantMessageProduct(productButton.dataset.importantProductId);
      return;
    }
    const linkButton = event.target.closest("[data-important-link-url]");
    if (linkButton) {
      event.preventDefault();
      const url = String(linkButton.dataset.importantLinkUrl || "").trim();
      if (url) {trackPromoClick(linkButton,'link');window.open(url, "_blank", "noopener,noreferrer");}
      return;
    }
    const messageButton = event.target.closest("[data-important-message-id]");
    if (messageButton) showImportantMessageDetails(messageButton.dataset.importantMessageId);
  }

  importantMessagesView.addEventListener("click", handleImportantMessagesAction);
  importantMessageDetailsView.addEventListener("click", handleImportantMessagesAction);
  importantMessageDetailsView.addEventListener("scroll",scheduleImportantMessageHeroParallaxLayout,{passive:true});
  importantMessageDetailsView.addEventListener("touchstart", function (event) {
    if (!usesImportantMessageParallaxCompositorScroll() || messageCenterScreen !== "important-details" || event.touches.length !== 1) return;
    const touch = event.touches[0];
    stopImportantMessageParallaxInertia();
    if(event.target.closest('.scratch-foil,.scratch-login')){
      importantMessageParallaxTouch=null;
      return;
    }
    importantMessageParallaxTouch = {
      startY: touch.clientY,
      startOffset: importantMessageParallaxScrollOffset,
      lastY: touch.clientY,
      lastTime: performance.now(),
      velocity: 0,
    };
  }, { passive: true });
  importantMessageDetailsView.addEventListener("touchmove", function (event) {
    const state = importantMessageParallaxTouch;
    if (!state || !usesImportantMessageParallaxCompositorScroll() || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const time = performance.now();
    const elapsed = Math.max(1, time - state.lastTime);
    const nextOffset = state.startOffset + (state.startY - touch.clientY);
    state.velocity = (state.lastY - touch.clientY) / elapsed;
    state.lastY = touch.clientY;
    state.lastTime = time;
    setImportantMessageParallaxScrollOffset(nextOffset);
    event.preventDefault();
  }, { passive: false });
  importantMessageDetailsView.addEventListener("touchend", function () {
    const state = importantMessageParallaxTouch;
    importantMessageParallaxTouch = null;
    if (!state || !usesImportantMessageParallaxCompositorScroll()) return;
    startImportantMessageParallaxInertia(state.velocity);
  }, { passive: true });
  importantMessageDetailsView.addEventListener("touchcancel", function () {
    importantMessageParallaxTouch = null;
  }, { passive: true });
  if (typeof ResizeObserver === "function") {
    const importantMessageDetailsLayoutObserver = new ResizeObserver(function () {
      if (messageCenterScreen === "important-details") scheduleImportantMessageHeroParallaxLayout();
    });
    importantMessageDetailsLayoutObserver.observe(importantMessageDetailsView);
    importantMessageDetailsLayoutObserver.observe(importantMessageDetails);
  }
  mobileOpenBtn?.closest(".shop-nav")?.addEventListener("click", function (event) {
    if (!isCompanyChatPageMode() || !event.target.closest("#shopNavMenu, #shopNavCart, #shopNavProfile, #shopNavOrders")) return;
    if (!overlay.classList.contains("is-open")) return;
    if (!getCustomerToken() && event.target.closest("#shopNavProfile, #shopNavOrders")) return;
    closeCompanyChat({ fromHistory: true, afterAnimation: true });
  }, { capture: true });

  closeBtn.addEventListener("click", function (event) {
    event.preventDefault();
    event.stopPropagation();
    closeCompanyChat();
  });

  overlay.addEventListener("click", function (event) {
    if (event.target === overlay) {
      closeCompanyChat();
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || promoLoginPending) return;
    if (isMessageImageViewerOpen()) {
      closeMessageImageViewer();
      return;
    }
    if (!attachPreviewOverlay.classList.contains("hidden")) {
      closeAttachPreview();
      return;
    }
    if (contextMenuEl && !contextMenuEl.classList.contains("hidden")) {
      hideContextMenu();
      hideReactionBar();
      return;
    }
    if (!reactionBar.classList.contains("hidden")) {
      hideReactionBar();
      return;
    }
    if (!emojiPopover.classList.contains("hidden")) {
      hideEmojiPopover();
      return;
    }
    if (overlay.classList.contains("is-open")) {
      closeCompanyChat();
    }
  });

  function syncReadOnForeground() {
    if (!isSupportChatOpen()) return;
    if (!isChatTabActiveForRead()) return;
    stopUnreadPolling();
    startSharedThreadPolling();
    if (!CHAT_SSE_ENABLED) {
      pullSharedThreadFromServer({ force: true })
        .catch(function () {
          syncVisibleChatReadState();
        });
      return;
    }
    syncVisibleChatReadState({ preserveViewport: true });
  }

  document.addEventListener("visibilitychange", function () {
    updateNotificationChatWait();
    if (document.visibilityState !== "visible") { clearTimeout(notificationPromptTimer); clearTimeout(notificationOrderTimer); notificationOrderTimer = 0; }
    else resumeNotificationOrderWait();
    if (document.visibilityState !== "visible") {
      if (isSupportChatOpen()) {
        saveFeedScrollPosition({ force: true, persist: true });
      } else {
        persistFeedScrollPositionSnapshot();
      }
      if (!CHAT_SSE_ENABLED) {
        stopSharedThreadPolling();
      }
      stopLocalTypingSession({ flush: true, keepalive: true });
      if (!isSupportChatOpen()) {
        startUnreadPolling();
      }
      return;
    }
    if (isSupportChatOpen()) {
      syncReadOnForeground();
      return;
    }
    if (!isAdminClientChatMode) loadImportantMessages().catch(function () {});
    startUnreadPolling({ forceRefresh: true });
  });

  window.addEventListener("focus", function () {
    if (isSupportChatOpen()) {
      refreshChatClientProfileIfNeeded({ pull: false });
      queueWebPushSubscriptionSync({
        clientId: getActiveChatClientId(),
        immediate: true,
      });
      syncReadOnForeground();
      return;
    }
    refreshChatClientProfileIfNeeded({ pull: false });
    if (!isAdminClientChatMode) loadImportantMessages().catch(function () {});
    unreadStatePrimed = false;
    startUnreadPolling({ forceRefresh: true });
  });

  window.addEventListener("pageshow", function () {
    if (isSupportChatOpen()) {
      syncReadOnForeground();
      return;
    }
    refreshChatClientProfileIfNeeded({ pull: false });
    if (!isAdminClientChatMode) loadImportantMessages().catch(function () {});
    unreadStatePrimed = false;
    startUnreadPolling({ forceRefresh: true });
  });

  window.addEventListener("pagehide", function () {
    notificationPromptLeaving = true;
    pauseNotificationChatWait();
    clearNotificationOrderWait();
    clearTimeout(notificationPromptTimer);
    stopSharedThreadPolling();
    stopUnreadPolling();
    stopLocalTypingSession({ flush: true, keepalive: true });
    if (isSupportChatOpen()) {
      saveFeedScrollPosition({ persist: true });
    } else {
      persistFeedScrollPositionSnapshot();
    }
    if (!isSupportChatOpen()) return;
    syncVisibleChatReadState({ force: true, flushRemote: true, preserveViewport: true });
  });

  window.addEventListener("beforeunload", function () {
    stopSharedThreadPolling();
    stopUnreadPolling();
    stopLocalTypingSession({ flush: true, keepalive: true });
    if (isSupportChatOpen()) {
      saveFeedScrollPosition({ persist: true });
    } else {
      persistFeedScrollPositionSnapshot();
    }
  });

  window.addEventListener("storage", function (event) {
    const key = String(event && event.key || "");
    if (key === "tenant") {
      initChatRuntimeSettings({ fetchRemote: false, refreshUi: true }).catch(function () {});
      if (!isSupportChatOpen()) {
        startUnreadPolling({ forceRefresh: true });
      }
      return;
    }
    if (key === "activeStoreId") {
      importantMessagesStoreId = getActiveStoreId();
      syncImportantMessagesCacheScope();
      leaveImportantMessageDetailsAfterScopeChange();
      const cachedImportantMessages = readImportantMessagesCache();
      if (cachedImportantMessages) applyImportantMessagesItems(cachedImportantMessages.items, cachedImportantMessages);
      else syncImportantMessagesUnread();
      importantMessagesCacheChecked = true;
      if (messageCenterScreen === "important-list") renderImportantMessagesList();
      loadImportantMessages({ force: true }).catch(function () {});
      queueWebPushSubscriptionSync({ clientId: getActiveChatClientId(), force: true, immediate: true });
      return;
    }
    if (key && key !== customerTokenKey && key !== customerCacheKey) return;
    refreshChatClientProfileIfNeeded({ pull: isSupportChatOpen() });
    if (!isAdminClientChatMode && (!key || key === customerTokenKey || key === customerCacheKey)) {
      const scopeChanged = syncImportantMessagesCacheScope();
      if (scopeChanged && !promoLoginPending) leaveImportantMessageDetailsAfterScopeChange();
      const cachedImportantMessages = readImportantMessagesCache();
      if (cachedImportantMessages) applyImportantMessagesItems(cachedImportantMessages.items, cachedImportantMessages);
      else syncImportantMessagesUnread();
      importantMessagesCacheChecked = true;
      loadImportantMessages({ force: true }).catch(function () {});
    }
    if (!isAdminClientChatMode) {
      queueWebPushSubscriptionSync({ clientId: getActiveChatClientId(), force: true, immediate: true });
    }
    if (!isSupportChatOpen()) {
      unreadStatePrimed = false;
      startUnreadPolling({ forceRefresh: true });
    }
  });

  document.addEventListener("tenantStoreChanged", function () {
    if (isAdminClientChatMode) return;
    try { localStorage.removeItem(getImportantMessagesPendingClaimKey(importantMessagesStoreId)); } catch {}
    importantMessagesStoreId = getActiveStoreId();
    syncImportantMessagesCacheScope();
    leaveImportantMessageDetailsAfterScopeChange();
    activeImportantMessageId = 0;
    const cachedImportantMessages = readImportantMessagesCache();
    if (cachedImportantMessages) applyImportantMessagesItems(cachedImportantMessages.items, cachedImportantMessages);
    else syncImportantMessagesUnread();
    importantMessagesCacheChecked = true;
    if (messageCenterScreen === "important-list") renderImportantMessagesList();
    loadImportantMessages({ force: true }).catch(function () {});
    queueWebPushSubscriptionSync({ clientId: getActiveChatClientId(), force: true, immediate: true });
  });

  // Same-tab customer auth/profile updates do not fire window.storage.
  let orderCardsCustomerToken=getCustomerToken();
  window.addEventListener("shop:customer-profile-changed", function () {
    if (!promoLoginPending && !orderCardsCustomerToken && getCustomerToken()
      && overlay.classList.contains("is-open")
      && document.querySelector('#shopNavProfile.is-active, #shopNavOrders.is-active')
      && window.AppModal?.body?.querySelector('.shop-auth')) {
      closeCompanyChat({ fromHistory: true, afterAnimation: true });
    }
    if (!isAdminClientChatMode && orderCardsCustomerToken!==getCustomerToken()) {
      orderCardsCustomerToken=getCustomerToken();
      hotQuestionOrderCardsCache.clear();
      hotQuestionOrderCardsFetchInFlight.clear();
      hideChatOrderDetailsView();
      if(chatOrderDetailsView) chatOrderDetailsView.replaceChildren();
    }
    refreshChatClientProfileIfNeeded({ pull: isSupportChatOpen() });
    if (isAdminClientChatMode) {
      if (isSupportChatOpen()) {
        queueWebPushSubscriptionSync({ clientId: getActiveChatClientId(), immediate: true });
      } else {
        unreadStatePrimed = false;
        startUnreadPolling({ forceRefresh: true });
      }
      return;
    }
    const scopeChanged = syncImportantMessagesCacheScope();
    if (scopeChanged && !promoLoginPending) leaveImportantMessageDetailsAfterScopeChange();
    const cachedImportantMessages = readImportantMessagesCache();
    if (cachedImportantMessages) applyImportantMessagesItems(cachedImportantMessages.items, cachedImportantMessages);
    try { localStorage.removeItem(getImportantMessagesPendingClaimKey()); } catch {}
    if(!promoLoginPending)void loadImportantMessages({ force: true }).catch(console.error);
    queueWebPushSubscriptionSync({
      clientId: getActiveChatClientId(),
      force: true,
      immediate: true,
    });
    if (isSupportChatOpen()) {
      return;
    }
    unreadStatePrimed = false;
    startUnreadPolling({ forceRefresh: true });
  });

  function clearTouchGesture() {
    if (!touchGesture) return;
    if (touchGesture.longPressTimer) {
      clearTimeout(touchGesture.longPressTimer);
      touchGesture.longPressTimer = 0;
    }
    if (touchGesture.bubble) {
      touchGesture.bubble.classList.remove("is-swipe-active", "is-swipe-returning");
      touchGesture.bubble.style.transform = "";
    }
    touchGesture = null;
  }

  function isAndroidYandexBrowser() {
    const ua = String((navigator && navigator.userAgent) || "");
    if (!ua) return false;
    return /Android/i.test(ua) && /YaBrowser/i.test(ua);
  }

  function isAndroidMobileBrowser() {
    const ua = String((navigator && navigator.userAgent) || "");
    if (!ua) return false;
    return /Android/i.test(ua);
  }

  function isIOSMobileBrowser() {
    const ua = String((navigator && navigator.userAgent) || "");
    const platform = String((navigator && navigator.platform) || "");
    const maxTouchPoints = Number(navigator.maxTouchPoints || 0);
    if (!ua && !platform) return false;
    if (/iPhone|iPad|iPod/i.test(ua) || /iPhone|iPad|iPod/i.test(platform)) return true;
    return /Macintosh/i.test(ua) && maxTouchPoints > 1;
  }

  let touchAttachmentTap = null;
  const CHAT_ATTACHMENT_TAP_MAX_MS = 260;
  const CHAT_ATTACHMENT_TAP_MOVE_CANCEL_PX = 10;

  function isTouchGeneratedClick(event) {
    if (!event) return false;
    if (typeof event.pointerType === "string" && event.pointerType.toLowerCase() === "touch") return true;
    const sourceCapabilities = event.sourceCapabilities;
    if (sourceCapabilities && sourceCapabilities.firesTouchEvents) return true;
    return false;
  }

  function clearOrderCardMouseDrag(options) {
    const state = orderCardMouseDrag;
    if (!state) return;
    const opts = options || {};
    const strip = state.strip;
    if (strip && strip.classList) {
      strip.classList.remove("is-mouse-dragging");
    }
    if (opts.suppressClick === true && state.didDrag === true) {
      suppressTapUntil = Math.max(
        suppressTapUntil,
        Date.now() + ORDER_CARD_MOUSE_DRAG_SUPPRESS_CLICK_MS
      );
    }
    orderCardMouseDrag = null;
  }

  function clearOrderCardTouchPan(options) {
    const state = orderCardTouchPan;
    if (!state) return;
    const opts = options || {};
    const strip = state.strip;
    if (strip && strip.classList) {
      strip.classList.remove("is-mouse-dragging");
    }
    if (opts.suppressClick === true && state.didDrag === true) {
      suppressTapUntil = Math.max(
        suppressTapUntil,
        Date.now() + ORDER_CARD_MOUSE_DRAG_SUPPRESS_CLICK_MS
      );
    }
    orderCardTouchPan = null;
  }

  renderReplyDraftUi();
  restorePersistedComposerDraft(getActiveChatClientId());

  composer.addEventListener("submit", function (event) {
    event.preventDefault();
    if (Date.now() < suppressComposerSubmitUntil) return;
    submitComposerMessage();
  });

  if (sendBtn) {
    let activeTouchId = null;
    let touchMoved = false;
    let startX = 0;
    let startY = 0;

    const resetSendTouch = function () {
      activeTouchId = null;
      touchMoved = false;
      startX = 0;
      startY = 0;
    };

    const resolveTrackedTouch = function (touchList) {
      if (activeTouchId == null || !touchList) return null;
      for (let index = 0; index < touchList.length; index += 1) {
        const touch = touchList[index];
        if (touch && touch.identifier === activeTouchId) return touch;
      }
      return null;
    };

    sendBtn.addEventListener("touchstart", function (event) {
      resetSendTouch();
      if (!shouldRetainComposerFocusOnMobileSend()) return;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      activeTouchId = touch.identifier;
      startX = Number(touch.clientX || 0);
      startY = Number(touch.clientY || 0);
    }, { passive: true });

    sendBtn.addEventListener("touchmove", function (event) {
      const touch = resolveTrackedTouch(event.touches) || resolveTrackedTouch(event.changedTouches);
      if (!touch) return;
      const dx = Math.abs(Number(touch.clientX || 0) - startX);
      const dy = Math.abs(Number(touch.clientY || 0) - startY);
      if (dx > 10 || dy > 10) {
        touchMoved = true;
      }
    }, { passive: true });

    sendBtn.addEventListener("touchend", function (event) {
      const touch = resolveTrackedTouch(event.changedTouches) || resolveTrackedTouch(event.touches);
      const shouldHandle = (
        !!touch
        && !touchMoved
        && shouldRetainComposerFocusOnMobileSend()
      );
      resetSendTouch();
      if (!shouldHandle) return;
      event.preventDefault();
      event.stopPropagation();
      suppressComposerSubmitUntil = Date.now() + 420;
      submitComposerMessage();
    }, { passive: false });

    sendBtn.addEventListener("touchcancel", resetSendTouch, { passive: true });

    sendBtn.addEventListener("click", function (event) {
      if (Date.now() >= suppressComposerSubmitUntil) return;
      event.preventDefault();
      event.stopPropagation();
    });
  }

  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitComposerMessage();
      return;
    }

    if (event.key === "Escape" && editingMessageId) {
      event.preventDefault();
      cancelEditingMessage();
      input.value = "";
      clearPersistedComposerDraft(getActiveChatClientId());
      stopLocalTypingSession({ flush: true });
      syncComposerRichPreview({});
      return;
    }

    if (event.key === "Escape" && replyDraft) {
      event.preventDefault();
      clearReplyDraft();
    }

    if (isTypingKeyEvent(event)) handleComposerTypingActivity({ allowEmpty: true });
  });

  input.addEventListener("input", function () {
    handleComposerTypingActivity();
    persistComposerDraft(getActiveChatClientId());
  });
  input.addEventListener("beforeinput", function () {
    handleComposerTypingActivity({ allowEmpty: true });
  });
  input.addEventListener("compositionstart", function () {
    handleComposerTypingActivity();
  });
  input.addEventListener("compositionupdate", function () {
    handleComposerTypingActivity();
  });
  input.addEventListener("compositionend", function () {
    handleComposerTypingActivity();
    persistComposerDraft(getActiveChatClientId());
  });
  input.addEventListener("touchend", guardIOSNativeTextFocus, { passive: false });
  input.addEventListener("click", repairIosTextFocusOnClick);

  input.addEventListener("focus", function () {
    handleChatTextInputFocus();
    syncComposerSendButtonFocusLock();
  });

  input.addEventListener("blur", function () {
    persistComposerDraft(getActiveChatClientId());
    scheduleLocalTypingStop(CHAT_TYPING_BLUR_STOP_MS);
    handleChatTextInputBlur();
    syncComposerSendButtonFocusLock();
  });

  attachBtn.addEventListener("click", function (event) {
    event.preventDefault();
    attachInput.click();
  });

  syncComposerSendButtonFocusLock();

  attachInput.addEventListener("change", async function () {
    const files = Array.from(attachInput.files || []);
    await openAttachPreviewFromFiles(files).catch(function () {});
    attachInput.value = "";
  });

  emojiBtn.addEventListener("click", function (event) {
    event.preventDefault();
    event.stopPropagation();
    hideContextMenu();
    hideReactionBar();
    if (shouldUseNativeMobileEmojiKeyboard()) {
      hideEmojiPopover();
      focusChatTextField(input);
      return;
    }
    toggleEmojiPopover("composer");
    const isMobileSheetOpen = (
      isMobileChatViewport()
      && !emojiPopover.classList.contains("hidden")
      && emojiPopover.classList.contains("is-mobile-sheet")
    );
    if (isMobileSheetOpen) {
      input.blur();
    } else {
      focusChatTextField(input);
    }
  });

  thread.addEventListener("click", function (event) {
    if (Date.now() < suppressTapUntil) return;

    const storyReply=event.target.closest('[data-story-reply-id]');
    if(storyReply){
      event.preventDefault();event.stopPropagation();
      const story=findMessageEntry(storyReply.dataset.storyReplyId)?.replyTo?.story;
      if(story){
        const restore=()=>{suspendedMessageCenterScreen='';suspendedImportantMessageId=0;openCompanyChat();};
        storyReply.blur();saveFeedScrollPosition({persist:true});suspendMessageCenterForExternalView();
        void window.SharedMarketingBanner.openStoryReply(story,{onBack:restore}).catch(error=>{console.error(error);restore();});
      }
      return;
    }
    const replyJump = event.target.closest("[data-reply-jump-id]");
    if (replyJump) {
      scrollToMessage(replyJump.getAttribute("data-reply-jump-id") || "");
      return;
    }

    const quickButton = event.target.closest("[data-quick-label]");
    if (quickButton) {
      if (isAdminClientChatMode) return;
      sendUserMessage(quickButton.dataset.quickLabel || "", { quickQuestion: true });
      return;
    }

    const autoLink = event.target.closest("[data-chat-autolink]");
    if (autoLink && selectedMessageIds.size === 0) {
      return;
    }

    const reactionPill = event.target.closest(".shop-company-chat-reaction-pill");
    if (reactionPill) {
      const pillMessageId = reactionPill.dataset ? String(reactionPill.dataset.messageId || "") : "";
      const pillActor = reactionPill.dataset ? String(reactionPill.dataset.reactionActor || "") : "";
      if (pillActor && pillActor !== CHAT_REACTION_ACTOR) {
        hideContextMenu();
        hideReactionBar();
        return;
      }
      const pillReaction = reactionPill.dataset ? String(reactionPill.dataset.reactionValue || "") : "";
      if (pillMessageId && pillReaction) {
        toggleReaction(pillMessageId, pillReaction);
      }
      hideContextMenu();
      hideReactionBar();
      return;
    }

    if (selectedMessageIds.size > 0) {
      const rowTarget = event.target.closest(".shop-company-chat-row[data-message-id]");
      const selectedId = rowTarget ? String(rowTarget.getAttribute("data-message-id") || "") : "";
      if (!selectedId) {
        hideContextMenu();
        hideReactionBar();
        return;
      }
      toggleSelectedMessage(selectedId);
      hideContextMenu();
      hideReactionBar();
      hideEmojiPopover();
      return;
    }

    const orderCardButton = event.target.closest("[data-chat-order-card-id]");
    if (orderCardButton) {
      const orderId = toPositiveOrderId(orderCardButton.getAttribute("data-chat-order-card-id"));
      if (orderId) {
        openChatOrderDetailsView(orderId).catch(function () {});
      }
      return;
    }

    const attachmentImage = event.target.closest(".shop-company-chat-attachment-image");
    if (attachmentImage) {
      if (isAndroidYandexBrowser() || isTouchGeneratedClick(event)) return;
      hideContextMenu();
      hideReactionBar();
      hideEmojiPopover();
      openMessageImageViewer(
        attachmentImage.getAttribute("src") || "",
        attachmentImage.getAttribute("alt") || "Image preview"
      );
      return;
    }

    const messageBubble = event.target.closest(".shop-company-chat-bubble");
    const anchorEl = reactionPill || messageBubble;
    const messageId = anchorEl && anchorEl.dataset ? anchorEl.dataset.messageId : "";

    if (!anchorEl || !messageId) {
      hideContextMenu();
      hideReactionBar();
      return;
    }

    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
  });

  thread.addEventListener("contextmenu", function (event) {
    if (event.target.closest && event.target.closest("[data-chat-autolink]") && selectedMessageIds.size === 0) return;
    const messageBubble = event.target.closest(".shop-company-chat-bubble[data-message-id]");
    if (!messageBubble) return;
    const messageId = messageBubble.getAttribute("data-message-id") || "";
    if (!messageId) return;

    event.preventDefault();
    suppressTapUntil = Date.now() + 260;
    showMessageContextMenu(event.clientX, event.clientY, messageId, {
      touchGuard: isTouchGeneratedClick(event),
    });
  });

  thread.addEventListener("touchstart", function (event) {
    const target = event.target;
    if (!target || !target.closest || event.touches.length !== 1) {
      touchAttachmentTap = null;
      return;
    }
    const attachmentWrap = target.closest(".shop-company-chat-attachment");
    if (!attachmentWrap) {
      touchAttachmentTap = null;
      return;
    }
    const img = attachmentWrap.querySelector(".shop-company-chat-attachment-image");
    if (!img) {
      touchAttachmentTap = null;
      return;
    }
    const touch = event.touches[0];
    touchAttachmentTap = {
      startedAt: Date.now(),
      startX: Number(touch.clientX || 0),
      startY: Number(touch.clientY || 0),
      moved: false,
      src: String(img.getAttribute("src") || ""),
      alt: String(img.getAttribute("alt") || "Image preview"),
    };
  }, { passive: true, capture: true });

  thread.addEventListener("contextmenu", function (event) {
    if (event.target.closest && event.target.closest("[data-chat-autolink]")) return;
    if (event.target && event.target.closest && event.target.closest(".shop-company-chat-bubble")) {
      event.preventDefault();
    }
  }, true);

  thread.addEventListener("dblclick", function (event) {
    if (Date.now() < suppressTapUntil) return;
    if (isTouchGeneratedClick(event)) return;
    if (selectedMessageIds.size > 0) return;
    if (!canUseMessageHeartShortcutTarget(event.target)) return;
    const bubble = event.target.closest(".shop-company-chat-bubble[data-message-id]");
    if (!bubble) return;
    const messageId = String(bubble.getAttribute("data-message-id") || "");
    if (!messageId) return;
    event.preventDefault();
    event.stopPropagation();
    toggleHeartReactionForMessage(messageId);
  });

  thread.addEventListener("touchstart", function (event) {
    if (event.touches.length !== 1) {
      clearOrderCardTouchPan();
      clearTouchGesture();
      return;
    }

    const orderStrip = event.target && event.target.closest
      ? event.target.closest(".shop-company-chat-order-card-strip")
      : null;
    if (orderStrip) {
      clearTouchGesture();
      const touch = event.touches[0];
      const orderCardEl = event.target.closest
        ? event.target.closest("[data-chat-order-card-id]")
        : null;
      const pressedOrderId = toPositiveOrderId(
        orderCardEl ? orderCardEl.getAttribute("data-chat-order-card-id") : 0
      );
      clearOrderCardTouchPan();
      orderCardTouchPan = {
        strip: orderStrip,
        startX: Number(touch.clientX || 0),
        startY: Number(touch.clientY || 0),
        startLeft: Math.max(0, Number(orderStrip.scrollLeft || 0)),
        active: false,
        didDrag: false,
        pressedOrderId: pressedOrderId,
      };
      return;
    }

    if (event.target.closest && event.target.closest("[data-chat-autolink]") && selectedMessageIds.size === 0) {
      clearOrderCardTouchPan();
      clearTouchGesture();
      return;
    }

    const bubble = event.target.closest(".shop-company-chat-bubble[data-message-id]");
    if (!bubble) {
      clearOrderCardTouchPan();
      clearTouchGesture();
      return;
    }

    const messageId = String(bubble.getAttribute("data-message-id") || "");
    if (!messageId) {
      clearOrderCardTouchPan();
      clearTouchGesture();
      return;
    }

    const touch = event.touches[0];
    clearTouchGesture();
    touchGesture = {
      messageId: messageId,
      bubble: bubble,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY,
      swipeLocked: false,
      swipeRejected: false,
      swipeShift: 0,
      replyTriggered: false,
      longPressFired: false,
      longPressTimer: 0,
      allowSwipeReply: !!(
        bubble.closest(".shop-company-chat-row.is-agent")
        || bubble.closest(".shop-company-chat-row.is-user")
      ),
      swipeReplyDirection: -1,
      doubleTapEligible: canUseMessageHeartShortcutTarget(event.target),
    };

    touchGesture.longPressTimer = window.setTimeout(function () {
      if (!touchGesture || touchGesture.messageId !== messageId) return;
      touchGesture.longPressFired = true;
      suppressTapUntil = Date.now() + 640;
      showMessageContextMenu(touchGesture.lastX, touchGesture.lastY, messageId, {
        touchGuard: true,
      });
    }, LONG_PRESS_MS);
  }, { passive: true });

  thread.addEventListener("touchmove", function (event) {
    if (event.defaultPrevented) {
      clearTouchGesture();
      return;
    }
    if (orderCardTouchPan) {
      if (event.touches.length !== 1) {
        clearOrderCardTouchPan();
        return;
      }
      const touch = event.touches[0];
      const x = Number(touch.clientX || 0);
      const y = Number(touch.clientY || 0);
      const dx = x - orderCardTouchPan.startX;
      const dy = y - orderCardTouchPan.startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!orderCardTouchPan.active) {
        if (absX < ORDER_CARD_TOUCH_PAN_START_PX && absY < ORDER_CARD_TOUCH_PAN_START_PX) return;
        if (absY > absX) {
          clearOrderCardTouchPan();
          return;
        }
        orderCardTouchPan.active = true;
        orderCardTouchPan.strip.classList.add("is-mouse-dragging");
      }

      event.preventDefault();
      const maxLeft = Math.max(0, orderCardTouchPan.strip.scrollWidth - orderCardTouchPan.strip.clientWidth);
      const nextLeft = Math.max(
        0,
        Math.min(maxLeft, orderCardTouchPan.startLeft - (dx * ORDER_CARD_TOUCH_PAN_FACTOR))
      );
      const prevLeft = Math.max(0, Number(orderCardTouchPan.strip.scrollLeft || 0));
      if (Math.abs(nextLeft - prevLeft) > 0.1) {
        orderCardTouchPan.strip.scrollLeft = nextLeft;
        orderCardTouchPan.didDrag = true;
      }
      return;
    }

    if (touchAttachmentTap && event.touches.length === 1) {
      const touch = event.touches[0];
      const dx = Math.abs(Number(touch.clientX || 0) - touchAttachmentTap.startX);
      const dy = Math.abs(Number(touch.clientY || 0) - touchAttachmentTap.startY);
      if (dx > CHAT_ATTACHMENT_TAP_MOVE_CANCEL_PX || dy > CHAT_ATTACHMENT_TAP_MOVE_CANCEL_PX) {
        touchAttachmentTap.moved = true;
      }
    }
    if (isFeedEdgeSpringTouchActive()) {
      clearTouchGesture();
      return;
    }
    if (!touchGesture || event.touches.length !== 1) return;

    const touch = event.touches[0];
    const dx = touch.clientX - touchGesture.startX;
    const dy = touch.clientY - touchGesture.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    touchGesture.lastX = touch.clientX;
    touchGesture.lastY = touch.clientY;

    if ((absX > LONG_PRESS_MOVE_CANCEL_PX || absY > LONG_PRESS_MOVE_CANCEL_PX) && touchGesture.longPressTimer) {
      clearTimeout(touchGesture.longPressTimer);
      touchGesture.longPressTimer = 0;
    }

    if (touchGesture.longPressFired) return;
    if (touchGesture.swipeRejected) return;
    if (touchGesture.allowSwipeReply !== true) return;

    if (!touchGesture.swipeLocked) {
      if (absX < 10 && absY < 10) return;
      if (absY > absX) {
        clearTouchGesture();
        return;
      }
      const direction = Number(touchGesture.swipeReplyDirection || 1);
      if ((dx * direction) <= 0) {
        clearTouchGesture();
        return;
      }
      touchGesture.swipeLocked = true;
    }

    event.preventDefault();
    const direction = Number(touchGesture.swipeReplyDirection || 1);
    const shiftAbs = Math.max(0, Math.min(96, Math.abs(dx)));
    const shift = shiftAbs * direction;
    touchGesture.swipeShift = shift;
    touchGesture.bubble.classList.add("is-swipe-active");
    touchGesture.bubble.style.transform = "translateX(" + shift + "px)";

    if (shiftAbs >= SWIPE_REPLY_TRIGGER && !touchGesture.replyTriggered) {
      touchGesture.replyTriggered = true;
      suppressTapUntil = Date.now() + 560;
      setReplyByMessage(touchGesture.messageId);
      if (navigator.vibrate && typeof navigator.vibrate === "function") {
        navigator.vibrate(14);
      }
    }
  }, { passive: false });

  thread.addEventListener("touchend", function (event) {
    if (orderCardTouchPan) {
      const state = orderCardTouchPan;
      const shouldSuppressClick = orderCardTouchPan.didDrag === true;
      clearOrderCardTouchPan({ suppressClick: shouldSuppressClick });
      if (!shouldSuppressClick) {
        let tappedOrderId = toPositiveOrderId(state && state.pressedOrderId);
        if (!tappedOrderId && event && event.changedTouches && event.changedTouches.length > 0) {
          const touch = event.changedTouches[0];
          const endTarget = document.elementFromPoint(
            Number(touch.clientX || 0),
            Number(touch.clientY || 0)
          );
          const endCard = endTarget && endTarget.closest
            ? endTarget.closest("[data-chat-order-card-id]")
            : null;
          tappedOrderId = toPositiveOrderId(
            endCard ? endCard.getAttribute("data-chat-order-card-id") : 0
          );
        }
        if (tappedOrderId) {
          suppressTapUntil = Math.max(suppressTapUntil, Date.now() + 320);
          openChatOrderDetailsView(tappedOrderId).catch(function () {});
        }
      }
      return;
    }
    if (touchAttachmentTap) {
      const duration = Date.now() - Number(touchAttachmentTap.startedAt || 0);
      const canOpen =
        !touchAttachmentTap.moved
        && duration > 0
        && duration <= CHAT_ATTACHMENT_TAP_MAX_MS
        && selectedMessageIds.size === 0
        && !!touchAttachmentTap.src;
      if (canOpen) {
        hideContextMenu();
        hideReactionBar();
        hideEmojiPopover();
        openMessageImageViewer(touchAttachmentTap.src, touchAttachmentTap.alt);
        suppressTapUntil = Math.max(suppressTapUntil, Date.now() + 320);
      }
      touchAttachmentTap = null;
    }
    if (!touchGesture) return;
    const finishedGesture = touchGesture;

    if (touchGesture.longPressTimer) {
      clearTimeout(touchGesture.longPressTimer);
      touchGesture.longPressTimer = 0;
    }

    if (Math.abs(Number(touchGesture.swipeShift || 0)) > 0 && touchGesture.bubble) {
      const bubble = touchGesture.bubble;
      bubble.classList.add("is-swipe-returning");
      bubble.style.transform = "";
      window.setTimeout(function () {
        bubble.classList.remove("is-swipe-active", "is-swipe-returning");
      }, 170);
    }

    if (touchGesture.longPressFired || touchGesture.replyTriggered) {
      suppressTapUntil = Math.max(suppressTapUntil, Date.now() + 420);
    }

    const canUseHeartDoubleTap = (
      selectedMessageIds.size === 0
      && finishedGesture.doubleTapEligible === true
      && !finishedGesture.longPressFired
      && !finishedGesture.replyTriggered
      && Math.abs(finishedGesture.lastX - finishedGesture.startX) <= HEART_DOUBLE_TAP_MOVE_PX
      && Math.abs(finishedGesture.lastY - finishedGesture.startY) <= HEART_DOUBLE_TAP_MOVE_PX
    );
    if (canUseHeartDoubleTap) {
      if (consumeMessageHeartDoubleTap(finishedGesture.messageId, {
        x: finishedGesture.lastX,
        y: finishedGesture.lastY,
      })) {
        suppressTapUntil = Math.max(suppressTapUntil, Date.now() + 420);
        toggleHeartReactionForMessage(finishedGesture.messageId);
      }
    } else {
      clearMessageHeartTap();
    }

    touchGesture = null;
  }, { passive: true });

  thread.addEventListener("touchcancel", function () {
    clearOrderCardTouchPan();
    touchAttachmentTap = null;
    clearTouchGesture();
  }, { passive: true });

  thread.addEventListener("mousedown", function (event) {
    if (event.button !== 0) return;
    const targetEl = event.target && event.target.closest ? event.target : null;
    if (!targetEl) return;
    const orderStrip = targetEl.closest(".shop-company-chat-order-card-strip");
    if (!orderStrip) return;
    const maxLeft = Math.max(0, orderStrip.scrollWidth - orderStrip.clientWidth);
    if (maxLeft <= 0) return;

    clearOrderCardMouseDrag();
    orderCardMouseDrag = {
      strip: orderStrip,
      startX: Number(event.clientX || 0),
      startY: Number(event.clientY || 0),
      startLeft: Math.max(0, Number(orderStrip.scrollLeft || 0)),
      active: false,
      didDrag: false,
    };
  });

  document.addEventListener("mousemove", function (event) {
    const state = orderCardMouseDrag;
    if (!state || !state.strip || !state.strip.isConnected) return;

    const dx = Number(event.clientX || 0) - state.startX;
    const dy = Number(event.clientY || 0) - state.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (!state.active) {
      if (absX < ORDER_CARD_MOUSE_DRAG_START_PX && absY < ORDER_CARD_MOUSE_DRAG_START_PX) return;
      if (absY > absX) {
        clearOrderCardMouseDrag();
        return;
      }
      state.active = true;
      state.strip.classList.add("is-mouse-dragging");
    }

    event.preventDefault();
    const maxLeft = Math.max(0, state.strip.scrollWidth - state.strip.clientWidth);
    const nextLeft = Math.max(0, Math.min(maxLeft, state.startLeft - (dx * ORDER_CARD_MOUSE_DRAG_FACTOR)));
    const prevLeft = Math.max(0, Number(state.strip.scrollLeft || 0));
    if (Math.abs(nextLeft - prevLeft) > 0.1) {
      state.strip.scrollLeft = nextLeft;
      state.didDrag = true;
    }
  });

  document.addEventListener("mouseup", function () {
    if (!orderCardMouseDrag) return;
    const shouldSuppressClick = orderCardMouseDrag.didDrag === true;
    clearOrderCardMouseDrag({ suppressClick: shouldSuppressClick });
  });

  thread.addEventListener("dragstart", function (event) {
    const targetEl = event.target && event.target.closest ? event.target : null;
    if (!targetEl) return;
    if (!targetEl.closest(".shop-company-chat-order-card-strip")) return;
    event.preventDefault();
  });

  thread.addEventListener("wheel", function (event) {
    const targetEl = event.target && event.target.closest ? event.target : null;
    if (!targetEl) return;
    const orderStrip = targetEl.closest(".shop-company-chat-order-card-strip");
    if (!orderStrip) return;

    const deltaX = Number(event.deltaX || 0);
    const deltaY = Number(event.deltaY || 0);
    if (Math.abs(deltaX) < 0.01 && Math.abs(deltaY) < 0.01) return;

    const prefersHorizontal = event.shiftKey || Math.abs(deltaX) > Math.abs(deltaY);
    if (prefersHorizontal) {
      const horizontalDelta = deltaX + (event.shiftKey ? deltaY : 0);
      const slowedDelta = horizontalDelta * ORDER_CARD_WHEEL_FACTOR;

      if (Math.abs(slowedDelta) >= 0.01) {
        const maxLeft = Math.max(0, orderStrip.scrollWidth - orderStrip.clientWidth);
        const prevLeft = Math.max(0, Number(orderStrip.scrollLeft || 0));
        const nextLeft = Math.max(0, Math.min(maxLeft, prevLeft + slowedDelta));
        if (Math.abs(nextLeft - prevLeft) > 0.1) {
          orderStrip.scrollLeft = nextLeft;
          event.preventDefault();
          return;
        }
      }
    }

    if (!prefersHorizontal) {
      const maxTop = Math.max(0, feed.scrollHeight - feed.clientHeight);
      if (maxTop <= 0) return;
      const prevTop = Math.max(0, Number(feed.scrollTop || 0));
      const nextTop = Math.max(0, Math.min(maxTop, prevTop + deltaY));
      if (Math.abs(nextTop - prevTop) < 0.1) return;
      feed.scrollTop = nextTop;
      event.preventDefault();
    }
  }, { passive: false });

  feed.addEventListener("wheel", function (event) {
    if (event.defaultPrevented) return;
    const targetEl = event.target && event.target.closest ? event.target : null;
    if (targetEl && targetEl.closest(".shop-company-chat-order-card-strip")) return;

    const deltaX = Number(event.deltaX || 0);
    const deltaY = Number(event.deltaY || 0);
    if (Math.abs(deltaY) < 0.01) return;
    if (Math.abs(deltaX) > Math.abs(deltaY)) return;

    const maxTop = Math.max(0, feed.scrollHeight - feed.clientHeight);
    if (maxTop <= 0) return;

    const prevTop = Math.max(0, Number(feed.scrollTop || 0));
    const nextTop = Math.max(0, Math.min(maxTop, prevTop + deltaY));
    if (Math.abs(nextTop - prevTop) < 0.1) return;
    feed.scrollTop = nextTop;
    event.preventDefault();
  }, { passive: false });

  feed.addEventListener("touchstart", function (event) {
    const touch = event && event.touches && event.touches.length === 1 ? event.touches[0] : null;
    if (touch) {
      feed.dataset.shortDownPullTouchId = String(touch.identifier);
      feed.dataset.shortDownPullStartX = String(Number(touch.clientX || 0));
      feed.dataset.shortDownPullStartY = String(Number(touch.clientY || 0));
    } else {
      feed.dataset.shortDownPullTouchId = "";
    }
    beginFeedEdgeSpringTouch(event);
  }, { passive: true });

  feed.addEventListener("touchmove", function (event) {
    if (event.defaultPrevented) return;
    if (isMobileChatViewport() && !isFeedVerticallyScrollable()) {
      const trackedId = String(feed.dataset.shortDownPullTouchId || "");
      const startX = Number(feed.dataset.shortDownPullStartX || 0);
      const startY = Number(feed.dataset.shortDownPullStartY || 0);
      let trackedTouch = null;
      const touchList = event.touches && event.touches.length ? event.touches : event.changedTouches;
      if (touchList && trackedId) {
        for (let i = 0; i < touchList.length; i += 1) {
          const t = touchList[i];
          if (String(t && t.identifier) === trackedId) {
            trackedTouch = t;
            break;
          }
        }
      }
      if (trackedTouch) {
        const dx = Number(trackedTouch.clientX || 0) - startX;
        const dy = Number(trackedTouch.clientY || 0) - startY;
        if (dy > 6 && Math.abs(dy) > Math.abs(dx)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
    }
    if (updateFeedEdgeSpringTouch(event)) return;
  }, { passive: false, capture: true });

  feed.addEventListener("touchend", function () {
    feed.dataset.shortDownPullTouchId = "";
    endFeedEdgeSpringTouch();
  }, { passive: true });

  feed.addEventListener("touchcancel", function () {
    feed.dataset.shortDownPullTouchId = "";
    endFeedEdgeSpringTouch({ immediate: true });
  }, { passive: true });

  reactionBar.addEventListener("click", function (event) {
    if (Date.now() < suppressTapUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const btn = event.target.closest("[data-reaction]");
    if (!btn) return;
    const reaction = String(btn.getAttribute("data-reaction") || "");
    if (!reaction) return;
    if (reaction === "__toggle_more__") {
      event.preventDefault();
      event.stopPropagation();
      hideContextMenu();
      const nextExpanded = !reactionBar.classList.contains("is-expanded");
      setReactionBarExpanded(nextExpanded);
      if (nextExpanded && reactionMessageId) {
        const anchor = thread.querySelector('[data-message-id="' + cssEscape(reactionMessageId) + '"]');
        if (anchor) positionReactionBar(anchor);
      }
      return;
    }
    if (!reactionMessageId) return;
    toggleReaction(reactionMessageId, reaction);
    hideContextMenu();
    hideReactionBar();
  });

  feed.addEventListener("scroll", function () {
    if (isFeedEdgeSpringTouchActive()) {
      return;
    }
    if (
      isAndroidMobileBrowser()
      && (
        overlay.classList.contains("is-mobile-keyboard-open")
        || hasFocusedChatTextInput()
        || isMobileKeyboardViewportCompressed(mobileKeyboardLastViewportBottom)
      )
    ) {
      setMobileKeyboardTrackedFeedBottomDistance(getFeedBottomDistanceSnapshot());
    }
    saveFeedScrollPosition();
    syncPendingFeedCountByViewport();
    scheduleVisibleChatReadSync();
    // iOS can emit a scroll event from the tiny finger movement that starts a
    // long press. The mobile context scene owns that gesture, so do not close
    // it immediately after it has opened.
    if (!mobileContextSceneState) {
      hideContextMenu();
    }
    if (!reactionBar.classList.contains("hidden")) {
      hideReactionBar();
    }
    if (
      !emojiPopover.classList.contains("hidden")
      && !emojiPopover.classList.contains("is-mobile-sheet")
    ) {
      hideEmojiPopover();
    }
    updateScrollDownButton();
    if (isFeedPinnedToBottom()) {
      clearPendingFeedNewCount();
    }
    if (feed.scrollTop <= 28) {
      loadOlderMessages(OLDER_BATCH, true);
    }
  });

  scrollDownBtn.addEventListener("click", function () {
    scrollToBottom(true);
  });

  document.addEventListener("click", function (event) {
    if (Date.now() < suppressTapUntil) {
      const insideOverlay = overlay.contains(event.target);
      if (insideOverlay) return;
    }

    const insideEmojiPopover = emojiPopover.contains(event.target);
    const insideEmojiBtn = emojiBtn.contains(event.target);
    if (!insideEmojiPopover && !insideEmojiBtn) {
      hideEmojiPopover();
    }

    if (contextMenuEl && !contextMenuEl.classList.contains("hidden")) {
      const insideMenu = contextMenuEl.contains(event.target);
      const insideBar = reactionBar.contains(event.target);
      if (!insideMenu && !insideBar) {
        hideContextMenu();
        hideReactionBar();
      }
      return;
    }

    if (!reactionBar.classList.contains("hidden")) {
      const insideBar = reactionBar.contains(event.target);
      const insideMessage = event.target.closest(".shop-company-chat-bubble") || event.target.closest(".shop-company-chat-reaction-pill");
      if (!insideBar && !insideMessage) {
        hideReactionBar();
      }
    }
  });

  document.addEventListener("contextmenu", function (event) {
    if (event.target && event.target.closest && event.target.closest(".shop-company-chat-attachment-image")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (thread && thread.contains(event.target)) {
      event.preventDefault();
    }
    if (!contextMenuEl || contextMenuEl.classList.contains("hidden")) return;
    const insideMenu = contextMenuEl.contains(event.target);
    const insideBar = reactionBar.contains(event.target);
    const insideMessage = event.target.closest(".shop-company-chat-bubble[data-message-id]");
    if (!insideMenu && !insideBar && !insideMessage) {
      hideContextMenu();
      hideReactionBar();
    }
  });

  if (!hardContextMenuBlockBound) {
    hardContextMenuBlockBound = true;
    window.addEventListener("contextmenu", function (event) {
      if (!isAndroidYandexBrowser()) return;
      if (!thread) return;
      const target = event.target;
      if (!target || !(target instanceof Element)) return;
      const inThread = thread.contains(target);
      const inContext = !!(contextMenuEl && contextMenuEl.contains(target));
      const inReactionBar = !!(reactionBar && reactionBar.contains(target));
      if (inThread && !inContext && !inReactionBar) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
  }

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    if (isMessageImageViewerOpen()) {
      event.preventDefault();
      closeMessageImageViewer();
      return;
    }
    if (pendingDeleteConfirm) {
      event.preventDefault();
      closeDeleteConfirm();
      return;
    }
    hideContextMenu();
    hideReactionBar();
    hideEmojiPopover();
    if (selectedMessageIds.size > 0) {
      clearSelectionMode();
      return;
    }
    if (replyDraft) clearReplyDraft();
    if (editingMessageId) {
      cancelEditingMessage();
      input.value = "";
      syncComposerRichPreview({});
    }
  });

  window.addEventListener("resize", function () {
    scheduleMobileKeyboardInsetSync();
    scheduleScrollDownComposerExtraOffsetSync();
    const feedBottomDistance = getFeedBottomDistanceSnapshot();
    hideContextMenu();
    hideReactionBar();
    const keepMobileEmojiSheetOpen = (
      isMobileChatViewport()
      && !emojiPopover.classList.contains("hidden")
      && emojiPopover.classList.contains("is-mobile-sheet")
      && !emojiPopover.classList.contains("is-attach-preview")
    );
    if (keepMobileEmojiSheetOpen) {
      requestAnimationFrame(function () {
        syncEmojiPickerViewportPosition();
        if (feedBottomDistance != null) stabilizeFeedBottomDistance(feedBottomDistance, 220);
      });
    } else {
      hideEmojiPopover();
    }
    clearTouchGesture();
    clearOrderCardMouseDrag();
    syncMessageImageViewerViewportMode();
    if (isMessageImageViewerOpen()) updateMessageImageViewerLayout();
    scheduleMobileKeyboardInsetSyncBurst();
    scheduleScrollDownComposerExtraOffsetSync();
  });

  window.addEventListener("blur", function () {
    clearOrderCardMouseDrag();
  });

  selectionCloseBtn.addEventListener("click", function () {
    clearSelectionMode();
  });

  selectionCopyBtn.addEventListener("click", function () {
    copySelectedMessages();
  });

  selectionDeleteBtn.addEventListener("click", function () {
    deleteSelectedMessages();
  });

  window.addEventListener('pageshow', function () { notificationPromptLeaving = false; });
  window.addEventListener('storage', function (event) {
    if (event.key === chatNotificationsStorageKey && event.newValue === '1' && 'Notification' in window && Notification.permission === 'granted' && notificationPermissionPromptOpen) window.AppModal.close('permission-granted-in-another-tab');
    if (event.key === webPushPermissionPromptStorageKey && event.newValue === notificationPromptLocalDay()) {
      clearTimeout(notificationPromptTimer);
      if (notificationPermissionPromptOpen) window.AppModal.close('declined-in-another-tab');
    }
  });
  window.shopCompanyChatNotifications = {
    orderPlaced: function (id) { clearNotificationOrderWait(); notificationCreatedOrderId = Number(id) || 0; },
    orderDetailsShown: notificationOrderDetailsShown,
    orderDetailsClosed: notificationOrderDetailsClosed,
    isEnabled: isChatNotificationsEnabled,
    setEnabled: setChatNotificationsEnabled,
    getPreferences: getWebPushPreferences,
    getOrderStatuses: getWebPushOrderStatuses,
    savePreferences: saveWebPushPreferences,
    getStatus: function () {
      return {
        supported: isWebPushSupported(),
        secureContext: isWebPushSecureContext(),
        permission: "Notification" in window ? String(Notification.permission || "default") : "unsupported",
      };
    },
  };
  if (!isChatNotificationsEnabled() && (!('Notification' in window) || Notification.permission !== 'default')) {
    unsubscribeWebPushNotifications().catch(function () {});
  }

  startImportantMessagesUpdates();
  window.addEventListener('pagehide',stopImportantMessagesUpdates);
  window.addEventListener('pageshow',()=>{startImportantMessagesUpdates();void loadImportantMessages().catch(console.error);});
  void loadImportantMessages().catch(console.error);
  syncServerChatIdentity();
})();

