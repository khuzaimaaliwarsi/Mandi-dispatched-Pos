// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { installEnterNavigation } from './enterNavigation.mjs';

let uninstall;
afterEach(() => {
  uninstall?.();
  document.body.innerHTML = '';
});

function setup(html) {
  document.body.innerHTML = html;
  uninstall = installEnterNavigation(document);
}

function enter(element, options = {}) {
  element.focus();
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options });
  element.dispatchEvent(event);
  return event;
}

describe('Enter navigation', () => {
  it('moves through editable fields, skipping disabled, hidden and read-only fields', () => {
    setup('<form><input id="a"><input disabled><input readonly><input type="hidden"><div hidden><input></div><select id="b"><option>One</option></select><input id="c"><button type="submit">Save</button></form>');
    enter(document.querySelector('#a'));
    expect(document.activeElement.id).toBe('b');
    // Selects keep focus while the native picker handles selection.
    let opened = false;
    document.querySelector('#b').showPicker = () => { opened = true; };
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    expect(opened).toBe(true);
    expect(document.activeElement.id).toBe('b');
    expect(event.defaultPrevented).toBe(true);
    const nextEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(nextEnter);
    expect(document.activeElement.id).toBe('c');
    expect(nextEnter.defaultPrevented).toBe(true);
  });

  it('retains native behavior when the picker cannot be opened', () => {
    setup('<form><select><option>Unpaid</option></select><input></form>');
    const select = document.querySelector('select');
    select.showPicker = () => { throw new Error('Unavailable'); };
    expect(enter(select).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(select);
  });

  it('focuses save without submitting', () => {
    setup('<form><input><button type="submit">Save</button></form>');
    let submitted = false;
    document.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); submitted = true; });
    expect(enter(document.querySelector('input')).defaultPrevented).toBe(true);
    expect(document.activeElement.tagName).toBe('BUTTON');
    expect(submitted).toBe(false);
  });

  it('preserves multiline, modifiers, composition and handled shortcuts', () => {
    setup('<form><textarea></textarea><input id="a"><input id="b"></form>');
    expect(enter(document.querySelector('textarea')).defaultPrevented).toBe(false);
    const input = document.querySelector('#a');
    expect(enter(input, { shiftKey: true }).defaultPrevented).toBe(false);
    expect(enter(input, { isComposing: true }).defaultPrevented).toBe(false);
    input.addEventListener('keydown', (e) => e.preventDefault(), { once: true });
    enter(input);
    expect(document.activeElement).toBe(input);
  });

  it('keeps wizard navigation in scope and focuses the next step', () => {
    setup('<input id="outside"><div data-enter-navigation="on"><input id="a"><input id="b"><button data-enter-next>Next</button></div>');
    enter(document.querySelector('#a'));
    expect(document.activeElement.id).toBe('b');
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    expect(document.activeElement.textContent).toBe('Next');
    expect(enter(document.querySelector('#outside')).defaultPrevented).toBe(false);
  });

  it('leaves search and opt-out controls alone', () => {
    setup('<form><input type="search"><div data-enter-navigation="off"><input id="a"></div><input></form>');
    expect(enter(document.querySelector('input')).defaultPrevented).toBe(false);
    expect(enter(document.querySelector('#a')).defaultPrevented).toBe(false);
  });
});
