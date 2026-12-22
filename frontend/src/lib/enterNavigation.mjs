// Handle only data entry controls. Native buttons and component shortcuts retain Enter.
const openedSelects = new WeakSet();
const fieldSelector = 'input, select, textarea';
const excludedTypes = new Set(['hidden', 'button', 'submit', 'reset', 'file', 'checkbox', 'radio', 'image']);

function isVisible(element) {
  const view = element.ownerDocument.defaultView;
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  for (let node = element; node; node = node.parentElement) {
    const style = view.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

function isField(element) {
  return element.matches(fieldSelector) && !element.disabled && !element.readOnly &&
    element.tabIndex >= 0 && !excludedTypes.has((element.type || '').toLowerCase()) &&
    !element.matches(':disabled') && isVisible(element);
}

export function handleEnterNavigation(event) {
  if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing ||
      event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (!target?.matches?.(fieldSelector) || !isField(target)) return;
  if (target.tagName === 'SELECT') {
    // Let the browser confirm an option while its picker is open.
    let pickerOpen = false;
    try { pickerOpen = target.matches(':open'); } catch { /* Older browsers */ }
    if (pickerOpen) return;
    if (openedSelects.has(target)) {
      openedSelects.delete(target);
      // Continue to the next field below.
    } else {
      if (typeof target.showPicker === 'function') {
        try {
          target.showPicker();
          openedSelects.add(target);
          event.preventDefault();
        } catch {
          // Retain native keyboard behavior when the picker is unavailable.
        }
      }
      return;
    }
  }
  // Preserve multiline editing and native search/navigation shortcuts.
  if (target.tagName === 'TEXTAREA' || target.type === 'search' ||
      target.closest('[data-enter-navigation="off"], [role="combobox"]') ||
      target.getAttribute('aria-expanded') === 'true') return;

  const scope = target.form || target.closest('[data-enter-navigation]');
  if (!scope) return;
  const fields = Array.from(scope.querySelectorAll(fieldSelector))
    .filter((field) => isField(field) && (target.form ? field.form === target.form :
      !field.form && field.closest('[data-enter-navigation]') === scope));
  const index = fields.indexOf(target);
  if (index < 0) return;
  const next = fields[index + 1];
  if (next) {
    event.preventDefault();
    next.focus();
    return;
  }
  // Prevent the browser's implicit submission from the last field.
  event.preventDefault();
  const action = scope.querySelector('[data-enter-next]') ||
    (target.form && Array.from(scope.querySelectorAll('button[type="submit"], input[type="submit"]'))
      .find((button) => !button.disabled && isVisible(button)));
  if (action && !action.disabled && isVisible(action)) action.focus();
}

export function installEnterNavigation(documentObject) {
  const view = documentObject.defaultView;
  // Window bubble runs after React's handlers, allowing controls to consume Enter first.
  const resetSelect = (event) => {
    if (event.type === 'focusout' || event.key === 'Escape') openedSelects.delete(event.target);
  };
  view.addEventListener('keydown', handleEnterNavigation);
  view.addEventListener('keydown', resetSelect);
  view.addEventListener('focusout', resetSelect);
  return () => {
    view.removeEventListener('keydown', handleEnterNavigation);
    view.removeEventListener('keydown', resetSelect);
    view.removeEventListener('focusout', resetSelect);
  };
}
