// Content script injected on demand into the active tab (and its iframes).
// Reads form metadata, runs deterministic engine, fills inputs using framework-safe events,
// and highlights filled vs pending required fields. Never submits forms or touches CAPTCHAs/passwords.

(function () {
  'use strict';

  if (window.__jobAutofillLoaded) return;
  window.__jobAutofillLoaded = true;

  const MARK_ATTR = 'data-job-autofill-mark';
  const CV_MARK_ATTR = 'data-job-autofill-cv-mark';
  const TOAST_ID = 'job-autofill-toast-root';
  const FIELD_PROVENANCE = new WeakMap();
  const EXPANDED_SECTIONS = new WeakSet();
  const atsCaptureState = {
    active: false,
    baseline: null,
    lastSnapshot: null,
    sawActivity: false,
    lastActivityAt: 0,
    mutatedCount: 0,
    userTouchedDuringCapture: new WeakSet()
  };
  let extensionWritingEl = null;

  function getEventControlTarget(event) {
    if (!event) return null;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
    const target = path && path.length > 0 ? path[0] : event.target;
    if (!target || target.nodeType !== 1) return null;
    const tag = target.tagName ? target.tagName.toLowerCase() : '';
    if (tag === 'input' && (target.type || '').toLowerCase() !== 'file') return target;
    if (tag === 'textarea' || tag === 'select') return target;
    return null;
  }

  function getControlTrackedValue(el) {
    if (!el) return '';
    if (el.tagName === 'SELECT') return String(el.value || '').trim();
    if (el.type === 'checkbox' || el.type === 'radio') return String(Boolean(el.checked));
    return String(el.value || '').trim();
  }

  function markUserEditedElement(el) {
    if (!el || el === extensionWritingEl) return;
    if (atsCaptureState.active) {
      atsCaptureState.userTouchedDuringCapture.add(el);
    }
    FIELD_PROVENANCE.set(el, {
      origin: 'user',
      value: getControlTrackedValue(el),
      userTouched: true,
      unreadableState: false
    });
  }

  function recordExtensionFill(el, info) {
    if (!el) return;
    FIELD_PROVENANCE.set(el, Object.assign({
      origin: 'extension',
      value: getControlTrackedValue(el),
      userTouched: false,
      unreadableState: false
    }, info || {}));
  }

  function wasFilledByExtension(el) {
    if (!el) return false;
    const entry = FIELD_PROVENANCE.get(el);
    return Boolean(entry && entry.origin === 'extension' && !entry.userTouched);
  }

  function wasFilledByExtensionUnreadable(el) {
    if (!el) return false;
    const entry = FIELD_PROVENANCE.get(el);
    return Boolean(entry && entry.origin === 'extension' && !entry.userTouched && entry.unreadableState);
  }

  function recordExtensionGroupFill(elements, containerEl, info) {
    const list = Array.isArray(elements) ? elements : [];
    for (const el of list) {
      recordExtensionFill(el, info);
    }
    if (containerEl && info && info.unreadableState) {
      recordExtensionFill(containerEl, info);
    }
  }

  function wasGroupFilledByExtension(elements, containerEl) {
    const list = Array.isArray(elements) ? elements : [];
    if (list.some((el) => wasFilledByExtension(el))) return true;
    if (containerEl && wasFilledByExtensionUnreadable(containerEl)) return true;
    return false;
  }

  document.addEventListener('input', (event) => {
    if (!event || !event.isTrusted) return;
    const target = getEventControlTarget(event);
    if (target) markUserEditedElement(target);
  }, true);

  document.addEventListener('change', (event) => {
    if (!event || !event.isTrusted) return;
    const target = getEventControlTarget(event);
    if (target) markUserEditedElement(target);
  }, true);

  function getFieldProvenance(el, currentVal) {
    if (!el) {
      return { fromAtsParser: false, origin: 'unknown', parsedValue: '', userTouched: false };
    }
    const entry = FIELD_PROVENANCE.get(el);
    if (!entry) {
      return { fromAtsParser: false, origin: 'unknown', parsedValue: '', userTouched: false };
    }
    const curr = String(currentVal || '').trim();
    if (entry.origin === 'ats_parser') {
      if (entry.userTouched || entry.value !== curr) {
        // Value changed after the ATS parser wrote it (including programmatic/non-trusted edits)
        FIELD_PROVENANCE.set(el, {
          origin: 'user',
          value: curr,
          userTouched: true
        });
        return { fromAtsParser: false, origin: 'user', parsedValue: '', userTouched: true };
      }
      return {
        fromAtsParser: true,
        origin: 'ats_parser',
        parsedValue: entry.value,
        userTouched: false
      };
    }
    return {
      fromAtsParser: false,
      origin: entry.origin || 'unknown',
      parsedValue: '',
      userTouched: Boolean(entry.userTouched)
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  const FORM_CONTROL_SELECTOR =
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="file"]):not([type="password"]), ' +
    'textarea, select, [aria-haspopup="listbox"], [role="combobox"], input[aria-autocomplete="list"], input[aria-autocomplete="both"]';

  function querySelectorAllDeep(rootNode, selector) {
    const results = [];
    const seen = new Set();
    const visit = (node) => {
      if (!node || typeof node.querySelectorAll !== 'function') return;
      for (const el of node.querySelectorAll(selector)) {
        if (!seen.has(el)) {
          seen.add(el);
          results.push(el);
        }
      }
      if (node.shadowRoot) {
        visit(node.shadowRoot);
      }
      for (const el of node.querySelectorAll('*')) {
        if (el.shadowRoot) {
          visit(el.shadowRoot);
        }
      }
    };
    visit(rootNode || document);
    return results;
  }

  function getParentAcrossShadow(node) {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    const parent = node.parentNode;
    if (parent && parent.nodeType === 11 && parent.host) {
      return parent.host;
    }
    return null;
  }

  function closestAcrossShadow(el, selector) {
    let curr = el;
    while (curr && curr.nodeType === 1) {
      if (typeof curr.matches === 'function' && curr.matches(selector)) {
        return curr;
      }
      curr = getParentAcrossShadow(curr);
    }
    return null;
  }

  function containsAcrossShadow(container, target) {
    if (!container || !target) return false;
    if (typeof container.contains === 'function' && container.contains(target)) return true;
    let curr = target;
    while (curr) {
      if (curr === container) return true;
      curr = getParentAcrossShadow(curr);
    }
    return false;
  }

  function isAutocompleteHost(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const hasPopup = (el.getAttribute('aria-haspopup') || '').toLowerCase();
    const cls = (typeof el.className === 'string' ? el.className : '').toLowerCase();
    return (
      role === 'combobox' ||
      hasPopup === 'listbox' ||
      /autocomplete|typeahead/.test(tag) ||
      /\b(?:autocomplete|typeahead)\b/.test(cls)
    );
  }

  function isCustomSelectControl(el) {
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const hasPopup = (el.getAttribute('aria-haspopup') || '').toLowerCase();
    const ariaAutocomplete = (el.getAttribute('aria-autocomplete') || '').toLowerCase();
    const autoId = (el.getAttribute('data-automation-id') || '').toLowerCase();
    const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
    const shadowHost = root && root.nodeType === 11 ? root.host : null;
    return (
      role === 'combobox' ||
      hasPopup === 'listbox' ||
      (tag === 'input' && (ariaAutocomplete === 'list' || ariaAutocomplete === 'both')) ||
      (tag === 'input' && type === 'search') ||
      (tag === 'input' && (
        autoId === 'searchbox' ||
        Boolean(closestAcrossShadow(el, '[data-automation-id="multiselectInputContainer"], spl-autocomplete, oc-autocomplete, [class*="autocomplete" i], [class*="typeahead" i]'))
      )) ||
      (tag === 'input' && Boolean(shadowHost && isAutocompleteHost(shadowHost)))
    );
  }

  function isElementVisible(el, allowReadOnly) {
    if (!el || el.disabled) return false;
    if (el.readOnly && !allowReadOnly) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.closest('[hidden], .iti__hide, [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findElementById(id, contextEl) {
    if (!id) return null;
    const root = contextEl && typeof contextEl.getRootNode === 'function' ? contextEl.getRootNode() : document;
    if (root && typeof root.getElementById === 'function') {
      const found = root.getElementById(id);
      if (found) return found;
    }
    return document.getElementById(id);
  }

  function getTextFromIds(idList, contextEl) {
    if (!idList) return '';
    const ids = idList.trim().split(/\s+/).filter(Boolean);
    return ids
      .map((id) => {
        const node = findElementById(id, contextEl);
        if (!node) return '';
        if (ids.length > 1 && contextEl && node === contextEl) return '';
        return getCleanNodeText(node, null);
      })
      .filter(Boolean)
      .join(' ');
  }

  function getVisibleDescribedByText(el) {
    if (!el || typeof el.getAttribute !== 'function') return '';
    const idList = el.getAttribute('aria-describedby');
    if (!idList) return '';
    const ids = idList.trim().split(/\s+/).filter(Boolean);
    return ids
      .map((id) => {
        const node = findElementById(id, el);
        if (!node || node === el) return '';
        if (isSfElementHidden(node)) return '';
        return getCleanNodeText(node, el);
      })
      .filter(Boolean)
      .join(' ');
  }

  const BLOCK_TEXT_TAGS = new Set([
    'DIV', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'LABEL', 'LEGEND',
    'TR', 'TD', 'TH', 'DT', 'DD', 'UL', 'OL', 'BR', 'HR'
  ]);

  function getCleanNodeText(node, excludeEl, options) {
    if (!node) return '';
    const includeShadow = Boolean(options && options.includeShadow);
    const excludeSet = excludeEl ? new Set([excludeEl]) : null;
    const stripControls = Boolean(
      excludeEl ||
      (typeof node.querySelector === 'function' &&
        node.querySelector('input, select, textarea, button, [role="combobox"]'))
    );
    const chunks = [];
    const walk = (curr) => {
      if (!curr) return;
      if (excludeSet && excludeSet.has(curr)) return;
      if (curr.nodeType === 3) {
        chunks.push(curr.nodeValue || '');
        return;
      }
      if (curr.nodeType !== 1) return;
      const tag = (curr.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE') return;
      if (curr !== node && (curr.getAttribute && curr.getAttribute('role') === 'tooltip')) return;
      if (
        stripControls &&
        curr !== node &&
        (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON' ||
          curr.getAttribute('role') === 'combobox')
      ) {
        return;
      }
      if (tag === 'BR') {
        chunks.push(' ');
        return;
      }
      if (tag === 'SLOT' && typeof curr.assignedNodes === 'function') {
        const assigned = curr.assignedNodes({ flatten: true });
        if (assigned && assigned.length > 0) {
          for (const assignedNode of assigned) {
            walk(assignedNode);
          }
          return;
        }
      }
      const isBlock = curr !== node && BLOCK_TEXT_TAGS.has(tag);
      if (isBlock) chunks.push(' ');
      if (includeShadow && curr.shadowRoot) {
        for (let child = curr.shadowRoot.firstChild; child; child = child.nextSibling) {
          walk(child);
        }
      }
      for (let child = curr.firstChild; child; child = child.nextSibling) {
        walk(child);
      }
      if (isBlock) {
        chunks.push(' ');
      } else if (curr !== node && curr.nextSibling && curr.nextSibling.nodeType === 1) {
        const ownTxt = (curr.textContent || '').trim();
        if (ownTxt.length > 0 && ownTxt.length <= 3) {
          chunks.push(' ');
        }
      }
    };
    walk(node);
    return chunks.join('').replace(/\s+/g, ' ').trim();
  }

  function findLabelForInput(el) {
    if (!el) return null;
    if (el.id) {
      const root = typeof el.getRootNode === 'function' ? el.getRootNode() : document;
      const sel = `label[for="${CSS.escape(el.id)}"]`;
      const local = root && typeof root.querySelector === 'function' ? root.querySelector(sel) : null;
      if (local) return local;
      const docHit = document.querySelector(sel);
      if (docHit) return docHit;
    }
    return el.closest('label');
  }

  function isVisuallyTinyOrClipped(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.opacity === '0' || style.display === 'none' || style.visibility === 'hidden') return true;
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)') return true;
    const rect = el.getBoundingClientRect();
    return rect.width <= 2 || rect.height <= 2;
  }

  function getChoiceProxyElement(el) {
    if (!el) return null;
    const lbl = findLabelForInput(el);
    if (lbl && isElementVisible(lbl, true)) return lbl;
    let curr = el.parentElement;
    for (let depth = 0; depth < 3 && curr && curr !== document.body; depth++) {
      const rawControls = curr.querySelectorAll(
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"]'
      );
      if (rawControls.length > 1) break;
      if (rawControls.length === 1 && rawControls[0] === el && isElementVisible(curr, true)) {
        const txt = getCleanNodeText(curr, el);
        if (txt && txt.length <= 180) return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  function isChoiceInputAvailable(el) {
    if (!el || el.disabled) return false;
    if (el.closest('[hidden], .iti__hide')) return false;
    if (isElementVisible(el, true)) return true;
    const proxy = getChoiceProxyElement(el);
    return Boolean(proxy && isElementVisible(proxy, true));
  }

  function isControlAvailable(el) {
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();
    if (tag === 'input' && (type === 'radio' || type === 'checkbox')) {
      return isChoiceInputAvailable(el);
    }
    return isElementVisible(el, isCustomSelectControl(el));
  }

  function hasFormControls(node) {
    return Boolean(
      node &&
      node.querySelector(
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"], [role="radio"]'
      )
    );
  }

  const NON_FILE_FORM_CONTROL_SELECTOR =
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="file"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"], [role="radio"]';

  function countNonFileFormControls(node) {
    if (!node) return 0;
    const matches = querySelectorAllDeep(node, NON_FILE_FORM_CONTROL_SELECTOR);
    let count = 0;
    for (const c of matches) {
      if (isControlAvailable(c) || (c.getAttribute('role') === 'radio' && isElementVisible(c, true))) {
        count++;
      }
    }
    return count;
  }

  function countFormControls(node) {
    if (!node) return 0;
    const matches = node.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"], [role="radio"]'
    );
    let count = 0;
    for (const c of matches) {
      if (isControlAvailable(c) || (c.getAttribute('role') === 'radio' && isElementVisible(c, true))) {
        count++;
      }
    }
    return count;
  }

  function hasCompetingFormControls(node) {
    if (!node) return false;
    const matches = node.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"], [role="radio"]'
    );
    for (const c of matches) {
      const tag = c.tagName.toLowerCase();
      const type = (c.type || '').toLowerCase();
      if (tag === 'input' && type === 'checkbox') {
        if (isElementVisible(c, true) && !isVisuallyTinyOrClipped(c)) return true;
        continue;
      }
      if (isControlAvailable(c) || (c.getAttribute('role') === 'radio' && isElementVisible(c, true))) {
        return true;
      }
    }
    return false;
  }

  function extractLabelText(el) {
    const parts = [];
    const type = (el.type || '').toLowerCase();
    const isChoiceInput = el.tagName.toLowerCase() === 'input' && (type === 'radio' || type === 'checkbox');
    const isFileInput = el.tagName.toLowerCase() === 'input' && type === 'file';

    if (el.id) {
      const root = typeof el.getRootNode === 'function' ? el.getRootNode() : document;
      const sel = `label[for="${CSS.escape(el.id)}"]`;
      const explicit = (root && typeof root.querySelector === 'function' ? root.querySelector(sel) : null) || document.querySelector(sel);
      if (explicit) {
        const txt = getCleanNodeText(explicit, el);
        if (txt) parts.push(txt);
      }
    }

    const wrappingLabel = closestAcrossShadow(el, 'label');
    if (wrappingLabel) {
      const txt = getCleanNodeText(wrappingLabel, el);
      if (txt && !parts.includes(txt)) parts.push(txt);
    }

    const labelledBy = getTextFromIds(el.getAttribute('aria-labelledby'), el);
    if (labelledBy && !parts.includes(labelledBy)) parts.push(labelledBy);

    // If inside a Web Component ShadowRoot, inspect the host's explicit label attributes
    if (parts.length === 0) {
      let hostCheck = el;
      for (let h = 0; h < 3 && hostCheck; h++) {
        const root = typeof hostCheck.getRootNode === 'function' ? hostCheck.getRootNode() : null;
        if (!root || root.nodeType !== 11 || !root.host) break;
        const host = root.host;
        const hostLabel = (
          host.getAttribute('label') ||
          host.getAttribute('aria-label') ||
          host.getAttribute('data-label') ||
          ''
        ).trim();
        if (hostLabel) {
          parts.push(hostLabel);
          break;
        }
        const hostLabelledBy = getTextFromIds(host.getAttribute('aria-labelledby'), host);
        if (hostLabelledBy) {
          parts.push(hostLabelledBy);
          break;
        }
        if (host.id) {
          const hRoot = typeof host.getRootNode === 'function' ? host.getRootNode() : document;
          const hSel = `label[for="${CSS.escape(host.id)}"]`;
          const explicitHostLabel =
            (hRoot && typeof hRoot.querySelector === 'function' ? hRoot.querySelector(hSel) : null) ||
            document.querySelector(hSel);
          if (explicitHostLabel) {
            const txt = getCleanNodeText(explicitHostLabel, host);
            if (txt) {
              parts.push(txt);
              break;
            }
          }
        }
        hostCheck = host;
      }
    }

    // For choice options (radio/checkbox), inspect the local option wrapper(s) or following sibling before falling back
    if (parts.length === 0 && isChoiceInput) {
      let curr = el;
      for (let depth = 0; depth < 3 && curr && curr.parentElement && curr.parentElement !== document.body; depth++) {
        const parent = curr.parentElement;
        if (countFormControls(parent) === 1) {
          const ownText = getCleanNodeText(parent, el);
          if (ownText && ownText.length <= 400) {
            parts.push(ownText);
            break;
          }
          curr = parent;
        } else {
          let sib = curr.nextSibling;
          while (sib) {
            if (sib.nodeType === 3) {
              const txt = (sib.nodeValue || '').trim().replace(/\s+/g, ' ');
              if (txt && txt.length <= 400) {
                parts.push(txt);
                break;
              }
            } else if (sib.nodeType === 1) {
              if (hasFormControls(sib) || sib.tagName === 'INPUT') break;
              const txt = getCleanNodeText(sib, null);
              if (txt && txt.length <= 400) {
                parts.push(txt);
                break;
              }
            }
            sib = sib.nextSibling;
          }
          break;
        }
      }
    }

    // If a custom dropdown wraps or replaces a hidden <select id="...">, reuse its label[for]
    if (parts.length === 0 && isCustomSelectControl(el)) {
      let hiddenParent = el.parentElement;
      for (let d = 0; d < 3 && hiddenParent; d++) {
        if (countFormControls(hiddenParent) > 1) break;
        const hiddenSelect = hiddenParent.querySelector('select[id]');
        if (hiddenSelect && hiddenSelect !== el && !isElementVisible(hiddenSelect, true)) {
          const root = typeof hiddenSelect.getRootNode === 'function' ? hiddenSelect.getRootNode() : document;
          const sel = `label[for="${CSS.escape(hiddenSelect.id)}"]`;
          const explicit = (root && typeof root.querySelector === 'function' ? root.querySelector(sel) : null) || document.querySelector(sel);
          if (explicit) {
            const txt = getCleanNodeText(explicit, hiddenSelect);
            if (txt) {
              parts.push(txt);
              break;
            }
          }
        }
        hiddenParent = hiddenParent.parentElement;
      }
    }

    // Inspect single-control local wrappers before falling back to shared siblings/containers
    if (parts.length === 0 && !isChoiceInput) {
      let secondaryFallback = '';
      let parent = getParentAcrossShadow(el);
      let prevChild = el;
      for (let depth = 0; depth < 8 && parent; depth++) {
        const hasMultipleFileInputs =
          isFileInput && querySelectorAllDeep(parent, 'input[type="file"]:not([disabled])').length > 1;
        const competingControls = isFileInput ? countNonFileFormControls(parent) : countFormControls(parent);
        if (competingControls > 1 || hasMultipleFileInputs) {
          // Flat multi-control container: inspect immediately preceding non-control siblings
          let sib = prevChild && prevChild.previousElementSibling ? prevChild.previousElementSibling : el.previousElementSibling;
          for (let s = 0; s < 3 && sib; s++) {
            if (hasFormControls(sib)) break;
            const txt = getCleanNodeText(sib, null);
            if (txt && txt.length > 1 && txt.length <= 200) {
              parts.push(txt);
              break;
            }
            sib = sib.previousElementSibling;
          }
          break;
        }

        const primaryLabels = parent.querySelectorAll(
          'label, legend, [data-automation-id*="label"], .label, .application-label, .question-title, h3, h4, h5'
        );
        let found = false;
        for (const lbl of primaryLabels) {
          if (containsAcrossShadow(lbl, el) || hasFormControls(lbl)) continue;
          const txt = getCleanNodeText(lbl, null);
          if (txt && txt.length <= 200) {
            parts.push(txt);
            found = true;
            break;
          }
        }
        if (found) break;

        const parentPrev = parent.previousElementSibling;
        if (parentPrev && !hasFormControls(parentPrev)) {
          const txt = getCleanNodeText(parentPrev, null);
          if (txt && txt.length > 1 && txt.length <= 200) {
            parts.push(txt);
            break;
          }
        }

        if (!secondaryFallback) {
          const secondaryLabels = parent.querySelectorAll('p, span, strong');
          for (const lbl of secondaryLabels) {
            if (containsAcrossShadow(lbl, el) || hasFormControls(lbl)) continue;
            const cls = (typeof lbl.className === 'string' ? lbl.className : '').toLowerCase();
            if (/placeholder|single[-_]?value|indicator|arrow|caret/.test(cls)) continue;
            const txt = getCleanNodeText(lbl, null);
            if (
              txt &&
              txt.length > 1 &&
              txt.length <= 200 &&
              !/^(select|choose|selecciona|elige|please select|type to search|search)\b/i.test(txt)
            ) {
              secondaryFallback = txt;
              break;
            }
          }
        }

        prevChild = parent;
        parent = getParentAcrossShadow(parent);
      }

      if (parts.length === 0 && secondaryFallback) {
        parts.push(secondaryFallback);
      }
    }

    // Fallback: inspect nearest ATS form field wrapper if it wraps a single control or has a field-level label
    if (parts.length === 0 && !isChoiceInput) {
      const container = closestAcrossShadow(
        el,
        '[data-automation-id*="formField"], .field, .form-field, .form-group, .application-question, [role="group"], fieldset, [class*="field" i], [class*="question" i], [data-testid*="field"]'
      );
      if (container && !(isFileInput && querySelectorAllDeep(container, 'input[type="file"]:not([disabled])').length > 1)) {
        const labelEl = container.querySelector('label, legend, [data-automation-id*="label"], .label, .application-label, h3, h4');
        if (labelEl && !containsAcrossShadow(labelEl, el) && !hasFormControls(labelEl)) {
          const txt = getCleanNodeText(labelEl, null);
          if (txt) parts.push(txt);
        }
      }
    }

    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function findLowestCommonAncestor(elements) {
    if (!Array.isArray(elements) || elements.length === 0) return null;
    if (elements.length === 1) return elements[0].parentElement;
    const ancestors = [];
    let cur = elements[0].parentElement;
    while (cur) {
      ancestors.push(cur);
      cur = cur.parentElement;
    }
    for (const anc of ancestors) {
      if (elements.every((el) => anc.contains(el))) {
        return anc;
      }
    }
    return null;
  }

  function containsOtherFormControls(container, groupElements) {
    if (!container) return false;
    const set = new Set(groupElements || []);
    const groupHasCheckboxes = (groupElements || []).some(
      (g) => g && g.tagName && g.tagName.toLowerCase() === 'input' && (g.type || '').toLowerCase() === 'checkbox'
    );
    const allControls = container.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="file"]):not([type="password"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"], [role="radio"]'
    );
    for (const ctrl of allControls) {
      if (set.has(ctrl)) continue;
      if (groupElements.some((g) => g.contains(ctrl) || ctrl.contains(g))) continue;
      if (
        !groupHasCheckboxes &&
        ctrl.tagName.toLowerCase() === 'input' &&
        (ctrl.type || '').toLowerCase() === 'checkbox' &&
        (!isElementVisible(ctrl, true) || isVisuallyTinyOrClipped(ctrl))
      ) {
        continue;
      }
      if (isControlAvailable(ctrl) || (ctrl.getAttribute('role') === 'radio' && isElementVisible(ctrl, true))) {
        return true;
      }
    }
    return false;
  }

  function extractChoiceGroupLabel(elements) {
    const list = Array.isArray(elements) ? elements.filter(Boolean) : [elements].filter(Boolean);
    if (list.length === 0) return '';
    const first = list[0];

    const optionLabelNodes = new Set();
    const optionTexts = new Set();
    for (const item of list) {
      const lbl = findLabelForInput(item);
      if (lbl) optionLabelNodes.add(lbl);
      const wrap = item.closest && item.closest('label');
      if (wrap) optionLabelNodes.add(wrap);
      const txt = getCleanNodeText(lbl || item, item).toLowerCase();
      if (txt) optionTexts.add(txt);
    }

    const isOptionRelated = (node) => {
      if (!node) return false;
      if (optionLabelNodes.has(node)) return true;
      for (const lbl of optionLabelNodes) {
        if (lbl.contains(node)) return true;
      }
      return list.some((item) => node === item || node.contains(item) || item.contains(node));
    };

    const isValidPromptText = (txt) => {
      if (!txt || txt.length < 2 || txt.length > 800) return false;
      if (/^(\*|required|optional|obligatorio|opcional)$/i.test(txt)) return false;
      if (/^(?:question|pregunta|q|step|paso)?\s*#?\d+(?:\s*(?:of|de|\/)\s*\d+)?\.?$/i.test(txt)) return false;
      if (/^\d+\s*[.):->]+$/i.test(txt)) return false;
      if (optionTexts.has(txt.toLowerCase())) return false;
      if (isOptionOnlyGroupLabel(txt)) return false;
      return true;
    };

    const isBeforeFirst = (cand) => {
      if (!cand || cand === first) return false;
      return Boolean(cand.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
    };

    const collectPreFirstText = (container) => {
      const parts = [];
      let stop = false;
      const walk = (node) => {
        if (stop || !node) return;
        if (node === first || isOptionRelated(node)) {
          stop = true;
          return;
        }
        if (node.nodeType === 3) {
          parts.push(node.nodeValue || '');
          return;
        }
        if (node.nodeType !== 1) return;
        const tag = (node.tagName || '').toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return;
        if (node !== container) {
          if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return;
          const st = window.getComputedStyle(node);
          if (st.display === 'none' || st.visibility === 'hidden') return;
          if (hasFormControls(node)) {
            if (node.contains(first)) {
              for (let ch = node.firstChild; ch && !stop; ch = ch.nextSibling) {
                walk(ch);
              }
            }
            return;
          }
        }
        const isBlock = node !== container && BLOCK_TEXT_TAGS.has(tag);
        if (isBlock) parts.push(' ');
        for (let ch = node.firstChild; ch && !stop; ch = ch.nextSibling) {
          walk(ch);
        }
        if (isBlock) {
          parts.push(' ');
        } else if (node !== container && node.nextSibling && node.nextSibling.nodeType === 1) {
          const ownTxt = (node.textContent || '').trim();
          if (ownTxt.length > 0 && ownTxt.length <= 4) {
            parts.push(' ');
          }
        }
      };
      walk(container);
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    };

    const findPromptInsideContainer = (container, preferNearestBeforeFirst) => {
      if (!container) return '';
      const labelledBy = getTextFromIds(container.getAttribute('aria-labelledby'), container);
      if (isValidPromptText(labelledBy)) return labelledBy;
      const ariaLbl = (container.getAttribute('aria-label') || '').trim();
      if (isValidPromptText(ariaLbl)) return ariaLbl;

      const isSingleQuestion = list.length > 0 && !containsOtherFormControls(container, list);
      if (isSingleQuestion) {
        const combined = collectPreFirstText(container);
        if (isValidPromptText(combined)) return combined;
      }

      let prevControlBeforeFirst = null;
      if (!isSingleQuestion) {
        const allCtrls = container.querySelectorAll(
          'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"], [role="radio"]'
        );
        const listSet = new Set(list);
        for (const c of allCtrls) {
          if (listSet.has(c) || list.some((g) => g.contains(c) || c.contains(g))) continue;
          if (!isControlAvailable(c) && c.getAttribute('role') !== 'radio') continue;
          if (isBeforeFirst(c)) {
            prevControlBeforeFirst = c;
          }
        }
      }
      const isAfterPrevControl = (cand) => {
        if (!prevControlBeforeFirst) return true;
        return Boolean(prevControlBeforeFirst.compareDocumentPosition(cand) & Node.DOCUMENT_POSITION_FOLLOWING);
      };
      const belongsToOtherOption = (cand) => {
        if (!cand || cand.nodeType !== 1) return false;
        const ownerLbl = cand.closest ? cand.closest('label') : null;
        if (ownerLbl && !isOptionRelated(ownerLbl)) {
          if (hasFormControls(ownerLbl)) return true;
          const forId = ownerLbl.getAttribute('for');
          if (forId && findElementById(forId, ownerLbl)) return true;
        }
        if (prevControlBeforeFirst) {
          const prevLi = prevControlBeforeFirst.closest ? prevControlBeforeFirst.closest('li') : null;
          if (prevLi && prevLi.contains(cand) && !prevLi.contains(first)) return true;
        }
        return false;
      };

      const primaryCands = Array.from(
        container.querySelectorAll(
          'legend, .question-title, .application-label, [data-automation-id*="label"], .label, label, h1, h2, h3, h4, h5, h6'
        )
      );
      if (preferNearestBeforeFirst) primaryCands.reverse();
      for (const cand of primaryCands) {
        if (isOptionRelated(cand) || hasFormControls(cand) || belongsToOtherOption(cand) || !isBeforeFirst(cand) || !isAfterPrevControl(cand)) continue;
        const txt = getCleanNodeText(cand, null);
        if (isValidPromptText(txt)) return txt;
      }

      const secondaryCands = Array.from(container.querySelectorAll('p, strong, span, div'));
      if (preferNearestBeforeFirst) secondaryCands.reverse();
      for (const cand of secondaryCands) {
        if (isOptionRelated(cand) || hasFormControls(cand) || belongsToOtherOption(cand) || !isBeforeFirst(cand) || !isAfterPrevControl(cand)) continue;
        const hasChildPrompt = Array.from(cand.children || []).some((ch) => {
          if (isOptionRelated(ch) || hasFormControls(ch) || belongsToOtherOption(ch) || !isBeforeFirst(ch)) return false;
          return isValidPromptText(getCleanNodeText(ch, null));
        });
        if (hasChildPrompt) continue;
        const txt = getCleanNodeText(cand, null);
        if (isValidPromptText(txt)) return txt;
      }

      const directBefore = [];
      for (let ch = container.firstChild; ch; ch = ch.nextSibling) {
        if (ch === first || (ch.nodeType === 1 && ch.contains(first))) break;
        if (ch.nodeType === 3) {
          const t = (ch.nodeValue || '').trim();
          if (t) directBefore.push(t);
        } else if (ch.nodeType === 1 && !hasFormControls(ch) && !isOptionRelated(ch) && !belongsToOtherOption(ch) && isAfterPrevControl(ch)) {
          const t = getCleanNodeText(ch, null);
          if (t) directBefore.push(t);
        }
      }
      const directTxt = directBefore.join(' ').replace(/\s+/g, ' ').trim();
      if (isValidPromptText(directTxt)) return directTxt;
      return '';
    };

    const explicitContainer = first.closest(
      'fieldset, [role="radiogroup"], [role="group"], .application-question, ' +
      '[data-automation-id*="formField"], .field, .form-field, .form-group, ' +
      '[class*="question" i], [data-testid*="question" i], [data-testid*="field" i]'
    );
    if (
      explicitContainer &&
      list.every((el) => explicitContainer.contains(el)) &&
      !containsOtherFormControls(explicitContainer, list)
    ) {
      const hit = findPromptInsideContainer(explicitContainer, false);
      if (hit) return hit;
      const role = (explicitContainer.getAttribute('role') || '').toLowerCase();
      if (role === 'radiogroup' || role === 'group') {
        const prev = explicitContainer.previousElementSibling;
        if (prev && !hasFormControls(prev) && !isOptionRelated(prev)) {
          const prevTxt = getCleanNodeText(prev, null);
          if (isValidPromptText(prevTxt)) return prevTxt;
        }
      }
    }

    const lca = list.length > 1 ? findLowestCommonAncestor(list) : first.parentElement;
    let curr = lca;
    for (let depth = 0; depth < 7 && curr && curr !== document.body; depth++) {
      if (containsOtherFormControls(curr, list)) break;
      const hit = findPromptInsideContainer(curr, false);
      if (hit) return hit;

      const prev = curr.previousElementSibling;
      if (prev && prev.tagName !== 'H1' && !hasFormControls(prev) && !isOptionRelated(prev)) {
        const prevTxt = getCleanNodeText(prev, null);
        if (isValidPromptText(prevTxt)) return prevTxt;
      }
      curr = curr.parentElement;
    }

    if (explicitContainer && list.every((el) => explicitContainer.contains(el))) {
      const fallbackHit = findPromptInsideContainer(explicitContainer, true);
      if (fallbackHit) return fallbackHit;
      if (!containsNonChoiceFormControls(explicitContainer)) {
        const firstContainerCtrl = explicitContainer.querySelector(
          'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"], [role="radio"]'
        );
        const headerCands = explicitContainer.querySelectorAll(
          'legend, .application-label, .question-title, [data-automation-id*="label"]'
        );
        for (const cand of headerCands) {
          if (isOptionRelated(cand) || hasFormControls(cand)) continue;
          if (
            firstContainerCtrl &&
            !(cand.compareDocumentPosition(firstContainerCtrl) & Node.DOCUMENT_POSITION_FOLLOWING)
          ) {
            continue;
          }
          const txt = getCleanNodeText(cand, null);
          if (isValidPromptText(txt)) return txt;
        }
      }
    }

    return '';
  }

  function extractGroupLabel(el) {
    const type = (el.type || '').toLowerCase();
    const isChoiceControl = type === 'radio' || type === 'checkbox';
    if (isChoiceControl) {
      return extractChoiceGroupLabel([el]);
    }
    const fieldset = el.closest('fieldset, [role="radiogroup"], [role="group"], .application-question');
    if (!fieldset) return '';
    const candidates = fieldset.querySelectorAll('legend, .question-title');
    for (const legend of candidates) {
      if (legend && !legend.contains(el) && !hasFormControls(legend)) {
        const txt = getCleanNodeText(legend, null);
        if (txt) return txt;
      }
    }
    return '';
  }

  function looksLikePlaceholderText(currentText, labelText, engine) {
    if (!currentText) return true;
    const norm = engine ? engine.normalizeText : (s) => String(s || '').trim().toLowerCase();
    const normCurrent = norm(currentText);
    const normLabel = norm(labelText);
    return (
      /^(-+\s*)?(select|choose|selecciona|elige|please|pick|--+|—|\.\.\.|search|type to search)/i.test(currentText) ||
      /^(0|no)\s+items?\s+selected\b/i.test(currentText) ||
      (Boolean(normLabel) && normCurrent === normLabel)
    );
  }

  function extractCurrentValue(el, tag, type, isCustomSelect, labelText, engine) {
    if (!el) return '';
    if (tag === 'select') {
      if (el.multiple || !isSelectFilled(el)) return '';
      const opt = el.options[el.selectedIndex];
      return opt ? (opt.textContent || opt.value || '').trim() : '';
    }
    if (isCustomSelect) {
      const txt = getCustomSelectText(el);
      return looksLikePlaceholderText(txt, labelText, engine) ? '' : txt;
    }
    if (tag === 'input') {
      if (type === 'checkbox' || type === 'radio') return '';
      return (el.value || '').trim();
    }
    return '';
  }

  function isFieldLevelHeading(headingEl, sectionRoot) {
    if (!headingEl || headingEl.tagName === 'LEGEND') return false;
    const parent = headingEl.parentElement;
    if (!parent || parent === sectionRoot) return false;
    return countFormControls(parent) === 1;
  }

  function extractSectionContext(el, sectionIdMap) {
    if (!el) return { sectionHeader: '', sectionKey: '' };
    let sectionAnc = null;
    let curr = getParentAcrossShadow(el);
    while (curr && curr !== document.body && curr !== document.documentElement) {
      const tag = curr.tagName;
      const role = (curr.getAttribute('role') || '').toLowerCase();
      const autoId = (curr.getAttribute('data-automation-id') || '').toLowerCase();
      if (
        tag === 'SECTION' ||
        tag === 'FIELDSET' ||
        tag === 'FORM' ||
        role === 'region' ||
        autoId.includes('section')
      ) {
        sectionAnc = curr;
        break;
      }
      if (
        !sectionAnc &&
        countFormControls(curr) > 1 &&
        (curr.querySelector('h1, h2, h3, h4, h5, h6, legend') ||
          (curr.previousElementSibling && /^H[1-6]$/.test(curr.previousElementSibling.tagName)))
      ) {
        sectionAnc = curr;
        break;
      }
      curr = getParentAcrossShadow(curr);
    }
    if (!sectionAnc) {
      sectionAnc = el.form || document.body;
    }

    let sectionHeader = '';
    if (sectionAnc) {
      const headings = sectionAnc.querySelectorAll('h1, h2, h3, h4, h5, h6, legend');
      for (const h of headings) {
        if (h.contains(el) || hasFormControls(h)) continue;
        if (isFieldLevelHeading(h, sectionAnc)) continue;
        if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
          const txt = getCleanNodeText(h, null);
          if (txt && txt.length <= 160) {
            sectionHeader = txt;
          }
        }
      }
      if (!sectionHeader) {
        const labelled = getTextFromIds(sectionAnc.getAttribute('aria-labelledby'), sectionAnc);
        const ariaLbl = (sectionAnc.getAttribute('aria-label') || '').trim();
        const prev = sectionAnc.previousElementSibling;
        const prevHeading = prev && /^H[1-6]$/.test(prev.tagName) ? getCleanNodeText(prev, null) : '';
        sectionHeader = labelled || ariaLbl || prevHeading || '';
      }
    }

    let secId = '';
    if (sectionAnc && sectionIdMap) {
      if (!sectionIdMap.has(sectionAnc)) {
        sectionIdMap.set(sectionAnc, 'sec:' + (sectionIdMap._nextId = (sectionIdMap._nextId || 0) + 1));
      }
      secId = sectionIdMap.get(sectionAnc);
    }
    const sectionKey = secId || sectionHeader ? `${secId}|${sectionHeader.toLowerCase()}` : '';
    return { sectionHeader, sectionKey };
  }

  function hasAdjacentPhoneCountryCode(el) {
    let parent = el.parentElement;
    for (let depth = 0; depth < 6 && parent && parent !== document.body; depth++) {
      const telInputs = Array.from(parent.querySelectorAll('input[type="tel"]')).filter((t) => isElementVisible(t, true));
      if (telInputs.length > 1) break;

      const itiBtn = parent.querySelector('.iti__selected-flag, .iti__selected-country');
      if (itiBtn) {
        // If intl-tel-input is showing the unselected globe icon, keep +34 so it auto-detects the country
        if (itiBtn.querySelector('.iti__globe')) {
          return false;
        }
        return true;
      }
      if (
        parent.querySelector(
          '.PhoneInputCountry, [data-automation-id*="countryPhoneCode"], [data-automation-id*="phoneCode"], ' +
          '[class*="countryCode" i], [class*="country-code" i], [class*="dialCode" i], [class*="dial-code" i]'
        )
      ) {
        return true;
      }
      const selects = parent.querySelectorAll(
        'select, [role="combobox"], [aria-haspopup="listbox"], button, [data-automation-id*="selectedItem"]'
      );
      for (const s of selects) {
        if (s === el || s.contains(el) || el.contains(s)) continue;
        if (s.closest('.iti__country-list, .iti__dropdown-content, [role="listbox"]')) continue;
        const rawTxt =
          (s.textContent || '') + ' ' +
          (s.getAttribute('aria-label') || '') + ' ' +
          (s.getAttribute('name') || '') + ' ' +
          (s.id || '') + ' ' +
          (s.getAttribute('data-automation-id') || '');
        const txt = rawTxt.toLowerCase();
        if (/sin prefijo|sin codigo de pais|without country code|without prefix|no prefix/.test(txt)) continue;
        if (
          /\+\d{1,4}\b/.test(txt) ||
          /[\u{1F1E6}-\u{1F1FF}]{2}/u.test(rawTxt) ||
          txt.includes('country code') ||
          txt.includes('phone code') ||
          txt.includes('dial code') ||
          txt.includes('calling code') ||
          txt.includes('codigo de pais') ||
          txt.includes('prefijo') ||
          txt.includes('indicativo')
        ) {
          return true;
        }
      }
      parent = parent.parentElement;
    }
    return false;
  }

  function hasRelatedPhoneCountryCode(phoneIndex, descriptors, classifications) {
    const phoneItem = descriptors[phoneIndex];
    if (!phoneItem) return false;
    if (hasAdjacentPhoneCountryCode(phoneItem.el)) return true;

    const phoneEl = phoneItem.el;
    const phoneForm = phoneEl.form || null;
    const phoneIndicesInScope = [];
    for (let k = 0; k < classifications.length; k++) {
      if (classifications[k] === 'phone') {
        const kForm = descriptors[k].el.form || null;
        if (phoneForm === kForm) phoneIndicesInScope.push(k);
      }
    }

    for (let j = 0; j < classifications.length; j++) {
      if (classifications[j] !== 'phoneCountryCode') continue;
      const codeEl = descriptors[j].el;
      if ((codeEl.form || null) !== phoneForm) continue;
      if (phoneIndicesInScope.length <= 1) return true;
      if (Math.abs(phoneIndex - j) <= 2) {
        const lca = findLowestCommonAncestor([phoneEl, codeEl]);
        const otherPhoneInside = lca && phoneIndicesInScope.some((k) => k !== phoneIndex && lca.contains(descriptors[k].el));
        if (!otherPhoneInside) return true;
      }
    }
    return false;
  }

  function isDatePickerInput(el) {
    if (!el || el.nodeType !== 1) return false;
    return Boolean(
      (el.classList && el.classList.contains('flatpickr-input')) ||
      (el.getAttribute('aria-haspopup') || '').toLowerCase() === 'grid' ||
      closestAcrossShadow(el, 'spl-date-picker, spl-date-field, oc-datepicker')
    );
  }

  function setNativeValue(el, value) {
    extensionWritingEl = el;
    try {
      const isDatePicker = isDatePickerInput(el);
      if (isDatePicker && typeof el.focus === 'function') {
        el.focus();
      }
      const tag = el.tagName.toLowerCase();
      const proto = tag === 'textarea'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(el, value);
      } else {
        el.value = value;
      }
      if (el._valueTracker && typeof el._valueTracker.setValue === 'function') {
        el._valueTracker.setValue('__job_autofill_prev__');
      }
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      if (isDatePicker) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, composed: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, composed: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, composed: true }));
      } else {
        el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
      }
    } finally {
      extensionWritingEl = null;
    }
    FIELD_PROVENANCE.set(el, {
      origin: 'extension',
      value: String(el.value || value || '').trim(),
      userTouched: false
    });
  }

  function setSelectValue(el, resolved, engine) {
    const opts = Array.from(el.options).map((o) => ({
      el: o,
      value: o.value,
      text: o.textContent.trim(),
      disabled: o.disabled
    }));

    if (el.multiple) {
      let matches = [];
      if (resolved.optionGroups && typeof engine.pickOptionsFromGroups === 'function') {
        matches = engine.pickOptionsFromGroups(opts, resolved.optionGroups);
      } else {
        const list = resolved.optionCandidates && resolved.optionCandidates.length
          ? resolved.optionCandidates
          : [resolved.value];
        matches = engine.pickMatchingOptions(opts, list);
      }
      if (!matches.length) return { ok: false, isSubstitution: false, matchedText: '' };
      extensionWritingEl = el;
      try {
        for (const m of matches) {
          if (m.el) m.el.selected = true;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
      } finally {
        extensionWritingEl = null;
      }
      const joined = matches.map((m) => m.text || m.value).filter(Boolean).join(', ');
      recordExtensionFill(el, { value: joined });
      return {
        ok: true,
        isSubstitution: false,
        matchedText: joined
      };
    }

    const matchRes = pickOptionMatchWithMeta(opts, resolved, engine);
    const match = matchRes && matchRes.match;
    if (!match) return { ok: false, isSubstitution: false, matchedText: '' };

    extensionWritingEl = el;
    try {
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
      if (descriptor && typeof descriptor.set === 'function') {
        descriptor.set.call(el, match.value);
      } else {
        el.value = match.value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
    } finally {
      extensionWritingEl = null;
    }
    const matchedText = String(match.text || match.value || '').trim();
    recordExtensionFill(el, { value: matchedText });
    return {
      ok: true,
      isSubstitution: Boolean(matchRes.isSubstitution),
      matchedText
    };
  }

  function isSelectFilled(el) {
    if (!el) return false;
    if (el.multiple) {
      return Array.from(el.selectedOptions || []).some((opt) => !opt.disabled && Boolean((opt.value || '').trim()));
    }
    if (el.selectedIndex < 0) return false;
    const selectedOpt = el.options[el.selectedIndex];
    if (!selectedOpt || selectedOpt.disabled) return false;
    const val = (selectedOpt.value || '').trim();
    const txt = (selectedOpt.textContent || '').trim();
    if (!val) return false;
    if (
      /^(select\s+(an?\s+option|one|yes\s+or\s+no|your\b|pronouns|gender|country|\.\.\.)|choose\s+(an?\s+option|one|your\b|\.\.\.)|selecciona|elige|please\s+select|--+\s*select|--+\s*choose|—|\.\.\.)/i.test(
        txt
      )
    ) {
      return false;
    }
    if (/^(select|choose|--)$/i.test(txt) && /^(?:-1|0|none|null|placeholder|default|select|choose)$/i.test(val)) {
      return false;
    }
    return true;
  }

  function getCustomSelectText(el) {
    if (el.tagName.toLowerCase() === 'input') {
      const inputVal = (el.value || '').trim();
      if (inputVal) return inputVal;
      const wrapper = el.closest('.select__control, [class*="control" i], [data-automation-id*="select"], [data-automation-id="multiselectInputContainer"]');
      if (wrapper) {
        const singleVal = wrapper.querySelector(
          '.select__single-value, [class*="singleValue" i], [class*="single-value" i], [class*="selectedValue" i], [data-automation-id="selectedItem"]'
        );
        if (singleVal) return (singleVal.textContent || '').trim();
        const multiVals = wrapper.querySelectorAll(
          '.select__multi-value__label, .MuiChip-label, .choices__item--selectable, [data-automation-id="selectedItemList"] li, [class*="multiValue" i] [class*="label" i]'
        );
        if (multiVals.length > 0) {
          const joined = Array.from(multiVals)
            .map((n) => (n.textContent || '').trim())
            .filter(Boolean)
            .join(', ');
          if (joined) return joined;
        }
      }
      const formField = el.closest('[data-automation-id*="formField"]');
      if (formField && countFormControls(formField) === 1) {
        const selected = formField.querySelector('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"]');
        if (selected) return (selected.textContent || '').trim();
      }
      return '';
    }
    return (el.textContent || el.value || '').trim();
  }

  function clickLikeUser(target) {
    if (!target) return;
    const evtOpts = { bubbles: true, composed: true, cancelable: true, view: window, button: 0, buttons: 1 };
    if (typeof PointerEvent === 'function') {
      target.dispatchEvent(new PointerEvent('pointerdown', evtOpts));
    }
    target.dispatchEvent(new MouseEvent('mousedown', evtOpts));
    if (typeof PointerEvent === 'function') {
      target.dispatchEvent(new PointerEvent('pointerup', evtOpts));
    }
    target.dispatchEvent(new MouseEvent('mouseup', evtOpts));
    target.click();
  }

  function setInputValueKeepFocus(inputEl, val) {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(inputEl, val);
    } else {
      inputEl.value = val;
    }
    if (inputEl._valueTracker && typeof inputEl._valueTracker.setValue === 'function') {
      inputEl._valueTracker.setValue('__job_autofill_prev__');
    }
    if (typeof InputEvent === 'function') {
      inputEl.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          composed: true,
          cancelable: true,
          data: val,
          inputType: val ? 'insertText' : 'deleteContentBackward'
        })
      );
    } else {
      inputEl.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }
    inputEl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  const CUSTOM_OPTION_SELECTOR =
    '[role="option"], [data-automation-id="promptOption"], .select__option, [class*="select__option"], ' +
    '[role="listbox"] li, [role="listbox"] button, [role="listbox"] [role="menuitem"], [role="listbox"] [role="option"], ' +
    '[role="menu"] [role="menuitem"], .select2-results__option, .choices__item--choice, ' +
    '.MuiAutocomplete-option, .MuiMenuItem-root, [data-radix-collection-item], [class*="option"][id*="option"], ' +
    '.pac-item, spl-autocomplete-option, spl-option, spl-dropdown-item';

  const MANUAL_LOCATION_OPTION_RX =
    /\b(?:cannot find your city|click here to fill in manually|fill in manually|enter manually|no encuentras tu ciudad|haz clic aqui para rellenar|rellenar manualmente|introducir manualmente)\b/i;

  function filterLeafVisibleOptions(nodes, triggerEl) {
    const isItiTrigger = Boolean(triggerEl && triggerEl.closest('.iti'));
    const visible = nodes.filter((n) => {
      if (!isElementVisible(n, true)) return false;
      if (!isItiTrigger && n.closest('.iti__country-list, .iti__dropdown-content')) return false;
      if (n.querySelector('spl-link-button, a[onclick*="return false"]')) return false;
      const rawTxt = (n.textContent || '').trim();
      if (MANUAL_LOCATION_OPTION_RX.test(rawTxt)) return false;
      return true;
    });
    return visible.filter((n) => !n.querySelector('[role="option"], [role="menuitem"]'));
  }

  function findVisibleCustomOptions(triggerEl) {
    // 1. Scoped via aria-controls / aria-owns
    if (triggerEl) {
      const refIds = ((triggerEl.getAttribute('aria-controls') || '') + ' ' + (triggerEl.getAttribute('aria-owns') || ''))
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      for (const id of refIds) {
        const container = findElementById(id, triggerEl);
        if (container) {
          const scoped = filterLeafVisibleOptions(
            querySelectorAllDeep(container, CUSTOM_OPTION_SELECTOR),
            triggerEl
          );
          if (scoped.length > 0) return scoped;
        }
      }

      // 2. Scoped inside local React-Select / select / autocomplete container
      const localWrap = closestAcrossShadow(
        triggerEl,
        '.select__container, .select-shell, [data-automation-id*="select"], spl-autocomplete, oc-autocomplete, [class*="autocomplete" i], [class*="typeahead" i]'
      );
      if (localWrap) {
        const menu = localWrap.querySelector('.select__menu, [role="listbox"]') ||
          (localWrap.shadowRoot && localWrap.shadowRoot.querySelector('.select__menu, [role="listbox"]'));
        if (menu) {
          const scoped = filterLeafVisibleOptions(
            querySelectorAllDeep(menu, CUSTOM_OPTION_SELECTOR),
            triggerEl
          );
          if (scoped.length > 0) return scoped;
        }
        const hostScoped = filterLeafVisibleOptions(
          querySelectorAllDeep(localWrap, CUSTOM_OPTION_SELECTOR),
          triggerEl
        );
        if (hostScoped.length > 0) return hostScoped;
      }
    }

    // 3. Fallback: global visible options (portals in body or Shadow DOM)
    return filterLeafVisibleOptions(querySelectorAllDeep(document, CUSTOM_OPTION_SELECTOR), triggerEl);
  }

  function isDropdownLoading(triggerEl) {
    const refIds = triggerEl
      ? ((triggerEl.getAttribute('aria-controls') || '') + ' ' + (triggerEl.getAttribute('aria-owns') || ''))
          .trim()
          .split(/\s+/)
          .filter(Boolean)
      : [];
    const containers = [];
    for (const id of refIds) {
      const c = findElementById(id, triggerEl);
      if (c) containers.push(c);
    }
    const localWrap = triggerEl
      ? closestAcrossShadow(triggerEl, 'spl-autocomplete, oc-autocomplete, [class*="autocomplete" i], [class*="typeahead" i]')
      : null;
    if (localWrap) containers.push(localWrap);
    const menu = document.querySelector('.select__menu, [data-automation-id="promptPopUp"]');
    if (menu) containers.push(menu);
    for (const c of containers) {
      if (querySelectorAllDeep(c, '[role="progressbar"], [aria-busy="true"], .spinner, .loading, [class*="spinner" i], [class*="loading" i]').some((n) => isElementVisible(n, true))) {
        return true;
      }
      const txt = getCleanNodeText(c, null, { includeShadow: true }).toLowerCase();
      if (/\b(loading|searching|cargando|buscando)\b/.test(txt)) {
        return true;
      }
    }
    return false;
  }

  async function openCustomSelect(el) {
    const controlWrapper = el.closest('.select__control, [class*="select__control"], [data-automation-id*="select"]');
    const isExpanded = () => el.getAttribute('aria-expanded') === 'true';

    if (controlWrapper && controlWrapper !== el) {
      clickLikeUser(controlWrapper);
      el.focus();
    } else {
      el.focus();
      clickLikeUser(el);
    }

    await sleep(140);
    let optionNodes = findVisibleCustomOptions(el);
    if (optionNodes.length > 0 || isExpanded()) {
      return optionNodes;
    }

    // Try explicit toggle button inside container (e.g. Greenhouse Remix "Toggle flyout")
    const container = el.closest('.select__container, .select-shell, .field, .form-field') || el.parentElement;
    const toggleBtn = container
      ? container.querySelector('button[aria-label*="Toggle" i], .select__dropdown-indicator, [class*="indicatorContainer" i]')
      : null;
    if (toggleBtn && toggleBtn !== el && toggleBtn !== controlWrapper) {
      clickLikeUser(toggleBtn);
      await sleep(140);
      optionNodes = findVisibleCustomOptions(el);
      if (optionNodes.length > 0 || isExpanded()) {
        return optionNodes;
      }
    }

    // Keyboard fallback (Radix, Headless UI, MUI, native-like comboboxes)
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true, cancelable: true }));
    await sleep(140);
    return findVisibleCustomOptions(el);
  }

  function mapOptionNodes(optionNodes) {
    return optionNodes.map((node) => {
      const cleanTxt = getCleanNodeText(node, null) || (node.textContent || '').trim();
      return {
        el: node,
        value: node.getAttribute('data-value') || node.getAttribute('value') || cleanTxt,
        text: cleanTxt,
        disabled: node.getAttribute('aria-disabled') === 'true'
      };
    });
  }

  const FREE_TEXT_COMBOBOX_KINDS = new Set([
    'expJobTitle', 'expCompany', 'eduSchool',
    'currentTitle', 'currentCompany', 'university', 'fieldOfStudy'
  ]);

  function allowsCustomComboboxValue(el, resolved) {
    if (!el) return false;
    const host = closestAcrossShadow(el, 'spl-autocomplete, [allowcustomvalues]');
    if (host && host.hasAttribute('allowcustomvalues')) {
      const attr = (host.getAttribute('allowcustomvalues') || '').trim().toLowerCase();
      if (attr !== 'false') return true;
    }
    const ariaAuto = (el.getAttribute('aria-autocomplete') || '').toLowerCase();
    return Boolean(ariaAuto === 'both' && resolved && FREE_TEXT_COMBOBOX_KINDS.has(resolved.kind));
  }

  async function setCustomSelectValue(el, resolved, engine) {
    const candidates = resolved.optionCandidates;
    const fallbackValue = resolved.value;
    const list = candidates && candidates.length ? candidates : [fallbackValue];
    if (!list.filter(Boolean).length && !resolved.optionGroups) {
      return { ok: false, isSubstitution: false, matchedText: '' };
    }

    let optionNodes = await openCustomSelect(el);

    const listbox = optionNodes[0] ? optionNodes[0].closest('[role="listbox"]') : null;
    const isMulti =
      el.getAttribute('aria-multiselectable') === 'true' ||
      (listbox && listbox.getAttribute('aria-multiselectable') === 'true');

    if (optionNodes.length > 0 && isMulti && resolved.optionGroups && typeof engine.pickOptionsFromGroups === 'function') {
      const opts = mapOptionNodes(optionNodes);
      const matches = engine.pickOptionsFromGroups(opts, resolved.optionGroups);
      if (matches.length > 0) {
        for (const m of matches) {
          if (m.el && m.el.getAttribute('aria-selected') !== 'true') {
            clickLikeUser(m.el);
            await sleep(50);
          }
        }
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        return {
          ok: true,
          isSubstitution: false,
          matchedText: matches.map((m) => m.text || m.value).filter(Boolean).join(', ')
        };
      }
    }

    const pickSingleMatchWithMeta = (opts) => pickOptionMatchWithMeta(opts, resolved, engine);

    let matchRes = optionNodes.length > 0
      ? pickSingleMatchWithMeta(mapOptionNodes(optionNodes))
      : { match: null, isSubstitution: false };

    // Fallback for searchable / virtualized / async comboboxes (React-Select, Greenhouse, Workday, Select2)
    let searchInput = null;
    let typedSearch = false;
    if (!matchRes.match) {
      if (el.tagName.toLowerCase() === 'input' && !el.readOnly) {
        searchInput = el;
      } else if (el.shadowRoot) {
        const shadowInp = el.shadowRoot.querySelector('input:not([type="hidden"])');
        if (shadowInp && !shadowInp.readOnly && isElementVisible(shadowInp, false)) {
          searchInput = shadowInp;
        }
      }
      if (!searchInput) {
        const openContainer =
          (listbox || (optionNodes[0] && optionNodes[0].closest('.select2-dropdown, .choices__list--dropdown, [data-automation-id="promptPopUp"], [role="dialog"]'))) ||
          document.querySelector('[role="listbox"], .select2-dropdown, .choices__list--dropdown, [data-automation-id="promptPopUp"]');
        if (openContainer) {
          const candidateInput = openContainer.querySelector('input:not([type="hidden"])');
          if (candidateInput && isElementVisible(candidateInput, false)) {
            searchInput = candidateInput;
          }
        }
      }

      if (searchInput) {
        const hasExplicitSearchTerms = Array.isArray(resolved.searchTerms) && resolved.searchTerms.length > 0;
        const rawTerms = hasExplicitSearchTerms ? resolved.searchTerms : list;
        const maxTerms = hasExplicitSearchTerms ? 5 : 4;
        const searchTerms = Array.from(
          new Set(rawTerms.map((c) => String(c || '').trim()).filter((c) => c.length >= 2))
        ).slice(0, maxTerms);
        const allowCustom = allowsCustomComboboxValue(el, resolved);
        const maxEmptyWaitIdx = allowCustom ? 1 : 6;
        for (const term of searchTerms) {
          searchInput.focus();
          setInputValueKeepFocus(searchInput, term);
          typedSearch = true;
          for (let waitIdx = 0; waitIdx < 12; waitIdx++) {
            await sleep(140);
            optionNodes = findVisibleCustomOptions(el);
            if (optionNodes.length > 0) {
              matchRes = pickSingleMatchWithMeta(mapOptionNodes(optionNodes));
              if (matchRes.match) break;
              if (!isDropdownLoading(el) && waitIdx >= (allowCustom ? 2 : 4)) break;
            } else if (!isDropdownLoading(el) && waitIdx >= maxEmptyWaitIdx) {
              break;
            }
          }
          if (matchRes.match) break;
          if (allowCustom && optionNodes.length === 0) break;
        }
      }
    }

    const match = matchRes && matchRes.match;
    if (match && match.el) {
      if (typeof match.el.scrollIntoView === 'function') {
        match.el.scrollIntoView({ block: 'nearest' });
      }
      clickLikeUser(match.el);
      await sleep(80);
      if (el.getAttribute('aria-expanded') === 'true') {
        const optionHost = match.el.closest('spl-select-option, spl-dropdown-item');
        if (optionHost && optionHost !== match.el) {
          clickLikeUser(optionHost);
          await sleep(80);
        }
      }
      return {
        ok: true,
        isSubstitution: Boolean(matchRes.isSubstitution),
        matchedText: String(match.text || match.value || '').trim()
      };
    }

    if (allowsCustomComboboxValue(el, resolved) && resolved && resolved.value && searchInput) {
      const customVal = String(resolved.value).trim();
      searchInput.focus();
      setInputValueKeepFocus(searchInput, customVal);
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, composed: true, cancelable: true }));
      searchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, composed: true }));
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, composed: true }));
      searchInput.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
      await sleep(40);
      return {
        ok: true,
        isSubstitution: false,
        matchedText: customVal
      };
    }

    if (typedSearch && searchInput) {
      setInputValueKeepFocus(searchInput, '');
    }
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, composed: true }));
    return { ok: false, isSubstitution: false, matchedText: '' };
  }

  function getMarkTarget(el) {
    if (el && isCustomSelectControl(el)) {
      const controlWrapper = el.closest('.select__control, [class*="select__control"]');
      if (controlWrapper) return controlWrapper;
    }
    return el;
  }

  function markElement(el, status, isCvMark) {
    const target = getMarkTarget(el);
    if (!target) return;
    target.setAttribute(MARK_ATTR, status);
    if (isCvMark) {
      target.setAttribute(CV_MARK_ATTR, '1');
    }
    if (status === 'filled') {
      target.style.outline = '2px solid #16a34a';
      target.style.outlineOffset = '1px';
    } else if (status === 'pending') {
      target.style.outline = '2px solid #d97706';
      target.style.outlineOffset = '1px';
    } else if (status === 'review') {
      target.style.outline = '2px dashed #d97706';
      target.style.outlineOffset = '1px';
    }
  }

  function clearMarks(preserveCvMarks) {
    querySelectorAllDeep(document, `[${MARK_ATTR}]`).forEach((el) => {
      if (preserveCvMarks && el.getAttribute(CV_MARK_ATTR) === '1') return;
      el.removeAttribute(MARK_ATTR);
      el.removeAttribute(CV_MARK_ATTR);
      el.style.outline = '';
      el.style.outlineOffset = '';
    });
    const toast = document.getElementById(TOAST_ID);
    if (toast) toast.remove();
  }

  function showToast(summary) {
    if (window !== window.top) return;
    const existing = document.getElementById(TOAST_ID);
    if (existing) existing.remove();

    const box = document.createElement('div');
    box.id = TOAST_ID;
    box.style.cssText = [
      'position:fixed',
      'bottom:18px',
      'right:18px',
      'z-index:2147483647',
      'background:#0f172a',
      'color:#f8fafc',
      'font-family:system-ui,-apple-system,sans-serif',
      'font-size:13px',
      'padding:12px 14px',
      'border-radius:10px',
      'box-shadow:0 10px 25px rgba(0,0,0,0.35)',
      'border:1px solid #334155',
      'display:flex',
      'align-items:center',
      'gap:12px'
    ].join(';');

    const text = document.createElement('div');
    const pendingCount = (summary.pendingRequired || []).length;
    const reviewCount = (summary.pendingReview || []).length;
    const parts = [`Job Autofill: ${summary.filled || 0} rellenados`];
    if (summary.corrected > 0) parts.push(`${summary.corrected} corregidos`);
    if (summary.uploadedCv) {
      parts.push(`CV: ${summary.uploadedCv}`);
    } else if (summary.cvUpload && summary.cvUpload.status === 'failed') {
      if (summary.cvUpload.reason === 'manual_upload_control') {
        const target = [summary.cvUpload.controlLabel, summary.cvUpload.buttonLabel].filter(Boolean).join(' > ') || 'CV/Resume';
        parts.push(`CV: adjuntar manualmente en ${target}`);
      } else if (
        summary.cvUpload.reason === 'upload_unconfirmed' ||
        summary.cvUpload.reason === 'upload_rejected' ||
        summary.cvUpload.reason === 'upload_timeout'
      ) {
        const target = [summary.cvUpload.controlLabel, summary.cvUpload.buttonLabel].filter(Boolean).join(' > ') || 'CV/Resume';
        parts.push(`CV: subida no confirmada, adjuntar en ${target}`);
      } else {
        parts.push('CV: no se pudo adjuntar');
      }
    } else if (summary.cvUpload && summary.cvUpload.status === 'already_filled') {
      parts.push('CV: ya adjunto');
    }
    if (pendingCount > 0) {
      parts.push(`${pendingCount} obligatorios pendientes`);
    }
    if (reviewCount > 0) {
      parts.push(`${reviewCount} para revisar`);
    }
    if (pendingCount === 0 && reviewCount === 0) {
      parts.push('Listo para revisar');
    }
    text.textContent = parts.join(' | ');
    if (summary.cvUpload && summary.cvUpload.status === 'failed') {
      box.style.borderColor = '#dc2626';
    }

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.textContent = 'Limpiar';
    clearBtn.style.cssText = [
      'background:#1e293b',
      'color:#e2e8f0',
      'border:1px solid #475569',
      'border-radius:6px',
      'padding:4px 8px',
      'font-size:12px',
      'cursor:pointer'
    ].join(';');
    clearBtn.addEventListener('click', clearMarks);

    box.appendChild(text);
    box.appendChild(clearBtn);
    document.body.appendChild(box);
  }

  function showStatusToast(message) {
    if (window !== window.top) return;
    const existing = document.getElementById(TOAST_ID);
    if (existing) existing.remove();
    const box = document.createElement('div');
    box.id = TOAST_ID;
    box.style.cssText = [
      'position:fixed',
      'bottom:18px',
      'right:18px',
      'z-index:2147483647',
      'background:#0f172a',
      'color:#f8fafc',
      'font-family:system-ui,-apple-system,sans-serif',
      'font-size:13px',
      'padding:12px 14px',
      'border-radius:10px',
      'box-shadow:0 10px 25px rgba(0,0,0,0.35)',
      'border:1px solid #38bdf8'
    ].join(';');
    box.textContent = String(message || 'Job Autofill...');
    document.body.appendChild(box);
  }

  const REQUIRED_ASTERISK_RX = /[*\u2731\uFE61\uFF0A]/;
  const REQUIRED_CLASS_TOKEN_RX =
    /^(?:is[-_]?|field[-_]?|form[-_]?)?(?:required|mandatory|obligatorio|obligatoria)(?:[-_]?(?:field|mark|indicator|star|asterisk))?$/i;
  const REQUIRED_CSS_MODULE_CLASS_RX =
    /(?:^_(?:required|mandatory|obligatorio|obligatoria)_[a-z0-9]{4,}(?:_\d+)?$|^[a-z0-9]+_(?:required|mandatory|obligatorio|obligatoria)__[a-z0-9_-]{4,}$)/i;
  const OPTION_ONLY_PENDING_LABEL_RX =
    /^(?:(?:yes|no|si|true|false|unsure|not\s+sure|n\/a|prefer\s+not\s+to\s+say|prefiero\s+no\s+decir|prefiero\s+no\s+responder)[\s/,|:-]*){2,}$/i;

  function isOptionOnlyGroupLabel(text) {
    if (!text) return false;
    const ascii = String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    return OPTION_ONLY_PENDING_LABEL_RX.test(ascii);
  }

  function hasRequiredClass(el) {
    if (!el || !el.classList || el.classList.length === 0) return false;
    for (const cls of el.classList) {
      if (REQUIRED_CLASS_TOKEN_RX.test(cls) || REQUIRED_CSS_MODULE_CLASS_RX.test(cls)) return true;
    }
    return false;
  }

  function hasRequiredPseudoAsterisk(el) {
    if (!el || el.nodeType !== 1 || typeof window.getComputedStyle !== 'function') return false;
    for (const pseudo of ['::after', '::before']) {
      try {
        const content = window.getComputedStyle(el, pseudo).content;
        if (!content || content === 'none' || content === 'normal') continue;
        const unquoted = content.replace(/^['"]|['"]$/g, '').trim();
        if (unquoted.length > 0 && unquoted.length <= 6 && REQUIRED_ASTERISK_RX.test(unquoted)) {
          return true;
        }
      } catch (_err) {
        // Ignore pseudo-element style read errors
      }
    }
    return false;
  }

  function isOptionLabelNode(node, ownElements) {
    if (!node || !Array.isArray(ownElements) || ownElements.length <= 1) return false;
    const ownerLabel = node.tagName === 'LABEL' ? node : (node.closest ? node.closest('label') : null);
    for (const opt of ownElements) {
      if (!opt) continue;
      if (node === opt || opt.contains(node)) return true;
      if (ownerLabel) {
        if (ownerLabel.contains(opt)) return true;
        const forId = ownerLabel.getAttribute('for');
        if (forId && opt.id && forId === opt.id) return true;
      }
    }
    return false;
  }

  function hasVisibleRequiredAsterisk(node, excludeEl) {
    if (!node) return false;
    const visit = (curr) => {
      if (!curr) return false;
      if (excludeEl && curr === excludeEl) return false;
      if (curr.nodeType === 3) {
        return REQUIRED_ASTERISK_RX.test(curr.nodeValue || '');
      }
      if (curr.nodeType !== 1) return false;
      const tag = (curr.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE') return false;
      if (isSfElementHidden(curr)) return false;
      const style = window.getComputedStyle(curr);
      if (style.opacity === '0') return false;
      if (hasRequiredPseudoAsterisk(curr)) return true;
      for (let child = curr.firstChild; child; child = child.nextSibling) {
        if (visit(child)) return true;
      }
      return false;
    };
    return visit(node);
  }

  function getDirectLabelElements(el) {
    const nodes = [];
    const seen = new Set();
    const pushNode = (n) => {
      if (n && !seen.has(n)) {
        seen.add(n);
        nodes.push(n);
      }
    };
    if (el && el.id) {
      const root = typeof el.getRootNode === 'function' ? el.getRootNode() : document;
      const sel = `label[for="${CSS.escape(el.id)}"]`;
      const explicit = (root && typeof root.querySelector === 'function' ? root.querySelector(sel) : null) || document.querySelector(sel);
      pushNode(explicit);
    }
    if (el && typeof el.closest === 'function') {
      pushNode(el.closest('label'));
    }
    const labelledIds = el ? (el.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean) : [];
    for (const id of labelledIds) {
      const target = findElementById(id, el);
      if (target && target !== el) pushNode(target);
    }
    return nodes;
  }

  function hasRequiredWrapperIndicator(anchorEl, ownElements) {
    if (!anchorEl) return false;
    const own = Array.isArray(ownElements) && ownElements.length > 0 ? ownElements : [anchorEl];
    let curr = anchorEl;
    for (let depth = 0; depth < 7 && curr && curr !== document.body && curr !== document.documentElement; depth++) {
      if (curr.tagName === 'FORM' || curr.tagName === 'SECTION') break;
      if (containsOtherFormControls(curr, own)) break;
      if (
        (typeof curr.hasAttribute === 'function' && curr.hasAttribute('required')) ||
        curr.getAttribute('aria-required') === 'true' ||
        curr.getAttribute('data-required') === 'true' ||
        hasRequiredClass(curr)
      ) {
        return true;
      }
      const promptNodes = curr.querySelectorAll(
        '.application-label .required, legend .required, .question-title .required, ' +
        '.required, .requiredField, .mandatory, .obligatorio, .obligatoria, .rcmFormFieldLabel, ' +
        '[class*="_required_" i], [class*="_mandatory_" i], [class*="_obligatori" i], ' +
        '.label, label, legend, .question-title, .application-label, ' +
        '[data-automation-id*="label"], [class*="label" i], [aria-required="true"], [data-required="true"]'
      );
      for (const node of promptNodes) {
        if (isSfElementHidden(node)) continue;
        const style = window.getComputedStyle(node);
        if (style.opacity === '0') continue;
        const isReqClassNode = hasRequiredClass(node);
        if (
          node.getAttribute('aria-hidden') === 'true' &&
          !isReqClassNode &&
          !REQUIRED_ASTERISK_RX.test(node.textContent || '')
        ) {
          continue;
        }
        if (isOptionLabelNode(node, own)) continue;
        if (
          isReqClassNode ||
          node.getAttribute('aria-required') === 'true' ||
          node.getAttribute('data-required') === 'true' ||
          hasRequiredPseudoAsterisk(node) ||
          (!containsAcrossShadow(node, anchorEl) && !hasFormControls(node) && hasVisibleRequiredAsterisk(node, null))
        ) {
          return true;
        }
      }
      curr = getParentAcrossShadow(curr);
    }
    return false;
  }

  function containsNonChoiceFormControls(container) {
    if (!container) return false;
    const ctrls = container.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea, [aria-haspopup="listbox"], [role="combobox"]'
    );
    for (const c of ctrls) {
      const tag = (c.tagName || '').toLowerCase();
      const type = (c.type || '').toLowerCase();
      if (tag === 'input' && (type === 'checkbox' || type === 'radio')) continue;
      if (isControlAvailable(c)) return true;
    }
    return false;
  }

  function isRequiredField(el, meta) {
    if (!el) return false;
    if (el.required || el.getAttribute('aria-required') === 'true' || el.getAttribute('data-required') === 'true') {
      return true;
    }
    const directLabels = getDirectLabelElements(el);
    if (directLabels.length > 0) {
      if (directLabels.some((lblEl) => hasVisibleRequiredAsterisk(lblEl, el))) {
        return true;
      }
      if (
        REQUIRED_ASTERISK_RX.test(el.getAttribute('aria-label') || '') ||
        REQUIRED_ASTERISK_RX.test(el.getAttribute('placeholder') || '') ||
        (meta && REQUIRED_ASTERISK_RX.test(meta.groupLabel || ''))
      ) {
        return true;
      }
    } else {
      const lbl = extractLabelText(el);
      if (REQUIRED_ASTERISK_RX.test(lbl)) return true;
      if (meta && (REQUIRED_ASTERISK_RX.test(meta.label || '') || REQUIRED_ASTERISK_RX.test(meta.groupLabel || ''))) {
        return true;
      }
    }
    if (hasRequiredWrapperIndicator(el, [el])) {
      return true;
    }
    const container = closestAcrossShadow(
      el,
      '.application-question, fieldset, [role="group"], [role="radiogroup"], .field, .form-field, .form-group'
    );
    if (container && (countNonFileFormControls(container) <= 1 || !containsNonChoiceFormControls(container))) {
      if (container.getAttribute('aria-required') === 'true' || container.getAttribute('data-required') === 'true') {
        return true;
      }
      const reqBadge = container.querySelector('.application-label .required, .application-label .requiredField, legend .required, .question-title .required');
      if (reqBadge && !isSfElementHidden(reqBadge) && window.getComputedStyle(reqBadge).opacity !== '0') {
        return true;
      }
    }
    return false;
  }

  function formatSubstitutionReviewLabel(meta, matchedText) {
    const base = formatPendingLabel(meta, 'Campo para revisar');
    const cleanMatch = String(matchedText || '').replace(/\s+/g, ' ').trim();
    return cleanMatch ? `${base} (seleccionado: ${cleanMatch} - revisar)` : base;
  }

  const GENERIC_OPT_IN_LABEL_RX =
    /^(?:notifications?|notificaciones?|alerts?|alertas?|consent|consentimiento|opt[\s-]?in|marketing|e-?mails?|correos?|communications?|comunicaciones?|preferences?|preferencias?|updates?|novedades|yes|si|no|i\s+agree|agree|i\s+accept|accept|acepto|consiento|checked|true)[\s:.-]*$/i;

  function resolveReviewOptionLabel(meta) {
    const cleanLabel = meta && meta.label ? String(meta.label).replace(/\s+/g, ' ').trim() : '';
    const cleanDescribedBy = meta && meta.ariaDescribedBy ? String(meta.ariaDescribedBy).replace(/\s+/g, ' ').trim() : '';
    if (!cleanDescribedBy) return cleanLabel;
    if (!cleanLabel) return cleanDescribedBy;
    const normL = cleanLabel.toLowerCase();
    const normD = cleanDescribedBy.toLowerCase();
    if (normL.includes(normD)) return cleanLabel;
    if (normD.includes(normL)) return cleanDescribedBy;
    if (cleanLabel.endsWith(':') || GENERIC_OPT_IN_LABEL_RX.test(cleanLabel) || cleanLabel.length <= 24) {
      const prefix = cleanLabel.replace(/[:\s]+$/, '');
      const combined = prefix ? `${prefix}: ${cleanDescribedBy}` : cleanDescribedBy;
      return combined.length > 200 ? combined.slice(0, 197) + '...' : combined;
    }
    return cleanLabel;
  }

  function formatPrecheckedMarketingReviewLabel(meta, stateText) {
    const resolvedLabel = resolveReviewOptionLabel(meta);
    const effectiveMeta = meta && resolvedLabel ? Object.assign({}, meta, { label: resolvedLabel }) : meta;
    const base = formatPendingLabel(effectiveMeta, 'Opt-in de marketing para revisar');
    const cleanState = String(stateText || 'marcada').replace(/\s+/g, ' ').trim();
    return `${base} (estado: ${cleanState} - revisar)`;
  }

  function isAffirmativeOptInText(text, engine) {
    const norm = engine && typeof engine.normalizeText === 'function'
      ? engine.normalizeText(text)
      : String(text || '').trim().toLowerCase();
    if (!norm) return false;
    if (/\b(no|not|never|opt[\s-]?out|unsubscribe|decline|do not|dont|rechazar|no acepto|no quiero|dar de baja)\b/.test(norm)) {
      return false;
    }
    return /\b(yes|si|opt[\s-]?in|subscribe|agree|accept|consent|true|acepto|consiento|suscribir|quiero|recibir)\b/.test(norm);
  }

  function maybeFlagPrecheckedMarketingChoice(meta, isRequired, targetEl, stateText, pendingReview, engine) {
    if (!meta || isRequired) return false;
    if (typeof engine.isMarketingOptInField !== 'function' || !engine.isMarketingOptInField(meta)) {
      return false;
    }
    if (!isAffirmativeOptInText(stateText, engine)) return false;
    markElement(targetEl, 'review');
    pendingReview.push(formatPrecheckedMarketingReviewLabel(meta, stateText));
    return true;
  }

  function isStandaloneCheckboxRequired(el) {
    if (!el) return false;
    if (el.required || el.getAttribute('aria-required') === 'true' || el.getAttribute('data-required') === 'true') {
      return true;
    }
    const directLabels = getDirectLabelElements(el);
    if (directLabels.some((lblEl) => hasVisibleRequiredAsterisk(lblEl, el))) {
      return true;
    }
    if (REQUIRED_ASTERISK_RX.test(el.getAttribute('aria-label') || '')) {
      return true;
    }
    if (directLabels.length === 0 && REQUIRED_ASTERISK_RX.test(extractLabelText(el))) {
      return true;
    }
    return hasRequiredWrapperIndicator(el, [el]);
  }

  function isUnmatchedReferralMeta(fieldKind, resolved) {
    return (
      fieldKind === 'referralSource' &&
      Boolean(
        resolved &&
          (resolved.value ||
            (Array.isArray(resolved.optionCandidates) && resolved.optionCandidates.length > 0) ||
            (Array.isArray(resolved.fallbackOptionCandidates) && resolved.fallbackOptionCandidates.length > 0))
      )
    );
  }

  function formatPendingLabel(meta, fallback) {
    const cleanLabel = meta && meta.label ? String(meta.label).replace(/\s+/g, ' ').trim() : '';
    const cleanGroup = meta && meta.groupLabel ? String(meta.groupLabel).replace(/\s+/g, ' ').trim() : '';
    const cleanDescribedBy = meta && meta.ariaDescribedBy ? String(meta.ariaDescribedBy).replace(/\s+/g, ' ').trim() : '';
    const cleanName = meta && meta.name ? String(meta.name).replace(/\s+/g, ' ').trim() : '';
    const cleanAria = meta && meta.ariaLabel ? String(meta.ariaLabel).replace(/\s+/g, ' ').trim() : '';
    const cleanPlaceholder = meta && meta.placeholder ? String(meta.placeholder).replace(/\s+/g, ' ').trim() : '';

    if (cleanGroup && cleanLabel) {
      if (isOptionOnlyGroupLabel(cleanGroup) && !isOptionOnlyGroupLabel(cleanLabel)) return cleanLabel;
      if (isOptionOnlyGroupLabel(cleanLabel) && !isOptionOnlyGroupLabel(cleanGroup)) return cleanGroup;
      const normL = cleanLabel.toLowerCase();
      const normG = cleanGroup.toLowerCase();
      if (normL.includes(normG)) return cleanLabel;
      if (normG.includes(normL)) return cleanGroup;
      const combined = `${cleanGroup}: ${cleanLabel}`;
      return combined.length > 160 ? combined.slice(0, 157) + '...' : combined;
    }
    return cleanLabel || cleanGroup || cleanDescribedBy || cleanAria || cleanPlaceholder || cleanName || fallback;
  }

  function dedupePendingLabels(list) {
    const out = [];
    const seen = new Set();
    for (const raw of list || []) {
      const clean = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  }

  function makeStandardDescriptor(el, tag, type, isCustomSelect, sectionIdMap, engine) {
    const options =
      tag === 'select'
        ? Array.from(el.options || []).map((o) => ({
            value: o.value,
            text: (o.textContent || '').trim()
          }))
        : undefined;
    const label = extractLabelText(el);
    const sectionCtx = extractSectionContext(el, sectionIdMap);
    return {
      kindType: isCustomSelect ? 'customSelect' : 'standard',
      el,
      meta: {
        tagName: tag,
        type,
        isCustomSelect,
        isDatePicker: isDatePickerInput(el),
        label,
        ariaLabel: el.getAttribute('aria-label') || '',
        ariaDescribedBy: getVisibleDescribedByText(el),
        placeholder: el.getAttribute('placeholder') || '',
        title: el.getAttribute('title') || '',
        name: el.getAttribute('name') || '',
        id: el.id || '',
        autocomplete: el.getAttribute('autocomplete') || '',
        dataAutomationId: el.getAttribute('data-automation-id') || '',
        dataTestId: el.getAttribute('data-testid') || '',
        groupLabel: extractGroupLabel(el),
        sectionHeader: sectionCtx.sectionHeader,
        sectionKey: sectionCtx.sectionKey,
        currentValue: extractCurrentValue(el, tag, type, isCustomSelect, label, engine),
        pattern: el.getAttribute('pattern') || '',
        maxLength: el.maxLength > 0 ? el.maxLength : 0,
        multiple: Boolean(el.multiple),
        isCheckboxGroup: false,
        hasAdjacentCountryCode: false,
        options
      }
    };
  }

  const CHOICE_COMPATIBLE_KINDS = new Set([
    'englishLevel', 'spanishLevel', 'nativeEnglishCheck', 'nativeLanguage', 'languages',
    'authorizedToWork', 'requireSponsorship', 'willingToRelocate', 'workMode',
    'gender', 'pronouns', 'highestDegree', 'expectedHighestDegree',
    'graduationYear', 'expectedGraduationYear',
    'workedBefore', 'over18', 'drivingLicense',
    'nonCompeteAgreement', 'veteranStatus', 'disabilityStatus', 'ethnicity',
    'referralSource', 'yearsOfExperience', 'noticePeriod', 'country', 'nationality'
  ]);
  const MULTI_SELECT_CHOICE_KINDS = new Set(['languages', 'pronouns', 'workMode']);
  const ACTION_BUTTON_RX =
    /^(submit|apply|apply now|next|continue|back|previous|prev|save|save draft|cancel|close|done|finish|upload|attach|browse|choose file|add|add another|remove|delete|edit|clear|reset|search|sign in|log in|login|sign up|register|enviar|solicitar|siguiente|continuar|atras|volver|anterior|guardar|cancelar|cerrar|finalizar|subir|adjuntar|anadir|agregar|eliminar|borrar|editar|limpiar|buscar|iniciar sesion|registrarse)(\b|\s|$)/i;

  function setInputCheckedNative(el, shouldCheck) {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, shouldCheck);
    } else {
      el.checked = shouldCheck;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function selectChoiceInput(inputEl, shouldCheck) {
    const proxy = getChoiceProxyElement(inputEl);
    const useProxy = Boolean(proxy && (!isElementVisible(inputEl, true) || isVisuallyTinyOrClipped(inputEl)));
    const clickTarget = useProxy ? proxy : inputEl;
    if (Boolean(inputEl.checked) !== Boolean(shouldCheck)) {
      extensionWritingEl = inputEl;
      try {
        clickLikeUser(clickTarget);
        if (Boolean(inputEl.checked) !== Boolean(shouldCheck)) {
          setInputCheckedNative(inputEl, Boolean(shouldCheck));
        } else {
          inputEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } finally {
        extensionWritingEl = null;
      }
    }
    recordExtensionFill(inputEl, { value: String(Boolean(shouldCheck)) });
    return useProxy ? proxy : inputEl;
  }

  function getOptionTextForElement(el) {
    if (!el) return '';
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'input') {
      return extractLabelText(el) || (el.value && el.value !== 'on' ? el.value : '');
    }
    return getCleanNodeText(el, null) || (el.getAttribute('aria-label') || '').trim() || (el.getAttribute('data-value') || '').trim();
  }

  function getOptionValueForElement(el) {
    if (!el) return '';
    return el.getAttribute('data-value') || el.value || getOptionTextForElement(el);
  }

  function buildChoiceGroupMeta(elements, isCheckboxGroup, sectionIdMap) {
    const first = elements[0];
    const container =
      first.closest(
        'fieldset, [role="radiogroup"], [role="group"], .application-question, ' +
        '[data-automation-id*="formField"], .field, .form-field, .form-group, ' +
        '[class*="question" i], [data-testid*="question" i], [data-testid*="field" i]'
      ) || findLowestCommonAncestor(elements);
    const groupLabel = extractChoiceGroupLabel(elements);
    const containerAriaLabel = container ? (container.getAttribute('aria-label') || '').trim() : '';
    const sectionCtx = extractSectionContext(first, sectionIdMap);
    return {
      tagName: 'input',
      type: 'radio',
      isCustomSelect: false,
      isCheckboxGroup: Boolean(isCheckboxGroup),
      multiple: false,
      label: groupLabel,
      ariaLabel: containerAriaLabel,
      ariaDescribedBy: getVisibleDescribedByText(first) || (container ? getVisibleDescribedByText(container) : ''),
      placeholder: '',
      name: first.name || (container ? container.getAttribute('name') || '' : ''),
      id: first.id || '',
      autocomplete: '',
      dataAutomationId: first.getAttribute('data-automation-id') || (container ? container.getAttribute('data-automation-id') || '' : ''),
      dataTestId: first.getAttribute('data-testid') || (container ? container.getAttribute('data-testid') || '' : ''),
      groupLabel,
      sectionHeader: sectionCtx.sectionHeader,
      sectionKey: sectionCtx.sectionKey,
      currentValue: '',
      pattern: '',
      maxLength: 0,
      hasAdjacentCountryCode: false,
      options: elements.map((el) => ({
        value: getOptionValueForElement(el),
        text: getOptionTextForElement(el)
      }))
    };
  }

  function getOptionGroupContainer(el) {
    const semantic = el.closest(
      'fieldset, [role="radiogroup"], [role="group"], .application-question, ' +
      '[data-automation-id*="formField"], .field, .form-field, .form-group, ' +
      '[class*="question" i], [data-testid*="question" i], [data-testid*="field" i]'
    );
    if (semantic) return semantic;
    const type = (el.type || '').toLowerCase();
    let curr = el.parentElement;
    for (let depth = 0; depth < 3 && curr && curr !== document.body; depth++) {
      const sameTypeInputs = Array.from(curr.querySelectorAll(`input[type="${type}"]`)).filter(isChoiceInputAvailable);
      if (sameTypeInputs.length >= 2) {
        const otherInputs = curr.querySelectorAll(
          `input:not([type="${type}"]):not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea`
        );
        if (otherInputs.length === 0) return curr;
      }
      curr = curr.parentElement;
    }
    return el.parentElement;
  }

  function hasExplicitChoiceSelectionState(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    for (const attr of ['aria-checked', 'aria-selected', 'aria-pressed', 'data-selected', 'data-checked', 'data-active']) {
      const v = (el.getAttribute(attr) || '').trim().toLowerCase();
      if (v === 'true' || v === 'false') return true;
    }
    const state = (el.getAttribute('data-state') || '').trim().toLowerCase();
    if (['checked', 'unchecked', 'on', 'off', 'selected', 'unselected'].includes(state)) {
      return true;
    }
    if (typeof el.querySelector === 'function' && el.querySelector('input[type="radio"], input[type="checkbox"]')) {
      return true;
    }
    return false;
  }

  function isChoiceOptionSelected(el) {
    if (!el) return false;
    if (
      el.getAttribute('aria-checked') === 'true' ||
      el.getAttribute('aria-selected') === 'true' ||
      el.getAttribute('aria-pressed') === 'true' ||
      el.getAttribute('data-state') === 'checked' ||
      el.getAttribute('data-state') === 'on' ||
      el.getAttribute('data-state') === 'selected' ||
      el.getAttribute('data-selected') === 'true' ||
      el.getAttribute('data-checked') === 'true' ||
      el.getAttribute('data-active') === 'true'
    ) {
      return true;
    }
    if (typeof el.querySelector === 'function' && el.querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked')) {
      return true;
    }
    const cls = typeof el.className === 'string' ? el.className : '';
    return /\b(selected|is-selected|checked|is-checked|is-pressed)\b/i.test(cls);
  }

  async function clickAndVerifyChoiceOption(targetEl, groupEls) {
    if (!targetEl) return { verified: false, hasReadableState: false };
    const hadReadableState =
      hasExplicitChoiceSelectionState(targetEl) ||
      (Array.isArray(groupEls) && groupEls.some((el) => hasExplicitChoiceSelectionState(el)));
    if (isChoiceOptionSelected(targetEl)) {
      return { verified: true, hasReadableState: true };
    }
    clickLikeUser(targetEl);
    if (isChoiceOptionSelected(targetEl)) {
      return { verified: true, hasReadableState: true };
    }
    await sleep(40);
    if (isChoiceOptionSelected(targetEl)) {
      return { verified: true, hasReadableState: true };
    }
    return { verified: false, hasReadableState: hadReadableState };
  }

  function isRequiredChoiceGroup(item) {
    if (!item) return false;
    if (
      item.containerEl &&
      (item.containerEl.getAttribute('aria-required') === 'true' ||
        item.containerEl.getAttribute('data-required') === 'true')
    ) {
      return true;
    }
    if (item.meta && (REQUIRED_ASTERISK_RX.test(item.meta.label || '') || REQUIRED_ASTERISK_RX.test(item.meta.groupLabel || ''))) {
      return true;
    }
    const els = item.optionEls || item.radios || item.checkboxes || [];
    if (els.some((el) => Boolean(el.required || el.getAttribute('aria-required') === 'true'))) {
      return true;
    }
    if (hasRequiredWrapperIndicator(item.containerEl || els[0], els)) {
      return true;
    }
    if (item.containerEl && !containsNonChoiceFormControls(item.containerEl)) {
      const reqBadge = item.containerEl.querySelector('.application-label .required, legend .required, .question-title .required');
      if (reqBadge && isElementVisible(reqBadge, true)) return true;
    }
    return false;
  }

  function pickOptionMatchWithMeta(optionsList, resolved, engine) {
    if (typeof engine.pickOptionForResolvedWithMeta === 'function') {
      return engine.pickOptionForResolvedWithMeta(optionsList, resolved);
    }
    if (typeof engine.pickOptionForResolved === 'function') {
      return { match: engine.pickOptionForResolved(optionsList, resolved), isSubstitution: false };
    }
    const candidates = resolved.optionCandidates && resolved.optionCandidates.length
      ? resolved.optionCandidates
      : [resolved.value];
    return { match: engine.pickBestOption(optionsList, candidates), isSubstitution: false };
  }

  function pickOptionMatch(optionsList, resolved, engine) {
    return pickOptionMatchWithMeta(optionsList, resolved, engine).match;
  }

  function collectCustomChoiceGroups(claimedElements, engine, profile, opts, sectionIdMap) {
    const groups = [];
    const isClaimed = (el) => {
      if (!el) return true;
      if (claimedElements.has(el)) return true;
      for (const c of claimedElements) {
        if (el.contains(c) || c.contains(el)) return true;
      }
      return false;
    };
    const markClaimed = (el) => {
      if (el) claimedElements.add(el);
    };

    // 1. ARIA [role="radio"] groups
    const ariaRadios = querySelectorAllDeep(document, '[role="radio"]').filter(
      (el) => isElementVisible(el, true) && el.getAttribute('aria-disabled') !== 'true' && !isClaimed(el)
    );
    const ariaRadioBuckets = new Map();
    for (const r of ariaRadios) {
      const container =
        r.closest(
          '[role="radiogroup"], fieldset, [role="group"], .application-question, ' +
          '[data-automation-id*="formField"], .field, .form-field, .form-group, ' +
          '[class*="question" i], [data-testid*="question" i], [data-testid*="field" i]'
        ) || r.parentElement;
      if (!container) continue;
      if (!ariaRadioBuckets.has(container)) ariaRadioBuckets.set(container, []);
      ariaRadioBuckets.get(container).push(r);
    }
    for (const [containerEl, items] of ariaRadioBuckets.entries()) {
      const isExplicitGroup = containerEl.getAttribute('role') === 'radiogroup';
      if (items.length >= 2 || isExplicitGroup) {
        items.forEach(markClaimed);
        groups.push({
          kindType: 'choiceGroup',
          widgetType: 'ariaRadio',
          multiSelect: false,
          el: items[0],
          containerEl,
          optionEls: items,
          meta: buildChoiceGroupMeta(items, false, sectionIdMap)
        });
      }
    }

    // 2. Inline visible [role="listbox"] not bound to a dropdown trigger
    const controlledIds = new Set();
    querySelectorAllDeep(document, '[role="combobox"], [aria-haspopup="listbox"]').forEach((trig) => {
      const refs = ((trig.getAttribute('aria-controls') || '') + ' ' + (trig.getAttribute('aria-owns') || ''))
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      refs.forEach((id) => controlledIds.add(id));
    });
    const listboxes = querySelectorAllDeep(document, '[role="listbox"]').filter((lb) => {
      if (!isElementVisible(lb, true)) return false;
      if (lb.id && controlledIds.has(lb.id)) return false;
      if (lb.closest('.dropdown-menu, .select__menu, .select2-dropdown, .choices__list--dropdown, [data-automation-id="promptPopUp"], .iti, [role="dialog"]')) {
        return false;
      }
      return !isClaimed(lb);
    });
    for (const lb of listboxes) {
      const optEls = Array.from(lb.querySelectorAll('[role="option"]')).filter(
        (opt) =>
          isElementVisible(opt, true) &&
          opt.getAttribute('aria-disabled') !== 'true' &&
          !opt.querySelector('[role="option"]') &&
          !isClaimed(opt)
      );
      if (optEls.length >= 2) {
        const meta = buildChoiceGroupMeta(optEls, false, sectionIdMap);
        if (meta.label) {
          markClaimed(lb);
          optEls.forEach(markClaimed);
          groups.push({
            kindType: 'choiceGroup',
            widgetType: 'inlineListbox',
            multiSelect: lb.getAttribute('aria-multiselectable') === 'true',
            el: optEls[0],
            containerEl: lb,
            optionEls: optEls,
            meta
          });
        }
      }
    }

    // 3. Interactive choice buttons / cards (<button>, [role="button"], [tabindex="0"])
    const rawCandidates = querySelectorAllDeep(document, 'button, [role="button"], [tabindex="0"]').filter((el) => {
      if (!isElementVisible(el, true)) return false;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      if (isClaimed(el) || isCustomSelectControl(el)) return false;
      const tag = el.tagName.toLowerCase();
      const role = (el.getAttribute('role') || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || tag === 'label') return false;
      if (tag === 'a') {
        const href = (el.getAttribute('href') || '').trim().toLowerCase();
        if (role !== 'button' || (href && href !== '#' && !href.startsWith('javascript:'))) return false;
      }
      if (tag === 'button') {
        const typeAttr = (el.getAttribute('type') || '').toLowerCase();
        if (typeAttr === 'submit' || typeAttr === 'reset') return false;
      }
      if (el.hasAttribute('aria-haspopup')) return false;
      const controlsAttr = (el.getAttribute('aria-controls') || '').trim();
      if (controlsAttr) {
        const controlledMenu = controlsAttr.split(/\s+/).some((id) => {
          const target = findElementById(id, el);
          if (!target) return false;
          const tRole = (target.getAttribute('role') || '').toLowerCase();
          return tRole === 'listbox' || tRole === 'menu';
        });
        if (controlledMenu) return false;
      }
      if (['combobox', 'tab', 'menuitem', 'switch', 'radio', 'option'].includes(role)) return false;
      if (
        el.closest(
          'header, nav, footer, [role="listbox"], [role="menu"], [role="tablist"], ' +
          '.dropdown-menu, .select__menu, .iti, #' + TOAST_ID
        )
      ) {
        return false;
      }
      if (tag !== 'button' && role !== 'button' && el.querySelector('button, a, input, select, textarea')) {
        return false;
      }
      const txt = getCleanNodeText(el, null);
      if (!txt || txt.length > 120) return false;
      if (/^[x×+\-?•·.]+$/i.test(txt) || ACTION_BUTTON_RX.test(txt)) return false;
      return true;
    });

    const candidateAncestorCounts = new Map();
    for (const el of rawCandidates) {
      let anc = el.parentElement;
      for (let d = 0; d < 4 && anc && anc !== document.body && anc.tagName !== 'FORM' && anc.tagName !== 'SECTION'; d++) {
        if (hasCompetingFormControls(anc)) break;
        candidateAncestorCounts.set(anc, (candidateAncestorCounts.get(anc) || 0) + 1);
        anc = anc.parentElement;
      }
    }

    const buttonBuckets = new Map();
    for (const el of rawCandidates) {
      let anc = el.parentElement;
      let bucket = null;
      for (let d = 0; d < 4 && anc && anc !== document.body && anc.tagName !== 'FORM' && anc.tagName !== 'SECTION'; d++) {
        if (hasCompetingFormControls(anc)) break;
        if ((candidateAncestorCounts.get(anc) || 0) >= 2) {
          bucket = anc;
          break;
        }
        anc = anc.parentElement;
      }
      if (!bucket) continue;
      if (!buttonBuckets.has(bucket)) buttonBuckets.set(bucket, []);
      buttonBuckets.get(bucket).push(el);
    }

    for (const [bucket, items] of buttonBuckets.entries()) {
      if (items.length < 2 || items.length > 15) continue;
      if (hasCompetingFormControls(bucket)) continue;
      const lca = findLowestCommonAncestor(items);
      if (lca && hasCompetingFormControls(lca)) continue;
      const meta = buildChoiceGroupMeta(items, false, sectionIdMap);
      if (!meta.label) continue;
      const rawKind = engine.classifyFieldRaw(meta);
      const isLangSubfield =
        typeof engine.isLanguageSubfieldCandidate === 'function' &&
        engine.isLanguageSubfieldCandidate(meta);
      const isAllowed =
        CHOICE_COMPATIBLE_KINDS.has(rawKind) ||
        isLangSubfield ||
        (rawKind === 'customCheck' && engine.resolveFieldValue('customCheck', profile, meta, opts) !== null);
      if (!isAllowed) continue;
      items.forEach(markClaimed);
      groups.push({
        kindType: 'choiceGroup',
        widgetType: 'buttonGroup',
        multiSelect: false,
        el: items[0],
        containerEl: lca || bucket,
        optionEls: items,
        meta
      });
    }

    // 4. Clickable non-semantic option cards (div/li/label/span with cursor:pointer, onclick, or data-value)
    const isClickableCardCandidate = (el, requireExplicitOrPointer) => {
      if (!isElementVisible(el, true)) return false;
      if (isClaimed(el) || isCustomSelectControl(el)) return false;
      const tag = el.tagName.toLowerCase();
      if (['input', 'select', 'textarea', 'button', 'a'].includes(tag)) return false;
      if (tag === 'label' && el.hasAttribute('for') && findElementById(el.getAttribute('for'), el)) return false;
      if (hasCompetingFormControls(el)) return false;
      if (el.querySelector('a, button, input, select, textarea, [role="radio"], [role="button"], [role="option"]')) return false;
      if (
        el.closest(
          'header, nav, footer, article, [role="listbox"], [role="menu"], [role="tablist"], ' +
          '.dropdown-menu, .select__menu, .iti, #' + TOAST_ID
        )
      ) {
        return false;
      }
      const txt = getCleanNodeText(el, null);
      if (!txt || txt.length > 120) return false;
      if (/^[x×+\-?•·.]+$/i.test(txt) || ACTION_BUTTON_RX.test(txt)) return false;
      if (requireExplicitOrPointer) {
        const hasInteractiveHint =
          el.hasAttribute('onclick') ||
          el.hasAttribute('data-value') ||
          el.hasAttribute('data-option') ||
          window.getComputedStyle(el).cursor === 'pointer';
        if (!hasInteractiveHint) return false;
      }
      return true;
    };

    const explicitCardNodes = querySelectorAllDeep(
      document,
      'label, [onclick], [data-value], [data-option], [class*="cursor-pointer" i], [class*="option" i], [class*="choice" i], [class*="answer" i], ul > li'
    );
    const clickableCardSet = new Set();
    for (const el of explicitCardNodes) {
      if (isClickableCardCandidate(el, true)) {
        clickableCardSet.add(el);
      }
    }

    // Also inspect sibling leaf-like div/span/li/p elements that use CSS-module/styled cursor:pointer without semantic class names
    const genericSiblingGroups = new Map();
    for (const el of querySelectorAllDeep(document, 'div, span, li, p')) {
      if (clickableCardSet.has(el)) continue;
      if (el.children.length > 4) continue;
      const parent = el.parentElement;
      if (!parent || parent === document.body) continue;
      const rawTxt = (el.textContent || '').trim();
      if (!rawTxt || rawTxt.length > 120) continue;
      const key = `${el.tagName}`;
      if (!genericSiblingGroups.has(parent)) genericSiblingGroups.set(parent, new Map());
      const tagMap = genericSiblingGroups.get(parent);
      if (!tagMap.has(key)) tagMap.set(key, []);
      tagMap.get(key).push(el);
    }
    for (const [parent, tagMap] of genericSiblingGroups.entries()) {
      if (hasCompetingFormControls(parent)) continue;
      for (const siblings of tagMap.values()) {
        if (siblings.length < 2 || siblings.length > 12) continue;
        for (const el of siblings) {
          if (isClickableCardCandidate(el, true)) {
            clickableCardSet.add(el);
          }
        }
      }
    }

    const cardBuckets = new Map();
    for (const card of clickableCardSet) {
      let anc = card.parentElement;
      let hasCardAncestor = false;
      while (anc && anc !== document.body) {
        if (clickableCardSet.has(anc)) {
          hasCardAncestor = true;
          break;
        }
        anc = anc.parentElement;
      }
      if (hasCardAncestor) continue;
      const parent = card.parentElement;
      if (!parent) continue;
      if (!cardBuckets.has(parent)) cardBuckets.set(parent, []);
      cardBuckets.get(parent).push(card);
    }
    for (const [bucket, items] of cardBuckets.entries()) {
      if (items.length < 2) continue;
      if (isClaimed(bucket) || items.some(isClaimed)) continue;
      const baseTag = items[0].tagName;
      if (!items.every((it) => it.tagName === baseTag)) continue;
      if (hasCompetingFormControls(bucket)) continue;
      const meta = buildChoiceGroupMeta(items, false, sectionIdMap);
      if (!meta.label) continue;
      const rawKind = engine.classifyFieldRaw(meta);
      const isLangSubfield =
        typeof engine.isLanguageSubfieldCandidate === 'function' &&
        engine.isLanguageSubfieldCandidate(meta);
      const isAllowed =
        CHOICE_COMPATIBLE_KINDS.has(rawKind) ||
        isLangSubfield ||
        (rawKind === 'customCheck' && engine.resolveFieldValue('customCheck', profile, meta, opts) !== null);
      if (!isAllowed) continue;
      const resolved = engine.resolveFieldValue(
        isLangSubfield && rawKind === 'customCheck' ? 'englishLevel' : rawKind,
        profile,
        meta,
        opts
      );
      const choiceOpts = items.map((o) => ({
        el: o,
        value: getOptionValueForElement(o),
        text: getOptionTextForElement(o)
      }));
      const hasMatch = MULTI_SELECT_CHOICE_KINDS.has(rawKind)
        ? engine.pickMatchingOptions(choiceOpts, (resolved && resolved.optionCandidates) || []).length > 0
        : Boolean(pickOptionMatch(choiceOpts, resolved, engine));
      if (!hasMatch) continue;
      items.forEach(markClaimed);
      groups.push({
        kindType: 'choiceGroup',
        widgetType: 'clickableCards',
        multiSelect: false,
        el: items[0],
        containerEl: bucket,
        optionEls: items,
        meta
      });
    }

    return groups;
  }

  function detectSectionRepeatableGroup(text, engine) {
    const norm = engine.normalizeText(text || '');
    if (!norm) return '';
    if (/\b(work experience|employment history|professional experience|experience|experiencia laboral|experiencia profesional|historial laboral)\b/.test(norm)) {
      return 'experience';
    }
    if (/\b(education|academic background|academic history|educacion|formacion academica|formacion|estudios)\b/.test(norm)) {
      return 'education';
    }
    return '';
  }

  function findRepeatableBlockContainer(el) {
    if (!el) return null;
    // Check Education containers BEFORE Experience containers (SmartRecruiters sets data-test="experience-entry" on <oc-education-entry> host)
    return (
      closestAcrossShadow(el, 'oc-education-edit-form, [data-test*="education-edit-form" i], [data-test*="education-entry" i], oc-education-entry, [data-automation-id*="education-"]') ||
      closestAcrossShadow(el, 'oc-experience-edit-form, [data-test*="experience-edit-form" i], [data-test*="experience-entry" i], oc-experience-entry, [data-automation-id*="workExperience-"]') ||
      closestAcrossShadow(el, '[data-repeatable-item], [class*="experience-item" i], [class*="education-item" i], [class*="experience-edit-form" i], [class*="education-edit-form" i], [class*="entry-item" i], .entry, fieldset') ||
      null
    );
  }

  function inferRepeatableGroupFromBlock(block) {
    if (!block || typeof block.matches !== 'function') return '';
    if (block.matches('oc-education-edit-form, [data-test*="education-edit-form" i], [data-test*="education-entry" i], oc-education-entry, [data-automation-id*="education-"], [class*="education-item" i], [class*="education-edit-form" i]')) {
      return 'education';
    }
    if (block.matches('oc-experience-edit-form, [data-test*="experience-edit-form" i], [data-test*="experience-entry" i], oc-experience-entry, [data-automation-id*="workExperience-"], [class*="experience-item" i], [class*="experience-edit-form" i]')) {
      return 'experience';
    }
    return '';
  }

  function assignRepeatableEntryIndices(descriptors, engine) {
    const groupBlocks = { experience: [], education: [] };

    for (const item of descriptors) {
      if (!item || !item.meta || !item.el) continue;
      // Skip if engine already detects explicit indexed name/id/header
      if (typeof engine.detectRepeatableContext === 'function' && engine.detectRepeatableContext(item.meta)) {
        continue;
      }
      const block = findRepeatableBlockContainer(item.el);
      if (!block) continue;

      const group =
        inferRepeatableGroupFromBlock(block) ||
        detectSectionRepeatableGroup(
          [item.meta.sectionHeader, item.meta.groupLabel].filter(Boolean).join(' '),
          engine
        );
      if (!group) continue;

      const list = groupBlocks[group];
      let idx = list.indexOf(block);
      if (idx === -1) {
        idx = list.length;
        list.push(block);
      }
      item.meta.entryGroup = group;
      item.meta.entryIndex = idx;
    }
  }

  function waitForDomMutation(target, timeoutMs) {
    const root = target && target.nodeType === 1 ? target : document.body;
    const ms = timeoutMs || 650;
    return new Promise((resolve) => {
      if (typeof MutationObserver !== 'function' || !root) {
        setTimeout(() => resolve(false), Math.min(ms, 250));
        return;
      }
      let settled = false;
      let settleTimer = null;
      const done = (mutated) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        if (settleTimer) clearTimeout(settleTimer);
        observer.disconnect();
        resolve(mutated);
      };
      const observer = new MutationObserver(() => {
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => done(true), 80);
      });
      try {
        observer.observe(root, { childList: true, subtree: true, attributes: false });
      } catch (_err) {
        setTimeout(() => resolve(false), Math.min(ms, 250));
        return;
      }
      const hardTimer = setTimeout(() => done(false), ms);
    });
  }

  function isSafeAddEntryButton(btn, group, engine) {
    if (!btn || !isElementVisible(btn, true)) return false;
    const tag = (btn.tagName || '').toLowerCase();
    if (tag !== 'button' && btn.getAttribute('role') !== 'button' && !/button/i.test(tag)) return false;
    const type = (btn.getAttribute('type') || '').toLowerCase();
    if (type === 'submit') return false;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;

    const autoId = engine.normalizeText(btn.getAttribute('data-automation-id') || '');
    const textNorm = engine.normalizeText(getCleanNodeText(btn, null));
    const ariaNorm = engine.normalizeText(btn.getAttribute('aria-label') || '');
    const combined = [textNorm, ariaNorm].filter(Boolean).join(' ');
    if (!combined && !autoId) return false;

    // Hard negative guards: never click submit/next/remove buttons
    const negRx = /\b(submit|apply|next|continue|save|finish|send|delete|remove|cancel|back|enviar|aplicar|siguiente|continuar|guardar|eliminar|borrar|cancelar|atras)\b/;
    if (negRx.test(combined)) return false;

    const genericAddRx = /^(?:\+\s*)?(?:add|add another|add entry|add new|add item|anadir|anadir otro|anadir otra|anadir nuevo|anadir nueva|agregar|agregar otro|agregar otra|agregar nuevo|agregar nueva)$/;
    const isGenericAdd =
      autoId === 'add' ||
      autoId === 'add-button' ||
      (textNorm && genericAddRx.test(textNorm)) ||
      (ariaNorm && genericAddRx.test(ariaNorm));
    if (group === 'experience') {
      return isGenericAdd || /\b(add|anadir|agregar)\b.*\b(experience|work|employment|job|position|role|experiencia|empleo|puesto)\b/.test(combined);
    }
    if (group === 'education') {
      return isGenericAdd || /\b(add|anadir|agregar)\b.*\b(education|school|degree|university|educacion|formacion|estudios|titulo)\b/.test(combined);
    }
    return false;
  }

  const REPEATABLE_SECTION_SELECTOR =
    'section, fieldset, [role="region"], [data-automation-id*="Section" i], [data-test*="experience" i], [data-test*="education" i], ' +
    '[data-testid*="experience" i], [data-testid*="education" i], [class*="section" i], oc-experience-section, oc-education-section, spl-section';
  const REPEATABLE_HEADER_SELECTOR = 'h1, h2, h3, h4, h5, h6, legend, [data-automation-id*="Header"], [class*="title" i]';

  function getRepeatableSectionHeader(sec) {
    if (!sec) return { el: null, text: '' };
    const headers = querySelectorAllDeep(sec, REPEATABLE_HEADER_SELECTOR);
    for (const h of headers) {
      if (hasFormControls(h)) continue;
      const txt = getCleanNodeText(h, null, { includeShadow: true });
      if (txt && txt.length <= 120) {
        return { el: h, text: txt };
      }
    }
    const attrTxt = (sec.getAttribute('aria-label') || sec.getAttribute('label') || '').trim();
    return { el: null, text: attrTxt };
  }

  function findRepeatableSectionsForGroup(groupKey, engine) {
    const sections = querySelectorAllDeep(document, REPEATABLE_SECTION_SELECTOR);
    const matched = [];
    for (const sec of sections) {
      if (!isElementVisible(sec, true)) continue;
      const { text: headerTxt } = getRepeatableSectionHeader(sec);
      if (detectSectionRepeatableGroup(headerTxt, engine) !== groupKey) continue;
      matched.push(sec);
    }
    // Prefer innermost matching section when wrappers nest
    return matched.filter((sec) => !matched.some((other) => other !== sec && containsAcrossShadow(sec, other)));
  }

  async function expandRepeatableSectionsIfNeeded(profile, engine) {
    const groups = [
      { key: 'experience', desired: Array.isArray(profile.experience) ? profile.experience.length : 0 },
      { key: 'education', desired: Array.isArray(profile.education) ? profile.education.length : 0 }
    ];

    for (const g of groups) {
      if (g.desired <= 0) continue;
      const sections = findRepeatableSectionsForGroup(g.key, engine);
      for (const sec of sections) {
        if (EXPANDED_SECTIONS.has(sec)) continue;

        const countState = () => {
          const inputs = querySelectorAllDeep(sec, FORM_CONTROL_SELECTOR).filter((el) => isControlAvailable(el));
          const blocks = new Set();
          for (const inp of inputs) {
            const blk = findRepeatableBlockContainer(inp);
            if (blk && containsAcrossShadow(sec, blk)) blocks.add(blk);
          }
          return { inputCount: inputs.length, blockCount: blocks.size, inputs };
        };

        const initial = countState();
        // If controls inside this section were already filled by the extension on a previous run
        // and block containers were not recognized, avoid clicking Add again on re-invocation.
        if (initial.blockCount === 0 && initial.inputs.some((inp) => wasFilledByExtension(inp))) {
          EXPANDED_SECTIONS.add(sec);
          break;
        }

        // Only expand if we have fewer blocks than profile entries (cap at 5 clicks)
        const needed = Math.min(5, g.desired - initial.blockCount);
        if (needed <= 0) {
          EXPANDED_SECTIONS.add(sec);
          break;
        }

        let clicksSucceeded = 0;
        for (let k = 0; k < needed; k++) {
          const before = countState();
          const nativeBtns = querySelectorAllDeep(sec, 'button, [role="button"]');
          const addBtn =
            nativeBtns.find((b) => isSafeAddEntryButton(b, g.key, engine)) ||
            querySelectorAllDeep(sec, 'spl-button').find((b) => isSafeAddEntryButton(b, g.key, engine));
          if (!addBtn) break;
          clickLikeUser(addBtn);
          clicksSucceeded++;
          await waitForDomMutation(sec, 650);
          const after = countState();
          const addBtnStillUsable =
            isElementVisible(addBtn, true) &&
            !addBtn.disabled &&
            addBtn.getAttribute('aria-disabled') !== 'true';
          if (!addBtnStillUsable || (after.inputCount <= before.inputCount && after.blockCount <= before.blockCount)) {
            break;
          }
        }
        if (clicksSucceeded > 0) {
          EXPANDED_SECTIONS.add(sec);
        }
        break;
      }
    }
  }

  function isRepeatableSectionRequired(sec, headerEl, headerText) {
    if (!sec) return false;
    if (REQUIRED_ASTERISK_RX.test(headerText || '')) return true;
    if (
      (typeof sec.hasAttribute === 'function' && sec.hasAttribute('required')) ||
      sec.getAttribute('aria-required') === 'true' ||
      sec.getAttribute('data-required') === 'true' ||
      hasRequiredClass(sec)
    ) {
      return true;
    }
    if (
      headerEl &&
      (hasVisibleRequiredAsterisk(headerEl, null) || hasRequiredPseudoAsterisk(headerEl) || hasRequiredClass(headerEl))
    ) {
      return true;
    }
    const errText = getCleanNodeText(sec, null, { includeShadow: true }).toLowerCase();
    if (/\b(required|obligatori[oa]|is required|es obligatori[oa])\b/.test(errText) &&
        querySelectorAllDeep(sec, '[role="alert"], .error, [class*="error" i], [class*="invalid" i]').some((n) => isElementVisible(n, true))) {
      return true;
    }
    return false;
  }

  function collectMissingRequiredRepeatableSections(engine, pendingRequired) {
    const seen = new Set(pendingRequired);
    for (const groupKey of ['experience', 'education']) {
      const sections = findRepeatableSectionsForGroup(groupKey, engine);
      for (const sec of sections) {
        const { el: headerEl, text: headerText } = getRepeatableSectionHeader(sec);
        if (!isRepeatableSectionRequired(sec, headerEl, headerText)) continue;
        const inputs = querySelectorAllDeep(sec, FORM_CONTROL_SELECTOR).filter((el) => isControlAvailable(el));
        if (inputs.length > 0) continue;
        const entryItems = querySelectorAllDeep(
          sec,
          '[data-repeatable-item], [data-automation-id*="workExperience-"], [data-automation-id*="education-"], [class*="experience-item" i], [class*="education-item" i]'
        ).filter((n) => isElementVisible(n, true));
        if (entryItems.length > 0) continue;
        const nativeBtns = querySelectorAllDeep(sec, 'button, [role="button"]');
        const addBtn =
          nativeBtns.find((b) => isSafeAddEntryButton(b, groupKey, engine)) ||
          querySelectorAllDeep(sec, 'spl-button').find((b) => isSafeAddEntryButton(b, groupKey, engine));
        markElement(addBtn || sec, 'pending', true);
        const cleanLabel = String(headerText || (groupKey === 'education' ? 'Education' : 'Experience'))
          .replace(/[*\u2731\uFE61\uFF0A]/g, '')
          .replace(/\s+/g, ' ')
          .trim() || (groupKey === 'education' ? 'Education' : 'Experience');
        if (!seen.has(cleanLabel)) {
          seen.add(cleanLabel);
          pendingRequired.push(cleanLabel);
        }
      }
    }
  }

  function reconcileNewlyRequiredEmptyControls(
    engine,
    sectionIdMap,
    handledEmptyRequiredEls,
    handledGroupMemberEls,
    deferredOptionalChoiceGroups,
    pendingRequired
  ) {
    for (const entry of deferredOptionalChoiceGroups || []) {
      const item = entry.item;
      const opts = item.optionEls || item.checkboxes || [];
      if (opts.some((o) => handledEmptyRequiredEls.has(o))) continue;
      const isSelected =
        item.kindType === 'checkboxGroup'
          ? opts.some((c) => c.checked)
          : opts.some((o) => isChoiceOptionSelected(o));
      if (!isSelected && isRequiredChoiceGroup(item)) {
        markElement(entry.pendingEl, 'pending');
        for (const o of opts) handledEmptyRequiredEls.add(o);
        pendingRequired.push(formatPendingLabel(item.meta, entry.fallbackLabel));
      }
    }

    const currentInputs = querySelectorAllDeep(document, FORM_CONTROL_SELECTOR)
      .filter((el) => isControlAvailable(el));
    const radioGroups = new Map();

    for (const el of currentInputs) {
      const tag = el.tagName.toLowerCase();
      const type = (el.type || '').toLowerCase();

      if (tag === 'input' && type === 'radio') {
        let groupKey;
        if (el.name) {
          const formScope = el.form ? Array.prototype.indexOf.call(document.forms, el.form) : -1;
          groupKey = `form:${formScope}:name:${el.name}`;
        } else {
          groupKey = getOptionGroupContainer(el) || el;
        }
        if (!radioGroups.has(groupKey)) radioGroups.set(groupKey, []);
        radioGroups.get(groupKey).push(el);
        continue;
      }

      if (handledEmptyRequiredEls.has(el)) continue;
      if (tag === 'input' && type === 'checkbox' && handledGroupMemberEls.has(el)) continue;

      const isCustomSelect = isCustomSelectControl(el);
      if (tag === 'input' && !isCustomSelect) {
        const parentCombo = closestAcrossShadow(el, '[role="combobox"], [aria-haspopup="listbox"]');
        if (parentCombo && parentCombo !== el && isElementVisible(parentCombo, true)) {
          continue;
        }
      }

      let isEmpty = false;
      let fallbackLabel = 'Campo obligatorio';
      let markTargetEl = el;
      if (tag === 'input' && type === 'checkbox') {
        isEmpty = !el.checked;
        fallbackLabel = 'Casilla obligatoria';
        markTargetEl = getChoiceProxyElement(el) || el;
      } else if (isCustomSelect) {
        isEmpty =
          !wasFilledByExtensionUnreadable(el) &&
          looksLikePlaceholderText(getCustomSelectText(el), extractLabelText(el), engine);
        fallbackLabel = 'Desplegable obligatorio';
      } else if (tag === 'select') {
        isEmpty = !isSelectFilled(el) && !wasFilledByExtension(el);
        fallbackLabel = 'Selector obligatorio';
      } else {
        isEmpty = !(el.value || '').trim();
      }
      if (!isEmpty) continue;

      const freshMeta = makeStandardDescriptor(el, tag, type, isCustomSelect, sectionIdMap, engine).meta;
      if (!isRequiredField(el, freshMeta)) continue;

      markElement(markTargetEl, 'pending');
      handledEmptyRequiredEls.add(el);
      pendingRequired.push(formatPendingLabel(freshMeta, fallbackLabel));
    }

    for (const radios of radioGroups.values()) {
      if (radios.some((r) => handledEmptyRequiredEls.has(r) || r.checked)) continue;
      const first = radios[0];
      const containerEl = findLowestCommonAncestor(radios) || first.parentElement;
      const groupItem = {
        kindType: 'radioGroup',
        el: first,
        containerEl,
        radios,
        optionEls: radios,
        meta: buildChoiceGroupMeta(radios, false, sectionIdMap)
      };
      if (!isRequiredChoiceGroup(groupItem)) continue;

      const groupContainer =
        containerEl &&
        isElementVisible(containerEl, true) &&
        !containsOtherFormControls(containerEl, radios)
          ? containerEl
          : null;
      const pendingEl = groupContainer || getChoiceProxyElement(first) || first;
      markElement(pendingEl, 'pending');
      for (const r of radios) handledEmptyRequiredEls.add(r);
      pendingRequired.push(formatPendingLabel(groupItem.meta, 'Radio obligatorio'));
    }
  }

  async function runAutofill(profile, options) {
    const engine = globalThis.JobAutofillEngine;
    const opts = Object.assign({ overwrite: false, phoneFormatOverride: '' }, options || {});

    if (atsCaptureState.active) {
      syncAtsCaptureState();
      endAtsCapture();
    }

    clearMarks(Boolean(opts.preserveCvMarks));
    await expandRepeatableSectionsIfNeeded(profile, engine);

    // Collect candidate form elements (including open Shadow DOM and styled hidden radios/checkboxes)
    const rawInputs = querySelectorAllDeep(document, FORM_CONTROL_SELECTOR)
      .filter((el) => isControlAvailable(el));
    const domOrderMap = new Map();
    rawInputs.forEach((el, idx) => domOrderMap.set(el, idx));
    const sectionIdMap = new WeakMap();

    // Group radio buttons by name/container and multi-option checkbox groups by container
    const radioGroups = new Map();
    const checkboxContainers = new Map();
    const descriptors = [];
    const claimedElements = new Set();

    const registerClaimed = (el) => {
      if (!el) return;
      claimedElements.add(el);
      const lbl = findLabelForInput(el);
      if (lbl) claimedElements.add(lbl);
    };

    for (const el of rawInputs) {
      const tag = el.tagName.toLowerCase();
      const type = (el.type || '').toLowerCase();

      if (tag === 'input' && type === 'radio') {
        registerClaimed(el);
        let groupKey;
        if (el.name) {
          const formScope = el.form ? Array.prototype.indexOf.call(document.forms, el.form) : -1;
          groupKey = `form:${formScope}:name:${el.name}`;
        } else {
          const container = getOptionGroupContainer(el);
          groupKey = container || el;
        }
        if (!radioGroups.has(groupKey)) {
          radioGroups.set(groupKey, []);
        }
        radioGroups.get(groupKey).push(el);
        continue;
      }

      if (tag === 'input' && type === 'checkbox') {
        registerClaimed(el);
        const container = getOptionGroupContainer(el);
        if (container) {
          if (!checkboxContainers.has(container)) {
            checkboxContainers.set(container, []);
          }
          checkboxContainers.get(container).push(el);
          continue;
        }
      }

      const isCustomSelect = isCustomSelectControl(el);
      if (tag === 'input' && !isCustomSelect) {
        const parentCombo = closestAcrossShadow(el, '[role="combobox"], [aria-haspopup="listbox"]');
        if (parentCombo && parentCombo !== el && isElementVisible(parentCombo, true)) {
          continue;
        }
      }

      claimedElements.add(el);
      descriptors.push(makeStandardDescriptor(el, tag, type, isCustomSelect, sectionIdMap, engine));
    }

    for (const boxes of checkboxContainers.values()) {
      if (boxes.length >= 2) {
        const boxSet = new Set(boxes);
        const firstIdx = domOrderMap.get(boxes[0]);
        const lastIdx = domOrderMap.get(boxes[boxes.length - 1]);
        let hasInterveningControls = false;
        if (firstIdx !== undefined && lastIdx !== undefined) {
          for (let k = firstIdx + 1; k < lastIdx; k++) {
            if (!boxSet.has(rawInputs[k])) {
              hasInterveningControls = true;
              break;
            }
          }
        }
        const hasStandaloneBooleanBox = boxes.some((b) => {
          const boxMeta = makeStandardDescriptor(b, 'input', 'checkbox', false, sectionIdMap, engine).meta;
          const singleKind = engine.classifyFieldRaw(boxMeta);
          return (
            singleKind === 'privacyConsent' ||
            singleKind === 'languageFluentCheck' ||
            (typeof engine.isDeclarationField === 'function' && engine.isDeclarationField(boxMeta)) ||
            (typeof engine.isMarketingOptInField === 'function' && engine.isMarketingOptInField(boxMeta))
          );
        });
        if (!hasInterveningControls && !hasStandaloneBooleanBox) {
          const groupMeta = buildChoiceGroupMeta(boxes, true, sectionIdMap);
          const groupKind = groupMeta.label ? engine.classifyFieldRaw(groupMeta) : null;
          const isAllowedGroup =
            groupMeta.label &&
            (CHOICE_COMPATIBLE_KINDS.has(groupKind) ||
              (groupKind === 'customCheck' && engine.resolveFieldValue('customCheck', profile, groupMeta, opts) !== null));
          if (isAllowedGroup) {
            descriptors.push({
              kindType: 'checkboxGroup',
              el: boxes[0],
              containerEl: findLowestCommonAncestor(boxes),
              checkboxes: boxes,
              optionEls: boxes,
              meta: groupMeta
            });
            continue;
          }
        }
      }
      for (const box of boxes) {
        descriptors.push(makeStandardDescriptor(box, 'input', 'checkbox', false, sectionIdMap, engine));
      }
    }

    for (const radios of radioGroups.values()) {
      const first = radios[0];
      descriptors.push({
        kindType: 'radioGroup',
        el: first,
        containerEl: findLowestCommonAncestor(radios) || first.parentElement,
        radios,
        optionEls: radios,
        meta: buildChoiceGroupMeta(radios, false, sectionIdMap)
      });
    }

    const customChoiceGroups = collectCustomChoiceGroups(claimedElements, engine, profile, opts, sectionIdMap);
    if (customChoiceGroups.length > 0) {
      const choiceContainers = customChoiceGroups.map((g) => g.containerEl).filter(Boolean);
      const choiceLabels = new Set(
        customChoiceGroups.map((g) => engine.normalizeText((g.meta && g.meta.label) || '')).filter(Boolean)
      );
      for (let idx = descriptors.length - 1; idx >= 0; idx--) {
        const d = descriptors[idx];
        if (d.kindType !== 'standard' || d.meta.tagName !== 'input' || d.meta.type !== 'checkbox') continue;
        const isVisuallyHiddenBox = !isElementVisible(d.el, true) || isVisuallyTinyOrClipped(d.el);
        if (!isVisuallyHiddenBox) continue;
        const normLbl = engine.normalizeText(d.meta.label || '');
        const sharesContainer = choiceContainers.some(
          (c) => c.contains(d.el) || (d.el.parentElement && d.el.parentElement.contains(c))
        );
        if (sharesContainer || (normLbl && choiceLabels.has(normLbl))) {
          descriptors.splice(idx, 1);
        }
      }
    }
    descriptors.push(...customChoiceGroups);

    // Preserve true DOM order across standard controls, deferred checkboxes/radios, and custom choice groups
    descriptors.sort((a, b) => {
      const idxA = domOrderMap.has(a.el) ? domOrderMap.get(a.el) : -1;
      const idxB = domOrderMap.has(b.el) ? domOrderMap.get(b.el) : -1;
      if (idxA >= 0 && idxB >= 0) return idxA - idxB;
      if (a.el && b.el && typeof a.el.compareDocumentPosition === 'function') {
        const pos = a.el.compareDocumentPosition(b.el);
        if (!(pos & Node.DOCUMENT_POSITION_DISCONNECTED)) {
          if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
          if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
        }
      }
      if (idxA >= 0) return -1;
      if (idxB >= 0) return 1;
      return 0;
    });

    // Mark adjacent phone country code context
    for (const item of descriptors) {
      if (item.meta.type === 'tel' || /phone|tel|movil/.test(engine.buildSearchBlob(item.meta))) {
        item.meta.hasAdjacentCountryCode = hasAdjacentPhoneCountryCode(item.el);
      }
    }

    assignRepeatableEntryIndices(descriptors, engine);

    const classifications = engine.resolveFormClassifications(descriptors.map((d) => d.meta), profile);
    const workAuthContext = typeof engine.analyzeFormWorkAuthContext === 'function'
      ? engine.analyzeFormWorkAuthContext(descriptors.map((d) => d.meta), classifications)
      : null;
    const resolveOpts = workAuthContext ? Object.assign({}, opts, { workAuthContext }) : opts;
    for (let i = 0; i < descriptors.length; i++) {
      if (classifications[i] === 'phone') {
        descriptors[i].meta.hasAdjacentCountryCode = hasRelatedPhoneCountryCode(i, descriptors, classifications);
      }
    }

    let filled = 0;
    let corrected = 0;
    let skipped = 0;
    let didMutateChoiceOrSelect = false;
    const pendingRequired = [];
    const pendingReview = [];
    const unmappedRequired = [];
    const isUnmappedField = (kind, res) => !kind || (kind === 'customCheck' && !res);
    const recordPendingRequired = (item, fieldKind, resolved, fallbackLabel) => {
      const label = formatPendingLabel(item.meta, fallbackLabel);
      pendingRequired.push(label);
      if (isUnmappedField(fieldKind, resolved)) {
        unmappedRequired.push(label);
        console.info(`[job-autofill] sin mapeo conocido: ${label}`);
      }
    };
    const handledEmptyRequiredEls = new Set();
    const handledGroupMemberEls = new Set();
    const deferredOptionalChoiceGroups = [];
    const isDeclarationMeta = (meta) =>
      Boolean(meta && typeof engine.isDeclarationField === 'function' && engine.isDeclarationField(meta));
    const isMarketingOptInMeta = (meta) =>
      Boolean(meta && typeof engine.isMarketingOptInField === 'function' && engine.isMarketingOptInField(meta));
    const hasOptionCandidates = (res) =>
      Boolean(
        res &&
          (res.value ||
            res.optionGroups ||
            (res.optionCandidates && res.optionCandidates.length) ||
            (res.fallbackOptionCandidates && res.fallbackOptionCandidates.length))
      );

    for (let i = 0; i < descriptors.length; i++) {
      const item = descriptors[i];
      const fieldKind = classifications[i];
      const resolved = fieldKind
        ? engine.resolveFieldValue(fieldKind, profile, item.meta, resolveOpts)
        : null;

      if (item.kindType === 'radioGroup') {
        for (const r of item.radios) handledGroupMemberEls.add(r);
        const checkedRadio = item.radios.find((r) => r.checked);
        const alreadyChecked = Boolean(checkedRadio) || wasGroupFilledByExtension(item.radios, item.containerEl);
        if (alreadyChecked && (!opts.overwrite || !hasOptionCandidates(resolved))) {
          if (checkedRadio && !wasFilledByExtension(checkedRadio)) {
            const stateText = getOptionTextForElement(checkedRadio) || checkedRadio.value || 'marcada';
            maybeFlagPrecheckedMarketingChoice(
              item.meta,
              isRequiredChoiceGroup(item),
              getChoiceProxyElement(checkedRadio) || checkedRadio,
              stateText,
              pendingReview,
              engine
            );
          }
          skipped++;
          continue;
        }
        if (hasOptionCandidates(resolved)) {
          const radioOpts = item.radios.map((r) => ({
            el: r,
            value: r.value,
            text: getOptionTextForElement(r) || r.value
          }));
          const matchRes = pickOptionMatchWithMeta(radioOpts, resolved, engine);
          const match = matchRes && matchRes.match;
          if (match && match.el) {
            const visualEl = selectChoiceInput(match.el, true);
            recordExtensionGroupFill([match.el], item.containerEl, {
              value: match.text || match.value || 'true',
              unreadableState: !match.el.checked
            });
            didMutateChoiceOrSelect = true;
            if (matchRes.isSubstitution) {
              markElement(visualEl, 'review');
              pendingReview.push(formatSubstitutionReviewLabel(item.meta, match.text || match.value));
            } else {
              markElement(visualEl, 'filled');
            }
            filled++;
            continue;
          }
        }
        if (!alreadyChecked) {
          const groupContainer =
            item.containerEl &&
            isElementVisible(item.containerEl, true) &&
            !containsOtherFormControls(item.containerEl, item.radios)
              ? item.containerEl
              : null;
          const pendingEl = groupContainer || getChoiceProxyElement(item.el) || item.el;
          if (isRequiredChoiceGroup(item)) {
            markElement(pendingEl, 'pending');
            for (const r of item.radios) handledEmptyRequiredEls.add(r);
            pendingRequired.push(formatPendingLabel(item.meta, 'Radio obligatorio'));
          } else if (isDeclarationMeta(item.meta) || isUnmatchedReferralMeta(fieldKind, resolved)) {
            markElement(pendingEl, 'review');
            pendingReview.push(
              formatPendingLabel(item.meta, isDeclarationMeta(item.meta) ? 'Declaracion para revisar' : 'Campo para revisar')
            );
          }
        }
        continue;
      }

      if (item.kindType === 'checkboxGroup') {
        for (const c of item.checkboxes) handledGroupMemberEls.add(c);
        const alreadyChecked =
          item.checkboxes.some((c) => c.checked) || wasGroupFilledByExtension(item.checkboxes, item.containerEl);
        if (alreadyChecked && !opts.overwrite) {
          skipped++;
          continue;
        }
        if (hasOptionCandidates(resolved)) {
          const boxOpts = item.checkboxes.map((c) => ({
            el: c,
            value: c.value,
            text: getOptionTextForElement(c) || c.value
          }));
          const isMulti = MULTI_SELECT_CHOICE_KINDS.has(fieldKind);
          let matches = [];
          let isSubstitution = false;
          if (isMulti) {
            matches =
              resolved.optionGroups && typeof engine.pickOptionsFromGroups === 'function'
                ? engine.pickOptionsFromGroups(boxOpts, resolved.optionGroups)
                : engine.pickMatchingOptions(
                    boxOpts,
                    resolved.optionCandidates || [resolved.value]
                  );
          } else {
            const singleRes = pickOptionMatchWithMeta(boxOpts, resolved, engine);
            if (singleRes && singleRes.match) {
              matches = [singleRes.match];
              isSubstitution = Boolean(singleRes.isSubstitution);
            }
          }
          if (matches.length > 0) {
            const matchedEls = new Set(matches.map((m) => m.el));
            if (opts.overwrite) {
              for (const box of item.checkboxes) {
                if (box.checked && !matchedEls.has(box)) {
                  selectChoiceInput(box, false);
                }
              }
            }
            for (const match of matches) {
              const visualEl = selectChoiceInput(match.el, true);
              markElement(visualEl, isSubstitution ? 'review' : 'filled');
            }
            didMutateChoiceOrSelect = true;
            if (isSubstitution) {
              pendingReview.push(
                formatSubstitutionReviewLabel(item.meta, matches.map((m) => m.text || m.value).filter(Boolean).join(', '))
              );
            }
            filled++;
            continue;
          }
        }
        if (!alreadyChecked) {
          const pendingEl = getChoiceProxyElement(item.el) || item.containerEl || item.el;
          if (isRequiredChoiceGroup(item)) {
            markElement(pendingEl, 'pending');
            for (const c of item.checkboxes) handledEmptyRequiredEls.add(c);
            pendingRequired.push(formatPendingLabel(item.meta, 'Casillas obligatorias'));
          } else {
            deferredOptionalChoiceGroups.push({ item, pendingEl, fallbackLabel: 'Casillas obligatorias' });
            if (isDeclarationMeta(item.meta) || isUnmatchedReferralMeta(fieldKind, resolved)) {
              markElement(pendingEl, 'review');
              pendingReview.push(
                formatPendingLabel(item.meta, isDeclarationMeta(item.meta) ? 'Declaracion para revisar' : 'Campo para revisar')
              );
            }
          }
        }
        continue;
      }

      if (item.kindType === 'choiceGroup') {
        for (const o of item.optionEls) handledGroupMemberEls.add(o);
        const selectedOpt = item.optionEls.find((o) => isChoiceOptionSelected(o));
        const alreadySelected = Boolean(selectedOpt) || wasGroupFilledByExtension(item.optionEls, item.containerEl);
        if (alreadySelected && (!opts.overwrite || !hasOptionCandidates(resolved))) {
          if (selectedOpt && !wasFilledByExtension(selectedOpt)) {
            const stateText = getOptionTextForElement(selectedOpt) || getOptionValueForElement(selectedOpt) || 'marcada';
            maybeFlagPrecheckedMarketingChoice(
              item.meta,
              isRequiredChoiceGroup(item),
              selectedOpt,
              stateText,
              pendingReview,
              engine
            );
          }
          skipped++;
          continue;
        }
        let clickFailed = false;
        if (hasOptionCandidates(resolved)) {
          const choiceOpts = item.optionEls.map((o) => ({
            el: o,
            value: getOptionValueForElement(o),
            text: getOptionTextForElement(o)
          }));
          if (item.multiSelect) {
            const matches =
              resolved.optionGroups && typeof engine.pickOptionsFromGroups === 'function'
                ? engine.pickOptionsFromGroups(choiceOpts, resolved.optionGroups)
                : engine.pickMatchingOptions(
                    choiceOpts,
                    resolved.optionCandidates || [resolved.value]
                  );
            if (matches.length > 0) {
              const acceptedMatches = [];
              let anyVerified = false;
              let anyFailed = false;
              for (const m of matches) {
                const clickRes = await clickAndVerifyChoiceOption(m.el, item.optionEls);
                if (clickRes.verified || !clickRes.hasReadableState) {
                  if (clickRes.verified) anyVerified = true;
                  acceptedMatches.push(m);
                  markElement(m.el, 'filled');
                } else {
                  anyFailed = true;
                }
              }
              if (acceptedMatches.length > 0) {
                const acceptedEls = acceptedMatches.map((m) => m.el).filter(Boolean);
                recordExtensionGroupFill(acceptedEls, item.containerEl, {
                  value: acceptedMatches.map((m) => m.text || m.value).filter(Boolean).join(', '),
                  unreadableState: !anyVerified
                });
                didMutateChoiceOrSelect = true;
                filled++;
                continue;
              }
              clickFailed = anyFailed;
            }
          } else {
            const matchRes = pickOptionMatchWithMeta(choiceOpts, resolved, engine);
            const match = matchRes && matchRes.match;
            if (match && match.el) {
              const clickRes = await clickAndVerifyChoiceOption(match.el, item.optionEls);
              if (clickRes.verified || !clickRes.hasReadableState) {
                recordExtensionGroupFill([match.el], item.containerEl, {
                  value: match.text || match.value || '',
                  unreadableState: !clickRes.verified
                });
                didMutateChoiceOrSelect = true;
                if (matchRes.isSubstitution) {
                  markElement(match.el, 'review');
                  pendingReview.push(formatSubstitutionReviewLabel(item.meta, match.text || match.value));
                } else {
                  markElement(match.el, 'filled');
                }
                filled++;
                continue;
              }
              clickFailed = true;
            }
          }
        }
        if (!alreadySelected) {
          const pendingEl = item.containerEl || item.el;
          if (isRequiredChoiceGroup(item)) {
            markElement(pendingEl, 'pending');
            for (const o of item.optionEls) handledEmptyRequiredEls.add(o);
            if (item.containerEl) handledEmptyRequiredEls.add(item.containerEl);
            pendingRequired.push(formatPendingLabel(item.meta, 'Seleccion obligatoria'));
          } else {
            deferredOptionalChoiceGroups.push({ item, pendingEl, fallbackLabel: 'Seleccion obligatoria' });
            if (clickFailed || isDeclarationMeta(item.meta) || isUnmatchedReferralMeta(fieldKind, resolved)) {
              markElement(pendingEl, 'review');
              pendingReview.push(
                formatPendingLabel(
                  item.meta,
                  clickFailed
                    ? 'No se pudo verificar la seleccion'
                    : isDeclarationMeta(item.meta)
                      ? 'Declaracion para revisar'
                      : 'Campo para revisar'
                )
              );
            }
          }
        }
        continue;
      }

      const el = item.el;
      const tag = item.meta.tagName;
      const type = item.meta.type;

      if (type === 'checkbox') {
        if (resolved && resolved.checked) {
          if (!el.checked && (!wasFilledByExtension(el) || opts.overwrite)) {
            const visualEl = selectChoiceInput(el, true);
            markElement(visualEl, 'filled');
            didMutateChoiceOrSelect = true;
            filled++;
          } else {
            skipped++;
          }
        } else if (el.checked) {
          if (!wasFilledByExtension(el) && isMarketingOptInMeta(item.meta) && !isStandaloneCheckboxRequired(el)) {
            markElement(getChoiceProxyElement(el) || el, 'review');
            pendingReview.push(formatPrecheckedMarketingReviewLabel(item.meta, 'marcada'));
          }
          skipped++;
        } else if (isRequiredField(el, item.meta)) {
          markElement(getChoiceProxyElement(el) || el, 'pending');
          handledEmptyRequiredEls.add(el);
          pendingRequired.push(formatPendingLabel(item.meta, 'Casilla obligatoria'));
        } else if (isDeclarationMeta(item.meta)) {
          markElement(getChoiceProxyElement(el) || el, 'review');
          pendingReview.push(formatPendingLabel(item.meta, 'Declaracion para revisar'));
        }
        continue;
      }

      if (item.kindType === 'customSelect') {
        const currentText = getCustomSelectText(el);
        const looksPlaceholder = looksLikePlaceholderText(currentText, item.meta.label, engine);
        const alreadyFilledByExtUnreadable = wasFilledByExtensionUnreadable(el);
        const alreadyFilled = !looksPlaceholder || alreadyFilledByExtUnreadable;
        if (alreadyFilled && (!opts.overwrite || !hasOptionCandidates(resolved))) {
          if (!looksPlaceholder && !wasFilledByExtension(el)) {
            maybeFlagPrecheckedMarketingChoice(
              item.meta,
              isRequiredField(el, item.meta),
              el,
              currentText,
              pendingReview,
              engine
            );
          }
          skipped++;
          continue;
        }
        if (hasOptionCandidates(resolved)) {
          const selectRes = await setCustomSelectValue(el, resolved, engine);
          if (selectRes && selectRes.ok) {
            const postText = getCustomSelectText(el);
            recordExtensionFill(el, {
              value: selectRes.matchedText || postText,
              unreadableState: looksLikePlaceholderText(postText, item.meta.label, engine)
            });
            didMutateChoiceOrSelect = true;
            if (selectRes.isSubstitution) {
              markElement(el, 'review');
              pendingReview.push(formatSubstitutionReviewLabel(item.meta, selectRes.matchedText));
            } else {
              markElement(el, 'filled');
            }
            filled++;
            continue;
          }
        }
        if (!alreadyFilled) {
          if (isRequiredField(el, item.meta)) {
            markElement(el, 'pending');
            handledEmptyRequiredEls.add(el);
            recordPendingRequired(item, fieldKind, resolved, 'Desplegable obligatorio');
          } else if (isDeclarationMeta(item.meta) || isUnmatchedReferralMeta(fieldKind, resolved)) {
            markElement(el, 'review');
            pendingReview.push(
              formatPendingLabel(item.meta, isDeclarationMeta(item.meta) ? 'Declaracion para revisar' : 'Campo para revisar')
            );
          }
        }
        continue;
      }

      if (tag === 'select') {
        const alreadyFilled = isSelectFilled(el) || wasFilledByExtension(el);
        if (alreadyFilled && (!opts.overwrite || !hasOptionCandidates(resolved))) {
          if (!wasFilledByExtension(el)) {
            const selectedOpt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
            const stateText = selectedOpt ? (selectedOpt.textContent || selectedOpt.value || '').trim() : '';
            maybeFlagPrecheckedMarketingChoice(
              item.meta,
              isRequiredField(el, item.meta),
              el,
              stateText,
              pendingReview,
              engine
            );
          }
          skipped++;
          continue;
        }
        if (hasOptionCandidates(resolved)) {
          const selectRes = setSelectValue(el, resolved, engine);
          if (selectRes && selectRes.ok) {
            didMutateChoiceOrSelect = true;
            if (selectRes.isSubstitution) {
              markElement(el, 'review');
              pendingReview.push(formatSubstitutionReviewLabel(item.meta, selectRes.matchedText));
            } else {
              markElement(el, 'filled');
            }
            filled++;
            continue;
          }
        }
        if (!alreadyFilled) {
          if (isRequiredField(el, item.meta)) {
            markElement(el, 'pending');
            handledEmptyRequiredEls.add(el);
            recordPendingRequired(item, fieldKind, resolved, 'Selector obligatorio');
          } else if (isDeclarationMeta(item.meta) || isUnmatchedReferralMeta(fieldKind, resolved)) {
            markElement(el, 'review');
            pendingReview.push(
              formatPendingLabel(item.meta, isDeclarationMeta(item.meta) ? 'Declaracion para revisar' : 'Campo para revisar')
            );
          }
        }
        continue;
      }

      // Standard text / email / tel / url / number / date / textarea
      const currentVal = (el.value || '').trim();
      let effectiveResolved = resolved;
      if (fieldKind === 'phone') {
        item.meta.hasAdjacentCountryCode = hasRelatedPhoneCountryCode(i, descriptors, classifications);
        effectiveResolved = engine.resolveFieldValue(fieldKind, profile, item.meta, resolveOpts);
      }

      const provenance = getFieldProvenance(el, currentVal);
      const isPostAtsCorrection =
        Boolean(currentVal) &&
        !opts.overwrite &&
        typeof engine.shouldCorrectParsedValue === 'function' &&
        engine.shouldCorrectParsedValue(fieldKind, currentVal, effectiveResolved, opts, provenance);

      if (currentVal && !opts.overwrite && !isPostAtsCorrection) {
        skipped++;
        continue;
      }

      if (effectiveResolved && effectiveResolved.value) {
        setNativeValue(el, effectiveResolved.value);
        markElement(el, 'filled');
        if (isPostAtsCorrection) {
          corrected++;
        } else {
          filled++;
        }
      } else if (!currentVal && isRequiredField(el, item.meta)) {
        markElement(el, 'pending');
        handledEmptyRequiredEls.add(el);
        recordPendingRequired(item, fieldKind, effectiveResolved, 'Campo obligatorio');
      }
    }

    // Flag pre-checked standalone ARIA/WebComponent marketing opt-in checkboxes/switches that lack a native <input>
    for (const customCb of querySelectorAllDeep(document, '[role="checkbox"], [role="switch"], ui5-checkbox, ui5-switch')) {
      if (!isElementVisible(customCb, true)) continue;
      if (customCb.disabled || customCb.getAttribute('aria-disabled') === 'true') continue;
      if (customCb.closest('[role="listbox"], [role="menu"], .dropdown-menu, .select__menu, header, nav, footer, #' + TOAST_ID)) {
        continue;
      }
      let overlapsClaimed = claimedElements.has(customCb);
      if (!overlapsClaimed) {
        for (const c of claimedElements) {
          if (customCb.contains(c) || c.contains(customCb)) {
            overlapsClaimed = true;
            break;
          }
        }
      }
      if (overlapsClaimed) continue;
      const isChecked = customCb.getAttribute('aria-checked') === 'true' || Boolean(customCb.checked);
      if (!isChecked) continue;
      const cbMeta = makeStandardDescriptor(customCb, customCb.tagName.toLowerCase(), 'checkbox', false, sectionIdMap, engine).meta;
      if (!cbMeta.label && !cbMeta.ariaLabel) {
        cbMeta.label = getCleanNodeText(customCb, null) || (customCb.getAttribute('text') || '').trim();
      }
      if (isMarketingOptInMeta(cbMeta) && !isStandaloneCheckboxRequired(customCb)) {
        claimedElements.add(customCb);
        markElement(customCb, 'review');
        pendingReview.push(formatPrecheckedMarketingReviewLabel(cbMeta, 'marcada'));
        skipped++;
      }
    }

    if (didMutateChoiceOrSelect) {
      await sleep(120);
    }

    reconcileNewlyRequiredEmptyControls(
      engine,
      sectionIdMap,
      handledEmptyRequiredEls,
      handledGroupMemberEls,
      deferredOptionalChoiceGroups,
      pendingRequired
    );

    collectMissingRequiredUploadControls(engine, opts, pendingRequired);
    collectMissingRequiredRepeatableSections(engine, pendingRequired);

    const summary = {
      filled,
      corrected,
      skipped,
      pendingRequired: dedupePendingLabels(pendingRequired),
      pendingReview: dedupePendingLabels(pendingReview),
      unmappedRequired: dedupePendingLabels(unmappedRequired)
    };
    if (!opts.deferToast) {
      showToast(summary);
    }
    return summary;
  }

  function collectPageContext() {
    const headings = [];
    const seen = new Set();
    for (const el of querySelectorAllDeep(document, 'h1, h2, [data-automation-id="jobPostingHeader"]')) {
      const txt = getCleanNodeText(el, null).replace(/\s+/g, ' ').trim();
      if (txt && txt.length >= 2 && txt.length <= 160 && !seen.has(txt)) {
        seen.add(txt);
        headings.push(txt);
        if (headings.length >= 12) break;
      }
    }
    return {
      url: window.location.href || '',
      title: document.title || '',
      headings
    };
  }

  function decodeBase64ToBytes(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function findFileInputWrapper(input) {
    if (!input) return null;
    const matchSelector =
      '[data-automation-id], [class*="upload" i], [class*="resume" i], [class*="cover" i], [class*="attach" i], [class*="file" i], [class*="dropzone" i], spl-dropzone, oc-file-upload, .field, .form-field, .application-question, fieldset, label';
    let bestMatch = null;
    let highestSingleWrapper = getParentAcrossShadow(input);
    let curr = getParentAcrossShadow(input);
    for (let depth = 0; depth < 7 && curr && curr !== document.body && curr !== document.documentElement; depth++) {
      const fileCount = querySelectorAllDeep(curr, 'input[type="file"]:not([disabled])').length;
      if (fileCount > 1 || countNonFileFormControls(curr) > 1) {
        break;
      }
      highestSingleWrapper = curr;
      if (typeof curr.matches === 'function' && curr.matches(matchSelector)) {
        bestMatch = curr;
      }
      if (curr.tagName === 'FORM' || curr.tagName === 'SECTION') {
        break;
      }
      curr = getParentAcrossShadow(curr);
    }
    return bestMatch || highestSingleWrapper || getParentAcrossShadow(input);
  }

  function buildFileInputMeta(input) {
    const wrapper = findFileInputWrapper(input);
    const nearbyParts = [];
    if (wrapper) {
      const wrapperText = getCleanNodeText(wrapper, input);
      if (wrapperText) nearbyParts.push(wrapperText);
    }
    const describedBy = getTextFromIds(input.getAttribute('aria-describedby'), input);
    if (describedBy && !nearbyParts.includes(describedBy)) {
      nearbyParts.push(describedBy);
    }
    const nearbyText = nearbyParts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 260);
    const sectionCtx = extractSectionContext(input);
    const sectionHeader = sectionCtx ? sectionCtx.sectionHeader : '';
    const label = extractLabelText(input);
    return {
      label,
      ariaLabel: input.getAttribute('aria-label') || '',
      name: input.name || '',
      id: input.id || '',
      placeholder: input.getAttribute('placeholder') || '',
      accept: input.getAttribute('accept') || '',
      dataAutomationId: input.getAttribute('data-automation-id') || '',
      dataTestId: input.getAttribute('data-testid') || '',
      sectionHeader,
      nearbyText
    };
  }

  const UPLOAD_TRIGGER_BTN_RX =
    /\b(add file|add files|upload|upload file|attach|attach file|browse|browse a file|browse files|choose a file|choose file|select a file|select file|drop a file|drop it here|drop your resume here|drop your cv here|add resume|upload resume|attach resume|add cv|upload cv|attach cv|adjuntar|subir|cargar|anadir archivo|agregar archivo|seleccionar?(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|elegir(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|elige(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|subir?(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|sube(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|adjuntar?(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|adjunta(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|cargar?(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|carga(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|arrastrar?(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|arrastra(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|soltar?(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|suelta(?:\s+(?:un|una|tu))?\s+(?:archivo|fichero|documento|cv|curriculum)|sueltalo aqui)\b/;
  const UPLOAD_TRIGGER_NEGATIVE_RX =
    /\b(submit|apply|next|continue|save|finish|send|delete|remove|cancel|back|clear|reset|close|download|descargar|enviar|aplicar|siguiente|continuar|guardar|eliminar|borrar|cancelar|cerrar|quitar|limpiar)\b/;
  const UPLOAD_CLOUD_SOURCE_RX =
    /^(?:upload|attach|import|sign in|subir|adjuntar|cargar|importar)\s+(?:from|with|desde|con)\s+(?:dropbox|google\s*drive|onedrive|icloud|linkedin|indeed)\b/;
  const UPLOAD_REQUIRED_WORD_RX = /\b(required|mandatory|obligatorio|obligatoria|requerido|requerida)\b/i;

  function isInActiveUploadModal(el) {
    return Boolean(
      el &&
      typeof el.closest === 'function' &&
      el.closest('[role="dialog"], [aria-modal="true"], .cdk-overlay-pane, .uppy-Dashboard, .uppy-Root, mat-dialog-container, b-media-uploader-dialog')
    );
  }

  function isUppyUploadElement(el) {
    return Boolean(
      el &&
      typeof el.closest === 'function' &&
      el.closest('.uppy-Dashboard, .uppy-Root, b-media-uploader-dialog, careers-ui-upload-document-control')
    );
  }

  function isInCoverLetterModal(el) {
    if (!el || typeof el.closest !== 'function') return false;
    const dlg = el.closest('[role="dialog"], [aria-modal="true"]');
    if (!dlg) return false;
    const hasCoverCloud = Boolean(dlg.querySelector('[onclick*="COVERLETTER" i]'));
    const hasResumeCloud = Boolean(dlg.querySelector('[onclick*="RESUME" i]'));
    return hasCoverCloud && !hasResumeCloud;
  }

  function isSfElementHidden(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el.classList && el.classList.contains('displayNone')) return true;
    if (el.closest && el.closest('.displayNone, [hidden]')) return true;
    const style = window.getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden';
  }

  function isIconTriggerVisible(btn) {
    if (!btn || btn.nodeType !== 1) return false;
    if (btn.closest('[hidden], .iti__hide, [aria-hidden="true"], .displayNone')) return false;
    const style = window.getComputedStyle(btn);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const host = btn.closest('.attachmentBtn, .attachWrapper, .attachmentField, .RCMFormField') || btn.parentElement;
    return Boolean(host && isElementVisible(host, true));
  }

  function findFileInputCandidates(engine) {
    const fileInputs = querySelectorAllDeep(document, 'input[type="file"]').filter((el) => !el.disabled);
    const resumeCandidates = [];
    for (const input of fileInputs) {
      if (isInCoverLetterModal(input)) continue;
      const meta = buildFileInputMeta(input);
      if (engine.classifyFileInput(meta, fileInputs.length) === 'resume') {
        resumeCandidates.push(input);
      }
    }
    if (resumeCandidates.length === 0 && fileInputs.length > 1) {
      const docCapable = fileInputs.filter((input) => {
        if (isInCoverLetterModal(input)) return false;
        const meta = buildFileInputMeta(input);
        if (typeof engine.isMediaOnlyFileAccept === 'function' && engine.isMediaOnlyFileAccept(meta.accept)) {
          return false;
        }
        return engine.classifyFileInput(meta, 1) === 'resume';
      });
      const allOthersMediaOnly = fileInputs.every(
        (input) =>
          docCapable.includes(input) ||
          (typeof engine.isMediaOnlyFileAccept === 'function' && engine.isMediaOnlyFileAccept(input.getAttribute('accept') || ''))
      );
      if (docCapable.length === 1 && (allOthersMediaOnly || isInActiveUploadModal(docCapable[0]))) {
        return { fileInputs, resumeCandidates: docCapable };
      }
    }
    return { fileInputs, resumeCandidates };
  }

  function isUploadTriggerButton(btn, engine) {
    if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    if (btn.classList && btn.classList.contains('displayNone')) return false;
    if (btn.id && /_attachDownloadLabel$/i.test(btn.id)) return false;
    const onclickAttr = btn.getAttribute('onclick') || '';
    if (/downloadAttach/i.test(onclickAttr)) return false;
    if (!isElementVisible(btn, true) && !isIconTriggerVisible(btn)) return false;
    const raw = [
      getCleanNodeText(btn, null),
      btn.getAttribute('aria-label') || '',
      btn.getAttribute('title') || '',
      getTextFromIds(btn.getAttribute('aria-labelledby'), btn)
    ]
      .filter(Boolean)
      .join(' ');
    const norm = engine.normalizeText(raw);
    if (!norm || norm.length > 120) return false;
    if (UPLOAD_TRIGGER_NEGATIVE_RX.test(norm) || UPLOAD_CLOUD_SOURCE_RX.test(norm)) return false;
    return UPLOAD_TRIGGER_BTN_RX.test(norm);
  }

  function findCustomUploadWrapper(btn, engine) {
    let best = getParentAcrossShadow(btn);
    let curr = getParentAcrossShadow(btn);
    for (let depth = 0; depth < 8 && curr && curr !== document.body && curr !== document.documentElement; depth++) {
      if (curr.tagName === 'FORM' || curr.tagName === 'SECTION') break;
      if (countNonFileFormControls(curr) > 0) break;
      const btns = querySelectorAllDeep(curr, 'button, [role="button"], a[role="button"]').filter((b) =>
        isUploadTriggerButton(b, engine)
      );
      if (btns.length > 1) break;
      best = curr;
      curr = getParentAcrossShadow(curr);
    }
    if (best && /\bcol-/i.test(best.className || '')) {
      const semantic = best.querySelector('.RCMFormField, .attachmentField, .form-element, .field, .form-field');
      if (semantic && containsAcrossShadow(semantic, btn)) {
        return semantic;
      }
    }
    return best || getParentAcrossShadow(btn);
  }

  function extractCustomUploadLabel(wrapper, triggerBtn) {
    if (!wrapper) return '';
    const labelEl = wrapper.querySelector(
      '.rcmFormFieldLabel, .label, label, legend, .question-title, .application-label, [data-automation-id*="label"], h3, h4, h5'
    );
    if (labelEl && (!triggerBtn || !containsAcrossShadow(triggerBtn, labelEl)) && !hasFormControls(labelEl)) {
      return getCleanNodeText(labelEl, triggerBtn || null);
    }
    if (wrapper.getAttribute && (wrapper.getAttribute('label') || wrapper.getAttribute('aria-label'))) {
      return (wrapper.getAttribute('label') || wrapper.getAttribute('aria-label') || '').trim();
    }
    return '';
  }

  function buildCustomUploadMeta(wrapper, triggerBtn) {
    const label = extractCustomUploadLabel(wrapper, triggerBtn);
    const nearbyText = wrapper ? getCleanNodeText(wrapper, triggerBtn || null).slice(0, 260) : '';
    const sectionCtx = extractSectionContext(triggerBtn || wrapper);
    const sectionHeader = sectionCtx ? sectionCtx.sectionHeader : '';
    const buttonText = triggerBtn ? getCleanNodeText(triggerBtn, null) : '';
    const ariaLabel = triggerBtn
      ? triggerBtn.getAttribute('aria-label') || getTextFromIds(triggerBtn.getAttribute('aria-labelledby'), triggerBtn)
      : '';
    return {
      label: label || nearbyText,
      ariaLabel,
      name: triggerBtn ? triggerBtn.getAttribute('name') || '' : '',
      id: (wrapper && wrapper.id) || (triggerBtn && triggerBtn.id) || '',
      placeholder: '',
      accept: '',
      dataAutomationId: (wrapper && wrapper.getAttribute('data-automation-id')) || (triggerBtn && triggerBtn.getAttribute('data-automation-id')) || '',
      dataTestId: (wrapper && wrapper.getAttribute('data-testid')) || (triggerBtn && triggerBtn.getAttribute('data-testid')) || '',
      sectionHeader,
      nearbyText: nearbyText || buttonText
    };
  }

  function extractCustomUploadButtonLabel(wrapper, triggerBtn) {
    if (triggerBtn) {
      const direct = getCleanNodeText(triggerBtn, null);
      if (direct) return direct;
    }
    if (wrapper) {
      const promptEl = wrapper.querySelector('[id$="_attachLabel"], .attachmentLabel');
      if (promptEl && !isSfElementHidden(promptEl)) {
        const promptTxt = getCleanNodeText(promptEl, null);
        if (promptTxt) return promptTxt;
      }
    }
    if (triggerBtn) {
      const aria =
        triggerBtn.getAttribute('aria-label') ||
        getTextFromIds(triggerBtn.getAttribute('aria-labelledby'), triggerBtn);
      return String(aria || '')
        .replace(/\b(?:opens a dialog|abre un cuadro de di[a\u00e1]logo|abre un di[a\u00e1]logo)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
    return '';
  }

  function isSuccessFactorsTile(wrapper) {
    if (!wrapper) return false;
    return Boolean(
      (typeof wrapper.matches === 'function' && wrapper.matches('.attachmentField, .attachWrapper, .attachmentBtn')) ||
      wrapper.querySelector('.attachWrapper, .attachmentBtn, [id$="_attach"], [id$="_attachLabel"], [id$="_attachSuccess"], [id$="_attachDownloadLabel"]')
    );
  }

  function inspectSuccessFactorsTileState(wrapper, category) {
    const attachBtn = wrapper.querySelector('[id$="_attach"], .attachmentBtn');
    const loadingEl = wrapper.querySelector('[id$="_attachLoading"], .attachLoading');
    const successEl = wrapper.querySelector('[id$="_attachSuccess"], .attachSuccessIcon');
    const downloadWrapper = wrapper.querySelector('[id$="_attachDownloadLabel"]');
    const downloadLink = wrapper.querySelector('[id$="_attachDownloadLabelLink"]') || downloadWrapper;
    const promptEl = wrapper.querySelector('[id$="_attachLabel"]');
    const validationEl = wrapper.querySelector('[id$="_validationMsg"], .rcmValidationMsgArea');

    const isLoading = Boolean(loadingEl && !isSfElementHidden(loadingEl));
    const validationError = validationEl && !isSfElementHidden(validationEl) ? getCleanNodeText(validationEl, null) : '';
    const hasSuccessIcon = Boolean(successEl && !isSfElementHidden(successEl));
    const hasSuccessClass = Boolean(
      attachBtn && (attachBtn.classList.contains('successBtn') || attachBtn.classList.contains('successBG'))
    );
    const promptText = promptEl ? getCleanNodeText(promptEl, null) : '';
    const downloadText = downloadWrapper && !isSfElementHidden(downloadWrapper)
      ? getCleanNodeText(downloadLink, null)
      : '';
    const hasDownloadFilename = Boolean(
      downloadText &&
      downloadText.toLowerCase() !== promptText.toLowerCase() &&
      !/^(?:upload a resume|attach a cover letter|subir\b|adjuntar\b|cargar\b)/i.test(downloadText)
    );
    let quickApplyName = '';
    if (category === 'resume') {
      const qaInput = document.getElementById('paramResumeFileName');
      if (qaInput && qaInput.value && qaInput.value.trim()) {
        quickApplyName = qaInput.value.trim();
      }
    }
    const confirmed = Boolean(
      !validationError &&
      !isLoading &&
      (hasSuccessIcon || hasSuccessClass || hasDownloadFilename || quickApplyName)
    );
    return {
      isLoading,
      validationError,
      confirmed,
      existingName: (hasDownloadFilename ? downloadText : '') || quickApplyName
    };
  }

  function isRequiredUploadControl(wrapper, triggerBtn, meta) {
    if (meta && (REQUIRED_ASTERISK_RX.test(meta.label || '') || REQUIRED_ASTERISK_RX.test(meta.ariaLabel || ''))) {
      return true;
    }
    for (const el of [wrapper, triggerBtn]) {
      if (!el) continue;
      if (
        (typeof el.hasAttribute === 'function' && el.hasAttribute('required')) ||
        el.getAttribute('aria-required') === 'true' ||
        el.getAttribute('data-required') === 'true' ||
        hasRequiredClass(el)
      ) {
        return true;
      }
    }
    if (wrapper) {
      const indicators = wrapper.querySelectorAll(
        '.requiredField, .required, .mandatory, .rcmFormFieldLabel, .label, label, legend, .question-title, .application-label, [data-automation-id*="label"], [class*="label" i]'
      );
      for (const node of indicators) {
        if (isSfElementHidden(node)) continue;
        if (
          hasRequiredClass(node) ||
          node.getAttribute('aria-required') === 'true' ||
          node.getAttribute('data-required') === 'true' ||
          hasRequiredPseudoAsterisk(node) ||
          REQUIRED_ASTERISK_RX.test(getCleanNodeText(node, null))
        ) {
          return true;
        }
      }
      const ariaTooltips = wrapper.querySelectorAll('[id$="_ariaAttachLabel"], [role="tooltip"], .hiddenAriaContent');
      for (const tip of ariaTooltips) {
        if (UPLOAD_REQUIRED_WORD_RX.test(tip.textContent || '')) {
          return true;
        }
      }
    }
    return hasRequiredWrapperIndicator(triggerBtn || wrapper, triggerBtn ? [triggerBtn] : [wrapper]);
  }

  function findResumeAttachmentContainer(input) {
    if (!input) return null;
    let highestSingle = getParentAcrossShadow(input);
    let curr = getParentAcrossShadow(input);
    for (let depth = 0; depth < 7 && curr && curr !== document.body && curr !== document.documentElement; depth++) {
      if (curr.tagName === 'FORM' || curr.tagName === 'SECTION') {
        const fileCount = querySelectorAllDeep(curr, 'input[type="file"]:not([disabled])').length;
        if (fileCount === 1 && countNonFileFormControls(curr) === 0) {
          highestSingle = curr;
        }
        break;
      }
      const fileCount = querySelectorAllDeep(curr, 'input[type="file"]:not([disabled])').length;
      if (fileCount > 1 || countNonFileFormControls(curr) > 0) {
        break;
      }
      highestSingle = curr;
      curr = getParentAcrossShadow(curr);
    }
    const wrapper = findFileInputWrapper(input);
    if (
      wrapper &&
      wrapper !== highestSingle &&
      (!highestSingle || containsAcrossShadow(wrapper, highestSingle)) &&
      querySelectorAllDeep(wrapper, 'input[type="file"]:not([disabled])').length <= 1 &&
      countNonFileFormControls(wrapper) === 0
    ) {
      return wrapper;
    }
    return highestSingle || wrapper || getParentAcrossShadow(input);
  }

  const ATTACHED_FILENAME_NODE_SELECTOR =
    'b-file, [filename], [data-filename], [data-file-name], ' +
    '[data-automation-id="file-upload-item"], [data-automation-id="file-upload-item-name"], ' +
    '[data-automation-id="file-upload-successful"], .uppy-Dashboard-Item-name, ' +
    '.filename, .file-name, .chosen, [id*="resume_filename" i], [id*="cv_filename" i], ' +
    '[class*="uploaded-file" i], [class*="attached-file" i], [class*="file-chip" i], ' +
    '[class*="file-item" i], [class*="attachment-item" i], [class*="selected-file" i], ' +
    '[data-testid*="file-name" i], [data-testid*="filename" i], [data-testid*="uploaded-file" i]';

  function inspectAttachedResumeInContainer(container, triggerBtn, engine) {
    if (!container) {
      return { isSuccessFactors: false, alreadyFilled: false, existingName: '' };
    }
    if (isSuccessFactorsTile(container)) {
      const sf = inspectSuccessFactorsTileState(container, 'resume');
      return {
        isSuccessFactors: true,
        alreadyFilled: sf.confirmed,
        existingName: sf.existingName
      };
    }

    const extractName = (txt, opts) => {
      if (engine && typeof engine.extractAttachedDocumentFilename === 'function') {
        return engine.extractAttachedDocumentFilename(txt, opts);
      }
      const m = String(txt || '').match(/[A-Za-z0-9\u00C0-\u024F][A-Za-z0-9\u00C0-\u024F._\-+]*\.(?:pdf|docx?|rtf|odt)\b/i);
      return m ? m[0] : '';
    };

    const nativeInputs = querySelectorAllDeep(container, 'input[type="file"]:not([disabled])');
    for (const inp of nativeInputs) {
      if (inp.files && inp.files.length > 0 && inp.files[0] && inp.files[0].name) {
        return {
          isSuccessFactors: false,
          alreadyFilled: true,
          existingName: inp.files[0].name
        };
      }
    }

    const fileNodes = querySelectorAllDeep(container, ATTACHED_FILENAME_NODE_SELECTOR);
    for (const node of fileNodes) {
      if (isSfElementHidden(node)) continue;
      if (node.getAttribute('data-automation-id') === 'file-upload-successful') {
        const innerName = extractName(getCleanNodeText(container, triggerBtn || null, { includeShadow: true }), { allowTxt: true, allowSpaces: true });
        return { isSuccessFactors: false, alreadyFilled: true, existingName: innerName };
      }
      const attrName = (
        node.getAttribute('filename') ||
        node.getAttribute('data-filename') ||
        node.getAttribute('data-file-name') ||
        ''
      ).trim();
      if (attrName) {
        return { isSuccessFactors: false, alreadyFilled: true, existingName: attrName };
      }
      const rawTxt = getCleanNodeText(node, triggerBtn || null, { includeShadow: true });
      if (!rawTxt) continue;
      const parsed = extractName(rawTxt, { allowTxt: true, allowSpaces: true });
      if (parsed) {
        return { isSuccessFactors: false, alreadyFilled: true, existingName: parsed };
      }
      const autoId = (node.getAttribute('data-automation-id') || '').toLowerCase();
      if (
        (node.tagName === 'B-FILE' || autoId === 'file-upload-item' || autoId === 'file-upload-item-name') &&
        !/^(no\s+file|ningun\s+archivo|none|empty|upload|attach|subir|adjuntar)/i.test(rawTxt)
      ) {
        return { isSuccessFactors: false, alreadyFilled: true, existingName: rawTxt.slice(0, 120) };
      }
    }

    const downloadLinks = querySelectorAllDeep(container, 'a[download], a[href]');
    for (const link of downloadLinks) {
      if (isSfElementHidden(link)) continue;
      const dlAttr = (link.getAttribute('download') || '').trim();
      const dlName = extractName(dlAttr || getCleanNodeText(link, null, { includeShadow: true }), { allowTxt: true, allowSpaces: true });
      if (dlName) {
        return { isSuccessFactors: false, alreadyFilled: true, existingName: dlName };
      }
    }

    const containerText = getCleanNodeText(container, triggerBtn || null, { includeShadow: true });
    const textFilename = extractName(containerText, { allowTxt: false, allowSpaces: false });
    if (textFilename) {
      return { isSuccessFactors: false, alreadyFilled: true, existingName: textFilename };
    }

    const buttonNodes = querySelectorAllDeep(container, 'button, [role="button"]');
    for (const btn of buttonNodes) {
      if (btn === triggerBtn || isSfElementHidden(btn)) continue;
      const btnText = getCleanNodeText(btn, null, { includeShadow: true });
      const btnFilename = extractName(btnText, { allowTxt: true, allowSpaces: true });
      if (btnFilename) {
        return { isSuccessFactors: false, alreadyFilled: true, existingName: btnFilename };
      }
    }

    if (engine && typeof engine.isFileAttachmentActionLabel === 'function') {
      const hasOtherControls = countNonFileFormControls(container) > 0;
      const multiFileInputs = querySelectorAllDeep(container, 'input[type="file"]:not([disabled])').length > 1;
      const actionNodes = querySelectorAllDeep(container, 'button, a, [role="button"]');
      for (const act of actionNodes) {
        if (act === triggerBtn || isSfElementHidden(act) || (!isElementVisible(act, true) && !isIconTriggerVisible(act))) {
          continue;
        }
        const actRaw = [
          getCleanNodeText(act, null, { includeShadow: true }),
          act.getAttribute('aria-label') || '',
          act.getAttribute('title') || ''
        ]
          .filter(Boolean)
          .join(' ');
        const check = engine.isFileAttachmentActionLabel(actRaw);
        if (check.matched && (check.kind === 'explicit' || (!hasOtherControls && !multiFileInputs))) {
          return { isSuccessFactors: false, alreadyFilled: true, existingName: '' };
        }
      }
    }

    if (engine && typeof engine.isAttachedDocumentStatusText === 'function') {
      const statusNodes = querySelectorAllDeep(container, '[role="status"], [aria-live], p, span, div, small');
      for (const st of statusNodes) {
        if (st === triggerBtn || (triggerBtn && containsAcrossShadow(triggerBtn, st)) || isSfElementHidden(st)) continue;
        if (st.children.length > 3) continue;
        const stTxt = getCleanNodeText(st, triggerBtn || null, { includeShadow: true });
        if (stTxt && stTxt.length <= 120 && engine.isAttachedDocumentStatusText(stTxt)) {
          return { isSuccessFactors: false, alreadyFilled: true, existingName: '' };
        }
      }
    }

    return { isSuccessFactors: false, alreadyFilled: false, existingName: '' };
  }

  function inspectCustomUploadState(wrapper, triggerBtn, category, engine) {
    if (isSuccessFactorsTile(wrapper)) {
      const sf = inspectSuccessFactorsTileState(wrapper, category);
      return {
        isSuccessFactors: true,
        alreadyFilled: sf.confirmed,
        existingName: sf.existingName
      };
    }
    if (category === 'resume') {
      return inspectAttachedResumeInContainer(wrapper, triggerBtn, engine);
    }
    const bFile = wrapper.querySelector('b-file, [filename], [data-filename]');
    let existingName = bFile
      ? (bFile.getAttribute('filename') || bFile.getAttribute('data-filename') || getCleanNodeText(bFile, null))
      : '';
    if (!existingName && engine && typeof engine.extractAttachedDocumentFilename === 'function') {
      existingName = engine.extractAttachedDocumentFilename(getCleanNodeText(wrapper, triggerBtn || null), {
        allowTxt: false,
        allowSpaces: false
      });
    }
    return {
      isSuccessFactors: false,
      alreadyFilled: Boolean(existingName),
      existingName
    };
  }

  function collectCustomUploadControls(engine) {
    const classifyControl =
      typeof engine.classifyUploadControl === 'function'
        ? engine.classifyUploadControl
        : (m) => engine.classifyFileInput(m, 2);

    const seenWrappers = new Set();
    const controls = [];

    const registerControl = (wrapper, triggerBtn) => {
      if (!wrapper) return;
      for (const existing of seenWrappers) {
        if (existing === wrapper || existing.contains(wrapper) || wrapper.contains(existing)) {
          return;
        }
      }
      seenWrappers.add(wrapper);
      const meta = buildCustomUploadMeta(wrapper, triggerBtn);
      const category = classifyControl(meta);
      const state = inspectCustomUploadState(wrapper, triggerBtn, category, engine);
      const buttonLabel = extractCustomUploadButtonLabel(wrapper, triggerBtn);
      const explicitLabel = extractCustomUploadLabel(wrapper, triggerBtn);
      const controlLabel = explicitLabel || (category === 'resume' ? 'CV / Resume' : meta.label || '');
      controls.push({
        category,
        button: triggerBtn || null,
        container: wrapper,
        controlLabel,
        buttonLabel,
        required: isRequiredUploadControl(wrapper, triggerBtn, meta),
        isSuccessFactors: state.isSuccessFactors,
        alreadyFilled: state.alreadyFilled,
        existingName: state.existingName
      });
    };

    const buttons = querySelectorAllDeep(document, 'button, [role="button"], a[role="button"]').filter((b) =>
      isUploadTriggerButton(b, engine)
    );
    for (const btn of buttons) {
      if (isInActiveUploadModal(btn)) continue;
      const wrapper = findCustomUploadWrapper(btn, engine);
      registerControl(wrapper || btn, btn);
    }

    const customContainers = querySelectorAllDeep(
      document,
      'careers-ui-upload-document-control, .RCMFormField.attachmentField, .attachWrapper, spl-dropzone, oc-file-upload, [class*="dropzone" i], [class*="upload-document" i], [class*="file-upload" i]'
    );
    for (const container of customContainers) {
      if (isInActiveUploadModal(container)) continue;
      if (isSfElementHidden(container) && !isElementVisible(container, true)) continue;
      let alreadyCovered = false;
      for (const w of seenWrappers) {
        if (w === container || w.contains(container) || container.contains(w)) {
          alreadyCovered = true;
          break;
        }
      }
      if (alreadyCovered) continue;
      const fallbackTrigger =
        container.querySelector('[role="button"]:not(.displayNone), button:not(.displayNone), [id$="_attachLabel"]:not(.displayNone)') ||
        null;
      registerControl(container, fallbackTrigger);
    }

    return controls;
  }

  function findCustomResumeUploadControl(engine) {
    const resumeControls = collectCustomUploadControls(engine).filter((c) => c.category === 'resume');
    const filled = resumeControls.find((c) => c.alreadyFilled);
    if (filled) {
      return Object.assign({ kind: 'already_filled' }, filled);
    }
    const trigger = resumeControls.find((c) => c.button);
    if (trigger) {
      return Object.assign({ kind: 'trigger' }, trigger);
    }
    return resumeControls[0] ? Object.assign({ kind: 'static' }, resumeControls[0]) : null;
  }

  async function waitForCustomUploadConfirmation(customControl, targetInput, filePayload) {
    const maxNonLoadingMs = 240;
    const maxLoadingMs = 5000;
    const pollMs = 60;
    const start = Date.now();
    let sawLoading = false;

    while (true) {
      const state = inspectSuccessFactorsTileState(customControl.container, 'resume');
      if (state.isLoading) sawLoading = true;
      if (state.validationError) {
        return { confirmed: false, reason: 'upload_rejected', error: state.validationError };
      }
      if (state.confirmed) {
        return { confirmed: true, filename: state.existingName || filePayload.filename };
      }
      const elapsed = Date.now() - start;
      const limit = state.isLoading || sawLoading ? maxLoadingMs : maxNonLoadingMs;
      if (elapsed >= limit) {
        return {
          confirmed: false,
          reason: state.isLoading || sawLoading ? 'upload_timeout' : 'upload_unconfirmed',
          error: ''
        };
      }
      await sleep(pollMs);
    }
  }

  function formatMissingUploadLabel(ctrl, engine) {
    const cleanControl = String((ctrl && ctrl.controlLabel) || '')
      .replace(/^\s*\*\s*/, '')
      .replace(/\s*\*\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    const cleanBtn = String((ctrl && ctrl.buttonLabel) || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanControl && cleanBtn) {
      if (engine.normalizeText(cleanControl).includes(engine.normalizeText(cleanBtn))) {
        return cleanControl;
      }
      return `${cleanControl} (${cleanBtn})`;
    }
    return cleanControl || cleanBtn || 'CV / Resume';
  }

  function collectMissingRequiredUploadControls(engine, opts, pendingRequired) {
    const seen = new Set(pendingRequired);
    const customControls = collectCustomUploadControls(engine);
    const coveredContainers = [];

    for (const ctrl of customControls) {
      if (ctrl.category !== 'resume') continue;
      if (ctrl.container) coveredContainers.push(ctrl.container);
      if (ctrl.alreadyFilled || !ctrl.required) continue;

      // For non-SuccessFactors widgets (e.g. HiBob Uppy), an attached file in an active modal counts as filled
      if (!ctrl.isSuccessFactors && opts && opts.preserveCvMarks) {
        const hasModalFile = querySelectorAllDeep(document, 'input[type="file"]').some(
          (inp) => isInActiveUploadModal(inp) && isUppyUploadElement(inp) && inp.files && inp.files.length > 0
        );
        if (hasModalFile) continue;
      }

      markElement(ctrl.container || ctrl.button, 'pending', true);
      const label = formatMissingUploadLabel(ctrl, engine);
      if (!seen.has(label)) {
        seen.add(label);
        pendingRequired.push(label);
      }
    }

    const { resumeCandidates } = findFileInputCandidates(engine);
    for (const inp of resumeCandidates) {
      if (isInActiveUploadModal(inp)) continue;
      if (coveredContainers.some((c) => containsAcrossShadow(c, inp))) continue;
      if (inp.files && inp.files.length > 0) continue;
      const attachContainer = findResumeAttachmentContainer(inp);
      if (attachContainer && inspectAttachedResumeInContainer(attachContainer, null, engine).alreadyFilled) {
        continue;
      }
      const meta = buildFileInputMeta(inp);
      if (!isRequiredField(inp, meta)) continue;
      const visualTarget = isElementVisible(inp, true) ? inp : (findFileInputWrapper(inp) || inp);
      markElement(visualTarget, 'pending', true);
      const label = formatPendingLabel(meta, 'CV / Resume');
      if (!seen.has(label)) {
        seen.add(label);
        pendingRequired.push(label);
      }
    }
  }

  function assignFileToInput(targetInput, filePayload, options) {
    const opts = Object.assign({ overwrite: false, skipMark: false }, options || {});
    if (targetInput.files && targetInput.files.length > 0 && !opts.overwrite) {
      return {
        uploaded: false,
        alreadyHasFile: true,
        reason: 'already_has_file',
        existingName: targetInput.files[0].name
      };
    }

    const bytes = decodeBase64ToBytes(filePayload.bytesBase64);
    const file = new File([bytes], filePayload.filename, {
      type: filePayload.mimeType || 'application/pdf',
      lastModified: Date.now()
    });
    const dt = new DataTransfer();
    dt.items.add(file);
    targetInput.files = dt.files;
    if (!targetInput.files || targetInput.files.length === 0) {
      return { uploaded: false, reason: 'assign_failed' };
    }
    beginAtsCapture();
    targetInput.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    targetInput.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    syncAtsCaptureState();

    if (!opts.skipMark) {
      const visualTarget = isElementVisible(targetInput, true)
        ? targetInput
        : closestAcrossShadow(targetInput, 'label, spl-dropzone, oc-file-upload, [class*="dropzone" i], [class*="upload" i], [data-automation-id], [role="dialog"]') || getParentAcrossShadow(targetInput);
      if (visualTarget) {
        markElement(visualTarget, 'filled', true);
      }
    }

    return { uploaded: true, filename: filePayload.filename };
  }

  async function uploadResumeFile(filePayload, options) {
    try {
      const engine = globalThis.JobAutofillEngine;
      const opts = Object.assign({ overwrite: false }, options || {});
      if (!filePayload || !filePayload.bytesBase64 || !filePayload.filename) {
        return { uploaded: false, reason: 'missing_payload' };
      }

      let { fileInputs, resumeCandidates } = findFileInputCandidates(engine);
      let activeCustomControl = null;
      let preExistingInputs = new Set(fileInputs);

      // Respect any manually (or previously) attached CV before touching inputs or clicking custom triggers.
      if (!opts.overwrite) {
        for (const inp of resumeCandidates) {
          if (inp.files && inp.files.length > 0) {
            return {
              uploaded: false,
              alreadyHasFile: true,
              reason: 'already_has_file',
              existingName: inp.files[0].name
            };
          }
          const attachContainer = findResumeAttachmentContainer(inp);
          if (attachContainer) {
            const attachState = inspectAttachedResumeInContainer(attachContainer, null, engine);
            if (attachState.alreadyFilled) {
              return {
                uploaded: false,
                alreadyHasFile: true,
                reason: 'already_has_file',
                existingName: attachState.existingName || ''
              };
            }
          }
        }
        const existingCustomControl = findCustomResumeUploadControl(engine);
        if (existingCustomControl && existingCustomControl.kind === 'already_filled') {
          return {
            uploaded: false,
            alreadyHasFile: true,
            reason: 'already_has_file',
            existingName: existingCustomControl.existingName || ''
          };
        }
      }

      if (resumeCandidates.length === 0) {
        const customControl = findCustomResumeUploadControl(engine);
        if (customControl) {
          if (customControl.kind === 'already_filled' && !opts.overwrite) {
            return {
              uploaded: false,
              alreadyHasFile: true,
              reason: 'already_has_file',
              existingName: customControl.existingName
            };
          }
          if (customControl.kind === 'trigger' && customControl.button) {
            activeCustomControl = customControl;
            clickLikeUser(customControl.button);
            for (let attempt = 0; attempt < 6; attempt++) {
              await sleep(75);
              const refreshed = findFileInputCandidates(engine);
              fileInputs = refreshed.fileInputs;
              resumeCandidates = refreshed.resumeCandidates;
              if (resumeCandidates.length > 0) break;
            }
            if (resumeCandidates.length === 0) {
              markElement(customControl.container || customControl.button, 'pending', true);
              return {
                uploaded: false,
                reason: 'manual_upload_control',
                controlLabel: customControl.controlLabel || 'CV / Resume',
                buttonLabel: customControl.buttonLabel || ''
              };
            }
          } else if (customControl.kind === 'static') {
            markElement(customControl.container || customControl.button, 'pending', true);
            return {
              uploaded: false,
              reason: 'manual_upload_control',
              controlLabel: customControl.controlLabel || 'CV / Resume',
              buttonLabel: customControl.buttonLabel || ''
            };
          }
        }
      }

      if (fileInputs.length === 0) {
        console.warn('[job-autofill] CV upload skipped: reason=no_file_input fileInputs=0');
        return { uploaded: false, reason: 'no_file_input' };
      }
      if (resumeCandidates.length === 0) {
        console.warn(`[job-autofill] CV upload skipped: reason=no_resume_input fileInputs=${fileInputs.length} resumeCandidates=0`);
        return { uploaded: false, reason: 'no_resume_input' };
      }

      const targetInput =
        resumeCandidates.find((inp) => !preExistingInputs.has(inp)) ||
        resumeCandidates.find((inp) => isInActiveUploadModal(inp)) ||
        resumeCandidates.find((inp) => {
          const w = findFileInputWrapper(inp);
          const parentHidden = closestAcrossShadow(inp, '[hidden]');
          return !parentHidden && (isElementVisible(inp, true) || (w && isElementVisible(w, true)));
        }) ||
        resumeCandidates[0];

      if (!activeCustomControl && isInActiveUploadModal(targetInput) && !isUppyUploadElement(targetInput)) {
        const sfControl = collectCustomUploadControls(engine).find(
          (c) => c.category === 'resume' && c.isSuccessFactors
        );
        if (sfControl) activeCustomControl = sfControl;
      }

      const needsConfirmation = Boolean(activeCustomControl && activeCustomControl.isSuccessFactors);
      const assignRes = assignFileToInput(
        targetInput,
        filePayload,
        Object.assign({}, opts, { skipMark: needsConfirmation })
      );
      if (!assignRes.uploaded || !needsConfirmation) {
        return assignRes;
      }

      const confirmRes = await waitForCustomUploadConfirmation(activeCustomControl, targetInput, filePayload);
      if (confirmRes.confirmed) {
        markElement(activeCustomControl.container || targetInput, 'filled', true);
        return { uploaded: true, filename: confirmRes.filename || filePayload.filename };
      }

      markElement(activeCustomControl.container || activeCustomControl.button || targetInput, 'pending', true);
      return {
        uploaded: false,
        selectedOnly: Boolean(targetInput.files && targetInput.files.length > 0),
        reason: confirmRes.reason || 'upload_unconfirmed',
        controlLabel: activeCustomControl.controlLabel || 'CV / Resume',
        buttonLabel: activeCustomControl.buttonLabel || 'Upload a Resume',
        error: confirmRes.error || ''
      };
    } catch (err) {
      return {
        uploaded: false,
        reason: 'upload_exception',
        error: String(err && err.message ? err.message : err)
      };
    }
  }

  function snapshotControlValues() {
    const map = new Map();
    const controls = querySelectorAllDeep(document, FORM_CONTROL_SELECTOR);
    for (const el of controls) {
      const val = el.tagName === 'SELECT'
        ? el.value
        : (el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : (el.value || ''));
      map.set(el, val);
    }
    return map;
  }

  function hasActiveAtsParsingIndicator(engine) {
    const busyEls = querySelectorAllDeep(
      document,
      '[aria-busy="true"], [role="progressbar"], [class*="spinner"], [class*="loading"], [data-automation-id*="loading"]'
    );
    for (const el of busyEls) {
      if (isElementVisible(el, true)) return true;
    }
    const statusEls = querySelectorAllDeep(document, '[role="status"], [aria-live], [class*="parse"], [class*="upload"]');
    for (const el of statusEls) {
      if (!isElementVisible(el, true)) continue;
      const txt = getCleanNodeText(el, null).slice(0, 180);
      if (engine.isAtsParsingText(txt)) return true;
    }
    return false;
  }

  function beginAtsCapture() {
    const snap = snapshotControlValues();
    atsCaptureState.active = true;
    atsCaptureState.baseline = snap;
    atsCaptureState.lastSnapshot = new Map(snap);
    atsCaptureState.sawActivity = false;
    atsCaptureState.lastActivityAt = 0;
    atsCaptureState.mutatedCount = 0;
    atsCaptureState.userTouchedDuringCapture = new WeakSet();
  }

  function syncAtsCaptureState() {
    if (!atsCaptureState.active) return 0;
    const current = snapshotControlValues();
    const prev = atsCaptureState.lastSnapshot || atsCaptureState.baseline || new Map();
    const base = atsCaptureState.baseline || new Map();
    let changedThisTick = 0;

    for (const [el, rawVal] of current.entries()) {
      const prevVal = prev.has(el) ? prev.get(el) : undefined;
      if (!prev.has(el) || prevVal !== rawVal) {
        changedThisTick++;
        if (!atsCaptureState.userTouchedDuringCapture.has(el)) {
          const trimmed = String(rawVal || '').trim();
          const baseVal = base.has(el) ? String(base.get(el) || '').trim() : '';
          if (trimmed && (!base.has(el) || trimmed !== baseVal)) {
            FIELD_PROVENANCE.set(el, {
              origin: 'ats_parser',
              value: trimmed,
              userTouched: false
            });
          } else if (!trimmed) {
            FIELD_PROVENANCE.delete(el);
          }
        }
      }
    }

    if (changedThisTick > 0) {
      atsCaptureState.mutatedCount += changedThisTick;
      atsCaptureState.lastSnapshot = current;
      atsCaptureState.sawActivity = true;
      atsCaptureState.lastActivityAt = Date.now();
    }
    return changedThisTick;
  }

  function endAtsCapture() {
    atsCaptureState.active = false;
    atsCaptureState.baseline = null;
    atsCaptureState.lastSnapshot = null;
  }

  async function waitForAtsParser(options) {
    const engine = globalThis.JobAutofillEngine;
    const opts = Object.assign(
      { timeoutMs: 12000, settleMs: 1400, initialGraceMs: 2600, pollMs: 250 },
      options || {}
    );
    const pollMs = Math.min(opts.pollMs, Math.max(50, Math.floor(opts.settleMs / 2)));
    const start = Date.now();
    if (!atsCaptureState.active) {
      beginAtsCapture();
    }
    syncAtsCaptureState();
    if (hasActiveAtsParsingIndicator(engine)) {
      atsCaptureState.sawActivity = true;
      atsCaptureState.lastActivityAt = Date.now();
    }

    while (Date.now() - start < opts.timeoutMs) {
      await sleep(pollMs);
      const now = Date.now();
      syncAtsCaptureState();

      const busy = hasActiveAtsParsingIndicator(engine);
      if (busy) {
        atsCaptureState.sawActivity = true;
        atsCaptureState.lastActivityAt = now;
      }

      if (atsCaptureState.sawActivity && !busy && now - atsCaptureState.lastActivityAt >= opts.settleMs) {
        const result = {
          mutatedCount: atsCaptureState.mutatedCount,
          waitedMs: now - start,
          timedOut: false,
          sawActivity: true
        };
        endAtsCapture();
        return result;
      }
      if (!atsCaptureState.sawActivity && now - start >= opts.initialGraceMs) {
        const result = {
          mutatedCount: 0,
          waitedMs: now - start,
          timedOut: false,
          sawActivity: false
        };
        endAtsCapture();
        return result;
      }
    }

    syncAtsCaptureState();
    const result = {
      mutatedCount: atsCaptureState.mutatedCount,
      waitedMs: Date.now() - start,
      timedOut: true,
      sawActivity: atsCaptureState.sawActivity
    };
    endAtsCapture();
    return result;
  }

  function insertSnippet(text) {
    const val = String(text || '');
    if (!val) return { inserted: false };
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === 'TEXTAREA' ||
        (active.tagName === 'INPUT' && !['hidden', 'file', 'checkbox', 'radio', 'submit', 'button'].includes((active.type || '').toLowerCase())))
    ) {
      setNativeValue(active, val);
      markElement(active, 'filled');
      return { inserted: true };
    }
    return { inserted: false };
  }

  window.__jobAutofillRun = runAutofill;
  window.__jobAutofillClearMarks = clearMarks;
  window.__jobAutofillShowToast = showToast;
  window.__jobAutofillShowStatusToast = showStatusToast;
  window.__jobAutofillPageContext = collectPageContext;
  window.__jobAutofillUploadResume = uploadResumeFile;
  window.__jobAutofillWaitForAts = waitForAtsParser;
  window.__jobAutofillInsertSnippet = insertSnippet;
})();
