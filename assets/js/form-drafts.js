(function(root) {
  const editable = element => element && ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)
    && !['checkbox', 'radio', 'range', 'file', 'color', 'hidden', 'submit', 'reset', 'button', 'image'].includes(element.type);
  function capture(container, active, scope) {
    if (!editable(active) || !container.contains(active)) return null;
    const fields = [...container.querySelectorAll('input[id], textarea[id], select[id]')].filter(editable);
    return { scope, activeId: active.id, start: active.selectionStart, end: active.selectionEnd,
      fields: fields.map(element => ({ id: element.id, tag: element.tagName, type: element.type, value: element.value })) };
  }
  function restore(container, draft, scope) {
    if (!draft || draft.scope !== scope) return;
    for (const field of draft.fields) {
      const element = container.ownerDocument.getElementById(field.id);
      if (!element || !container.contains(element) || element.tagName !== field.tag || element.type !== field.type || element.disabled) continue;
      element.value = field.value;
      if (field.id === draft.activeId) {
        element.focus({ preventScroll: true });
        if (Number.isInteger(draft.start) && Number.isInteger(draft.end) && typeof element.setSelectionRange === 'function') {
          try { element.setSelectionRange(draft.start, draft.end); } catch (_) { /* Number inputs have no selection range. */ }
        }
      }
    }
  }
  root.TeamBuilderFormDraft = { capture, restore };
})(window);
