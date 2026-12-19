(function () {
  'use strict';

  let scrollController;
  let gCount = 0;
  let keyDownTimer = null;
  let inputRequested = false;
  let conversationPath = globalThis.location.pathname;
  let suppressComposerFocus = false;

  const composerSelector = '#prompt-textarea, [aria-label="ChatGPT に聞く"]';

  const blurComposer = () => {
    const active = document.activeElement;
    if (suppressComposerFocus && active?.closest?.(composerSelector)) {
      active.blur();
    }
  };

  const checkConversationPath = () => {
    const path = globalThis.location.pathname;
    if (path === conversationPath) {
      return;
    }

    // 会話を開いた直後は、入力操作があるまで自動フォーカスを解除する。
    suppressComposerFocus = /^\/(?:c|uc)\/[^/]+/.test(path);
    scrollController?.abort();
    conversationPath = path;
    blurComposer();
  };

  const requestInput = () => {
    // 定期確認より先にキー操作が来た場合も、最新の URL を反映する。
    checkConversationPath();
    suppressComposerFocus = false;
    inputRequested = true;
  };

  const keyActions = {
    j: (e) => scroll(e, 100),
    k: (e) => scroll(e, -100),
    g: (e) => scrollToTop(e),
    'shift+g': () => scrollToBottom(),
    i: (e) => changeToInsertMode(e),
    s: (e) => changeToInsertMode(e),
    'ctrl+d': (e) => scroll(e, 500),
    'ctrl+u': (e) => scroll(e, -500),
    'ctrl+w': () => {}, // 画面を閉じないため
    'ctrl+r': () => location.reload(),
    F12: 'passthrough', // DevTools を開くため,
  };

  const submitEvents = new WeakSet();

  const attachEvent = (e) => {
    scrollController?.abort();
    if (submitEvents.has(e)) return;
    const placeholder = e.srcElement.placeholder;
    if (placeholder != null && placeholder.indexOf('検索') >= 0) {
      return;
    }

    if (e.target.getAttribute('aria-label') == 'ChatGPT に聞く') {
      editAction(e);
    } else {
      normalAction(e);
    }
  };

  const editAction = (e) => {
    if (e.isComposing) {
      return;
    }

    if (e.key == 'Escape') {
      e.target.blur();
      return;
    }

    if (e.ctrlKey && e.key == 'm') {
      dispatchEvent(e, 'Enter');
      return;
    }

    if (e.key != 'Enter' && e.key != ']') {
      return;
    }

    if (e.shiftKey) {
      return;
    }

    if (!e.ctrlKey) {
      dispatchEvent(e, 'Enter');
      return;
    }

    e.preventDefault();
    e.stopImmediatePropagation();
    // ChatGPT 標準の Enter 処理に送信と下書きの消去を任せる。
    const submitEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      bubbles: true,
      cancelable: true,
    });
    submitEvents.add(submitEvent);
    e.target.dispatchEvent(submitEvent);
    if (submitEvent.defaultPrevented) e.target.blur();
  };

  const normalAction = (e) => {
    const id = getKeyId(e);
    const action = keyActions[id];

    if (!action) {
      return;
    }

    if (action === 'passthrough') {
      return;
    }

    e.stopImmediatePropagation();
    e.preventDefault();
    action(e);
  };

  const scroll = (e, value) => {
    const container = getScrollContainer();
    if (container) {
      if (value < 0) notifyUpwardScroll(container, value);
      container.scrollTop += value;
    }
  };

  // 位置を変更する前に、末尾への自動追従を管理するページ側へ上方向の操作を伝える。
  const notifyUpwardScroll = (container, deltaY) => {
    container.dispatchEvent(
      new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })
    );
  };

  const scrollToTop = (e) => {
    // Vim-like: "gg" to go to top
    gCount += 1;

    if (gCount === 2) {
      gCount = 0;
      clearTimeout(keyDownTimer);
      const container = getConversationScrollContainer();
      if (!container) {
        globalThis.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }

      notifyUpwardScroll(container, -container.scrollHeight);
      const controller = startScrollTracking();
      const path = globalThis.location.pathname;
      const followTop = () => {
        if (!container.isConnected || globalThis.location.pathname !== path) {
          controller.abort();
          return;
        }
        container.scrollTo({
          top: -container.scrollHeight,
          behavior: 'instant',
        });
      };
      // 履歴の追加でブラウザーが表示位置を補正したら、再び先頭へ移動する。
      const target =
        container === document.scrollingElement ? document : container;
      target.addEventListener('scroll', followTop, {
        signal: controller.signal,
      });
      followTop();
      return;
    }

    clearTimeout(keyDownTimer);
    // 許容時間をやや長めにして実運用で反応しやすくする
    keyDownTimer = setTimeout(() => {
      gCount = 0;
    }, 800);
  };

  const getKeyId = (e) => {
    const isChar = typeof e.key === 'string' && e.key.length === 1;
    const base = isChar ? e.key.toLowerCase() : e.key;

    const mods = [];
    if (e.ctrlKey) mods.push('ctrl');
    if (e.altKey) mods.push('alt');
    if (e.shiftKey) mods.push('shift');
    if (e.metaKey) mods.push('meta');

    return mods.length ? `${mods.join('+')}+${base}` : base;
  };

  const getConversationScrollContainer = () => {
    // 長いコードブロックよりも、メッセージ全体を包むスクロール領域を優先する。
    let container = document.querySelector(
      '[data-message-author-role]'
    )?.parentElement;
    while (
      container &&
      !(
        container.scrollHeight > container.clientHeight &&
        ['auto', 'scroll'].includes(getComputedStyle(container).overflowY)
      )
    ) {
      container = container.parentElement;
    }
    return container ?? getScrollContainer() ?? document.scrollingElement;
  };

  const startScrollTracking = () => {
    const controller = new AbortController();
    scrollController = controller;
    const stop = () => controller.abort();
    for (const type of ['wheel', 'pointerdown', 'touchstart']) {
      globalThis.addEventListener(type, stop, {
        capture: true,
        passive: true,
        signal: controller.signal,
      });
    }

    return controller;
  };

  const scrollToBottom = () => {
    const container = getConversationScrollContainer();
    if (!container) return;
    const controller = startScrollTracking();
    const path = globalThis.location.pathname;
    let settledSince = performance.now();
    const deadline = settledSince + 3000;
    // 末尾付近の追加描画で高さが変わったら、新しい末尾まで移動する。
    const followBottom = () => {
      if (controller.signal.aborted) return;
      const now = performance.now();
      if (
        !container.isConnected ||
        globalThis.location.pathname !== path ||
        now >= deadline
      ) {
        controller.abort();
        return;
      }
      if (
        container.scrollHeight - container.clientHeight - container.scrollTop >
        1
      ) {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'instant',
        });
        settledSince = now;
      }
      if (now - settledSince >= 500) {
        controller.abort();
        return;
      }
      requestAnimationFrame(followBottom);
    };
    followBottom();
  };

  const getTextArea = () => {
    // 会話内の文書編集欄を除き、画面内のチャット入力欄だけを対象にする。
    for (const ele of document.querySelectorAll(composerSelector)) {
      if (
        !ele.isContentEditable &&
        !ele.matches('textarea:enabled:read-write')
      ) {
        continue;
      }
      if (
        !ele.checkVisibility({
          visibilityProperty: true,
          opacityProperty: true,
        })
      ) {
        continue;
      }

      // 入力欄の位置とサイズを取得する。座標は表示領域の左上が基準。
      const rect = ele.getBoundingClientRect();
      // 幅と高さがあり、画面内に一部でも表示されている入力欄を返す。
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.left < globalThis.innerWidth &&
        rect.top < globalThis.innerHeight
      ) {
        return ele;
      }
    }
    return null;
  };

  const changeToInsertMode = (e) => {
    const ele = getTextArea();
    // 入力欄がまだ生成されていない場合などは、フォーカスせずに終了する。
    if (!ele) {
      return;
    }
    requestInput();
    ele.focus();
    // 実際にフォーカスされた要素が select() に対応していれば、内容を選択する。
    if (document.activeElement.select) {
      document.activeElement.select();
    }
    // 読み取り専用でなければ、選択を解除して現在行の右端へカーソルを移す。
    if (!document.activeElement.hasAttribute('readonly')) {
      document.getSelection()?.modify('move', 'right', 'lineboundary');
    }
  };

  const dispatchEvent = (e, key) => {
    e.preventDefault();

    let newEvent = new KeyboardEvent('keydown', {
      key: key,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    e.target.dispatchEvent(newEvent);
  };

  const getSafeQuerySelector = (el) => {
    if (el.id) {
      return `#${CSS.escape(el.id)}`;
    }

    const parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      const parent = el.parentElement;
      if (!parent) break;

      const index = Array.from(parent.children).indexOf(el) + 1;
      parts.unshift(`${el.tagName.toLowerCase()}:nth-child(${index})`);
      el = parent;
    }

    return parts.join(' > ');
  };

  const getScrollContainer = () => {
    const pane =
      Array.from(document.querySelectorAll('main, main *'))
        .filter((element) => {
          const overflowY = getComputedStyle(element).overflowY;
          return (
            element.scrollHeight > element.clientHeight &&
            (overflowY === 'auto' || overflowY === 'scroll')
          );
        })
        .sort(
          (a, b) =>
            b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight)
        )[0] ?? null;

    if (pane != null) {
      return pane;
    }

    const first = Array.from(document.querySelectorAll('*')).find(
      (e) => e.scrollTop !== 0
    );

    return first;
  };

  globalThis.addEventListener('keydown', attachEvent, { capture: true });
  globalThis.addEventListener(
    'focusin',
    () => {
      // URL 更新直後や、入力欄の差し替え後のフォーカスにも対応する。
      checkConversationPath();
      blurComposer();
    },
    { capture: true }
  );
  // pushState / replaceState による変更も、ページ側の実装に依存せず検知する。
  globalThis.setInterval(checkConversationPath, 100);
  globalThis.addEventListener(
    'pointerdown',
    (e) => {
      // クリックによるフォーカス移動より先に、入力開始を記録する。
      if (e.target?.closest?.(composerSelector)) {
        requestInput();
      }
    },
    { capture: true }
  );
  let initialized = false;

  let iniFunc = () => {
    if (initialized) {
      return;
    }

    let textEle = getTextArea();
    if (textEle == null) {
      setTimeout(() => iniFunc(), 500);
      return;
    }

    if (location.href.includes('prompt=') || location.href.includes('q=')) {
      if (textEle.innerText == '') {
        setTimeout(() => iniFunc(), 500);
        return;
      }
      document.querySelector('#composer-submit-button').click();
    }

    if (!inputRequested) {
      document.activeElement.blur();
    }
    initialized = true;
  };

  setTimeout(() => iniFunc(), 500);
})();
