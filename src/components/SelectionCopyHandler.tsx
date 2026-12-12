import type { ReactNode } from 'react';
import { useNotifications } from '../context/notifications.js';
import { useCopyOnSelect, useSelectionBgColor } from '../hooks/useCopyOnSelect.js';
import { useSelection } from '../ink/hooks/use-selection.js';
import {
  selectionFocusMoveForKey,
  shouldClearSelectionOnKey,
} from '../ink/selectionKeys.js';
import { getClipboardPath } from '../ink/termio/osc.js';
import { Box, Text, useInput } from '../ink.js';
import { useKeybindings } from '../keybindings/useKeybinding.js';
import { useAppState } from '../state/AppState.js';

type Props = {
  /**
   * Whether copy bindings are live. Pass true in any alt-screen surface —
   * text selection is app-rendered there (mouse tracking suppresses the
   * terminal's native selection), so this is the only copy path.
   */
  isActive: boolean;
  /**
   * Render a 1-row copy confirmation overlay. Main-view surfaces already
   * display AppState notifications in the prompt footer; alt-screen command
   * popups (e.g. /btw) have no footer, so they opt in here.
   */
  showToast?: boolean;
};

/**
 * Text-selection copy for fullscreen/alt-screen surfaces.
 *
 * Renders nothing; wires three things on the Ink instance's selection:
 *   - copy-on-select (mouse-up writes the clipboard automatically — Cmd+C
 *     never reaches the pty, the terminal intercepts it for Edit > Copy and
 *     finds no native selection)
 *   - the `selection:copy` keybinding (ctrl+shift+c / cmd+c) and raw
 *     ctrl+c-with-selection (legacy terminals send \x03, and ctrl+shift+c
 *     collapses to it)
 *   - Esc clears, shift+nav extends, other keys clear (native semantics)
 *
 * Must be mounted once per alt-screen render branch. The REPL has three
 * (transcript mode, alt-screen local commands like /btw, main view); the
 * /btw branch previously mounted none, so its text could be highlighted
 * but never copied.
 */
export function SelectionCopyHandler({
  isActive,
  showToast = false,
}: Props): ReactNode {
  const selection = useSelection();
  const { addNotification } = useNotifications();

  function showCopiedToast(text: string): void {
    // getClipboardPath reads env synchronously — predicts what setClipboard
    // did (native pbcopy / tmux load-buffer / raw OSC 52) so we can tell
    // the user whether paste will Just Work or needs prefix+].
    const path = getClipboardPath();
    const n = text.length;
    let msg: string;
    switch (path) {
      case 'native':
        msg = `copied ${n} chars to clipboard`;
        break;
      case 'tmux-buffer':
        msg = `copied ${n} chars to tmux buffer · paste with prefix + ]`;
        break;
      case 'osc52':
        msg = `sent ${n} chars via OSC 52 · check terminal clipboard settings if paste fails`;
        break;
    }
    addNotification({
      key: 'selection-copied',
      text: msg,
      color: 'suggestion',
      priority: 'immediate',
      timeoutMs: path === 'native' ? 2000 : 4000,
    });
  }

  function copyAndToast(): void {
    const text = selection.copySelection();
    if (text) showCopiedToast(text);
  }

  // Registers above the raw handler below via useKeybindings so the
  // keybinding engine consumes cmd+c / ctrl+shift+c first.
  useKeybindings(
    {
      'selection:copy': copyAndToast,
    },
    { context: 'Scroll', isActive },
  );

  useInput(
    (input, key, event) => {
      if (!selection.hasSelection()) return;
      if (key.escape) {
        selection.clearSelection();
        event.stopImmediatePropagation();
        return;
      }
      if (key.ctrl && !key.shift && !key.meta && input === 'c') {
        copyAndToast();
        event.stopImmediatePropagation();
        return;
      }
      const move = selectionFocusMoveForKey(key);
      if (move) {
        selection.moveFocus(move);
        event.stopImmediatePropagation();
        return;
      }
      if (shouldClearSelectionOnKey(key)) {
        selection.clearSelection();
      }
    },
    { isActive },
  );

  useCopyOnSelect(selection, isActive, showCopiedToast);
  useSelectionBgColor(selection);
  return showToast ? <SelectionCopyToast /> : null;
}

/** Bottom-anchored copy confirmation for surfaces without a notifications
 *  footer. Absolute so it never reflows the popup beneath it. */
function SelectionCopyToast(): ReactNode {
  const current = useAppState(s => s.notifications.current);
  if (current?.key !== 'selection-copied' || 'jsx' in current) return null;
  return (
    <Box position="absolute" bottom={0} left={0} right={0}>
      <Text color={current.color} dimColor={!current.color} wrap="truncate">
        {current.text}
      </Text>
    </Box>
  );
}
