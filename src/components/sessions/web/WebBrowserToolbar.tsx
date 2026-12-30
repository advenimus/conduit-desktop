import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "../../../lib/electron";
import {
  ArrowLeftIcon, ArrowRightIcon, CheckIcon, CloseIcon, HomeIcon, KeyIcon, LockIcon, LockOpenIcon, PlusIcon, RefreshIcon, TargetIcon
} from "@conduit/design-system/icons";
import { Button, IconButton, Spinner, TextInput } from "@conduit/design-system";

type AutofillStatus = "idle" | "filling" | "success" | "error";

interface WebBrowserToolbarProps {
  sessionId: string;
  entryId?: string;
  url: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isSecure: boolean;
  autofillEnabled: boolean;
  autofillStatus: AutofillStatus;
  onAutofill: () => void;
  onStartPicker: () => void;
}

export default function WebBrowserToolbar({
  sessionId,
  entryId,
  url,
  isLoading,
  canGoBack,
  canGoForward,
  isSecure,
  autofillEnabled,
  autofillStatus,
  onAutofill,
  onStartPicker,
}: WebBrowserToolbarProps) {
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlInput, setUrlInput] = useState(url);
  const inputRef = useRef<HTMLInputElement>(null);
  const [actionsExpanded, setActionsExpanded] = useState(false);

  const handleGoBack = useCallback(() => {
    invoke("web_session_go_back", { sessionId }).catch(console.error);
  }, [sessionId]);

  const handleGoForward = useCallback(() => {
    invoke("web_session_go_forward", { sessionId }).catch(console.error);
  }, [sessionId]);

  const handleRefreshOrStop = useCallback(() => {
    if (isLoading) {
      invoke("web_session_stop", { sessionId }).catch(console.error);
    } else {
      invoke("web_session_reload", { sessionId }).catch(console.error);
    }
  }, [sessionId, isLoading]);

  const handleHome = useCallback(async () => {
    try {
      const originalUrl = await invoke<string>("web_session_get_original_url", { sessionId });
      if (originalUrl) {
        invoke("web_session_navigate", { sessionId, url: originalUrl }).catch(console.error);
      }
    } catch (err) {
      console.error("[WebBrowserToolbar] Failed to navigate home:", err);
    }
  }, [sessionId]);

  const handleNewTab = useCallback(async () => {
    try {
      const homeUrl = await invoke<string>("web_session_get_original_url", { sessionId });
      invoke("web_session_create_tab", { sessionId, url: homeUrl || undefined }).catch(console.error);
    } catch {
      invoke("web_session_create_tab", { sessionId }).catch(console.error);
    }
  }, [sessionId]);

  const handleUrlSubmit = useCallback(() => {
    inputRef.current?.blur();
    let finalUrl = urlInput.trim();
    if (!finalUrl) return;

    // Prepend https:// if no protocol
    if (!/^https?:\/\//i.test(finalUrl) && !finalUrl.startsWith("about:")) {
      finalUrl = `https://${finalUrl}`;
    }

    invoke("web_session_navigate", { sessionId, url: finalUrl }).catch(console.error);
  }, [sessionId, urlInput]);

  const startEditingUrl = useCallback(() => {
    setUrlInput(url);
    setEditingUrl(true);
  }, [url]);

  useEffect(() => {
    if (editingUrl) inputRef.current?.select();
  }, [editingUrl]);

  // At rest the address leaves out what every address starts with.
  const displayUrl = url.replace(/^https?:\/\//, "") || "about:blank";
  const Lock = isSecure ? LockIcon : LockOpenIcon;

  return (
    <div className="@container flex h-11 shrink-0 items-center gap-1 border-b border-hairline bg-sheet px-1.5">
      <IconButton icon={ArrowLeftIcon} label="Back" onClick={handleGoBack} disabled={!canGoBack} />
      <IconButton icon={ArrowRightIcon} label="Forward" onClick={handleGoForward} disabled={!canGoForward} />
      <IconButton
        icon={isLoading ? CloseIcon : RefreshIcon}
        label={isLoading ? "Stop" : "Refresh"}
        onClick={handleRefreshOrStop}
      />
      <IconButton icon={HomeIcon} label="Home" onClick={handleHome} />

      <div className="min-w-0 flex-1 px-1">
        <TextInput
          ref={inputRef}
          aria-label="Address"
          title={editingUrl ? undefined : url}
          leading={<Lock size={16} />}
          value={editingUrl ? urlInput : displayUrl}
          spellCheck={false}
          onMouseDown={(e) => {
            if (editingUrl) return;
            // The first click selects the whole address, and would put the caret in the middle of it.
            e.preventDefault();
            e.currentTarget.focus();
          }}
          onFocus={startEditingUrl}
          onBlur={(e) => {
            setEditingUrl(false);
            // A click in the web page takes the keyboard from the window, which would hand it back to this field on return.
            e.currentTarget.blur();
          }}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleUrlSubmit();
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          className="text-ellipsis"
        />
      </div>

      {/* New tab — opens session's home URL */}
      <IconButton icon={PlusIcon} label="New tab" onClick={handleNewTab} />

      {/* Autofill button (only if entry) */}
      {entryId && (
        <div className="flex items-center">
          {actionsExpanded && (
            // In a narrow pane the two show as icons, so the address keeps its room.
            <div className="flex items-center gap-1 pr-1">
              <Button
                size="sm"
                icon={TargetIcon}
                onClick={() => {
                  setActionsExpanded(false);
                  onStartPicker();
                }}
                aria-label="Pick"
                title="Pick the login fields on this page"
                iconWhenNarrow
              >
                Pick
              </Button>
              {autofillEnabled && (
                <Button
                  size="sm"
                  icon={KeyIcon}
                  onClick={() => {
                    setActionsExpanded(false);
                    onAutofill();
                  }}
                  disabled={autofillStatus === "filling"}
                  aria-label="Fill"
                  title="Fill in the login fields"
                  iconWhenNarrow
                >
                  Fill
                </Button>
              )}
            </div>
          )}
          <AutofillToggle status={autofillStatus} onClick={() => setActionsExpanded((v) => !v)} />
        </div>
      )}
    </div>
  );
}

const FillingIcon = () => <Spinner />;
const FilledIcon = () => <CheckIcon size={16} className="text-success" />;

function AutofillToggle({ status, onClick }: { status: AutofillStatus; onClick: () => void }) {
  const filling = status === "filling";
  const icon = filling ? FillingIcon : status === "success" ? FilledIcon : KeyIcon;
  return <IconButton icon={icon} label="Autofill" disabled={filling} aria-busy={filling || undefined} onClick={onClick} />;
}
