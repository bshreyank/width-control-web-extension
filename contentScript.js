/* contentScript.js
   - Detects .model-response-text elements that also have an attribute starting with "_ngcontent-"
   - Uses MutationObserver to watch DOM changes
   - Injects a floating slider near the element for direct control
   - Listens for messages from popup: { action: 'setWidth', value: number } and { action: 'getState' }
*/

(() => {
  const MIN = 100;
  const MAX = 200;
  const DEFAULT = 100;

  // store widths per element (weak map)
  const elementState = new WeakMap();

  // Keep track of floating sliders we create, keyed by element
  const sliderMap = new WeakMap();

  // debounce helper
  const debounce = (fn, wait = 50) => {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), wait);
    };
  };

  // Utility: detect if element has any _ngcontent-* attribute
  function hasNgContentAttr(el) {
    for (const { name } of Array.from(el.attributes || [])) {
      if (name.startsWith('_ngcontent-')) return true;
    }
    return false;
  }

  // Apply width (percentage) to element
  function applyWidth(el, percent) {
    if (!el) return;
    // clamp
    const p = Math.max(MIN, Math.min(MAX, Number(percent) || DEFAULT));
    // Store the explicitly applied width on elementState
    elementState.set(el, p);
    // Important: set box-sizing to content-box to better control width if required.
    // Use inline style to be robust.
    el.style.boxSizing = el.style.boxSizing || 'border-box';
    el.style.width = p + '%';
    // Optional: mark element so we can find it later if needed
    el.dataset._modelResponseWidthControlled = 'true';
    // If slider exists, update its value
    const slider = sliderMap.get(el);
    if (slider) slider.value = String(p);
  }

  // Find target elements in a root node (document or added subtree)
  function findTargetElements(root = document) {
    // get all elements with class model-response-text
    const els = Array.from(root.querySelectorAll('.model-response-text'));
    return els.filter(hasNgContentAttr);
  }

  // Create a floating slider for an element
  function createFloatingSliderForElement(el) {
    if (sliderMap.has(el)) return sliderMap.get(el).wrapper; // already created

    const wrapper = document.createElement('div');
    wrapper.className = 'mrw-slider-wrapper';
    wrapper.style.position = 'absolute';
    wrapper.style.zIndex = 2147483647; // max z-index so it's visible
    wrapper.style.padding = '6px';
    wrapper.style.borderRadius = '8px';
    wrapper.style.boxShadow = '0 6px 18px rgba(0,0,0,0.18)';
    wrapper.style.background = 'white';
    wrapper.style.fontFamily = 'system-ui,Segoe UI,Roboto,Arial';
    wrapper.style.display = 'flex';
    wrapper.style.alignItems = 'center';
    wrapper.style.gap = '8px';
    wrapper.style.pointerEvents = 'auto';

    const label = document.createElement('span');
    label.textContent = 'Width';
    label.style.fontSize = '12px';
    label.style.userSelect = 'none';

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(MIN);
    input.max = String(MAX);
    input.value = String(elementState.get(el) ?? DEFAULT);
    input.step = '1';
    input.style.width = '140px';
    input.title = 'Adjust width % (100-200)';

    const val = document.createElement('span');
    val.textContent = input.value + '%';
    val.style.fontSize = '12px';
    val.style.minWidth = '40px';
    val.style.textAlign = 'right';

    wrapper.appendChild(label);
    wrapper.appendChild(input);
    wrapper.appendChild(val);
    document.body.appendChild(wrapper);

    // reposition function
    function position() {
      try {
        const rect = el.getBoundingClientRect();
        const top = window.scrollY + Math.max(0, rect.top - wrapper.offsetHeight - 8);
        const left = window.scrollX + Math.min(
          rect.right - wrapper.offsetWidth,
          Math.max(rect.left, rect.left)
        );
        wrapper.style.top = `${top}px`;
        wrapper.style.left = `${left}px`;
      } catch (e) {
        // in case element removed
        wrapper.style.display = 'none';
      }
    }

    const debouncedPosition = debounce(position, 40);
    // initial position
    position();

    // update position on scroll/resize
    const scrollHandler = debouncedPosition;
    window.addEventListener('scroll', scrollHandler, { passive: true });
    window.addEventListener('resize', debouncedPosition);

    // input handler
    input.addEventListener('input', (ev) => {
      const v = Number(input.value);
      val.textContent = `${v}%`;
      applyWidth(el, v);
      // optionally store in chrome.storage so popup can retrieve (done here)
      try {
        chrome.storage.local.set({ lastWidth: v });
      } catch (err) {
        // ignore if not available
      }
    });

    // If the element is removed, remove slider
    const removalObserver = new MutationObserver((mutations) => {
      if (!document.contains(el)) {
        removalObserver.disconnect();
        window.removeEventListener('scroll', scrollHandler);
        window.removeEventListener('resize', debouncedPosition);
        wrapper.remove();
        sliderMap.delete(el);
      }
    });
    removalObserver.observe(document.documentElement, { childList: true, subtree: true });

    // Save references
    sliderMap.set(el, { input, wrapper, label, val, position });

    // reposition periodically to follow layout changes
    const followInterval = setInterval(() => {
      if (!document.contains(el)) {
        clearInterval(followInterval);
      } else {
        position();
      }
    }, 300);

    return wrapper;
  }

  // Apply control to all targets found (ensures idempotence)
  function applyControlsToTargets(root = document) {
    const targets = findTargetElements(root);
    for (const el of targets) {
      // If we haven't set a width before, default to DEFAULT
      if (!elementState.has(el)) {
        // try to read computed width style if inline, or default
        const existing = el.style.width || elementState.get(el) || DEFAULT;
        elementState.set(el, Number(existing) || DEFAULT);
      }
      createFloatingSliderForElement(el);
      applyWidth(el, elementState.get(el));
    }
  }

  // Observe DOM for changes
  const observer = new MutationObserver((mutations) => {
    let touched = false;
    for (const m of mutations) {
      // if nodes added, check them
      if (m.addedNodes?.length) {
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          // if node itself matches or contains target elements
          if (node.matches?.('.model-response-text') && hasNgContentAttr(node)) {
            applyControlsToTargets(node);
          } else {
            // check contained nodes
            const found = findTargetElements(node);
            if (found.length) applyControlsToTargets(node);
          }
        }
        touched = true;
      }
      // attribute changes might add/remove _ngcontent attr or class
      if (m.type === 'attributes' && m.target instanceof Element) {
        const target = m.target;
        if (target.matches('.model-response-text') && hasNgContentAttr(target)) {
          applyControlsToTargets(document);
          touched = true;
        }
      }
    }
    if (touched) {
      // extra safeguard: reapply to entire document with debounce
      debouncedApplyAll();
    }
  });

  const debouncedApplyAll = debounce(() => applyControlsToTargets(document), 120);

  // Start observing document body
  try {
    observer.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'] // observe class changes (and attribute changes via other observation triggers on subtree)
    });
  } catch (err) {
    // fallback if document not yet ready
    console.warn('mrw: mutation observer init failed', err);
  }

  // initial apply
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => applyControlsToTargets(document));
  } else {
    applyControlsToTargets(document);
  }

  // Listen for messages from popup
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.action === 'setWidth') {
      // apply to all currently controlled elements
      const width = Number(msg.value) || DEFAULT;
      const targets = findTargetElements(document);
      for (const el of targets) applyWidth(el, width);
      // store last width
      chrome.storage.local.set({ lastWidth: width }, () => {});
      sendResponse({ ok: true, appliedTo: targets.length });
      return true; // indicate async response possible
    }
    if (msg.action === 'getState') {
      const targets = findTargetElements(document);
      const widths = targets.map(el => ({ width: elementState.get(el) || DEFAULT, hasNg: hasNgContentAttr(el) }));
      // reply with first width if exists
      const reply = {
        count: targets.length,
        firstWidth: widths.length ? widths[0].width : (DEFAULT),
        widths
      };
      sendResponse(reply);
      return true;
    }
  });

})();
