import { useEffect, useId, useRef } from "react";
import { Button, IconButton, IconSlot, ListRow, Spinner, Tray, TrayHead } from "@conduit/design-system";
import type { WaitingList, WaitingMessage } from "../../lib/chatEvents";

interface Props {
  list: WaitingList;
  /** The agent's name, as the chat shows it. */
  name: string;
  /** A reply runs, so Send now stops it. */
  working: boolean;
  /** A reply runs in the open chat, so the agent gets what waits during it or after it. */
  replying: boolean;
  /** Why no message can be edited, for example a box that is off. */
  noEdit?: string;
  onSendNow: (id: string) => Promise<void>;
  onEdit: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  focusBox: () => void;
}

function titleOf({ held, messages }: WaitingList): string {
  return `${messages.length} ${messages.length === 1 ? "message" : "messages"} ${held ? "on hold" : "waiting"}`;
}

/** When the agent gets every message here; null when that is not true of each of them. */
function whenRead({ held, messages, midReply }: WaitingList, name: string): string | null {
  if (held || messages.some((m) => m.state !== "waiting" || m.needsEdit)) return null;
  return `${name} reads ${messages.length === 1 ? "it" : "them"} after this ${midReply ? "step" : "reply"}`;
}

function heldWords({ messages }: WaitingList): string {
  const one = messages.length === 1;
  if (messages.every((m) => m.needsEdit)) return one ? "Not sent. Edit it first, or remove it." : "Not sent. Edit them first, or remove them.";
  // One the agent may have read goes with nothing else, so nobody sends it twice without knowing.
  if (messages.every((m) => m.state !== "waiting")) return one ? "Not sent again by itself. Press Send now, or remove it." : "Not sent again by themselves. Press Send now on one, or remove it.";
  const plain = messages.filter((m) => m.state === "waiting" && !m.needsEdit).length;
  if (plain === 0) return "None of these goes by itself.";
  if (plain < messages.length) return `Send a new message and the unmarked ${plain === 1 ? "one goes" : "ones go"} with it.`;
  return one ? "Not sent. Send a new message and this goes with it, or press Send now." : "Not sent. Send a new message and these go with it, or press Send now on one.";
}

const LOOK = {
  waiting: {},
  sending: { leading: <Spinner size={16} className="text-ink-muted" />, detail: "Being sent" },
  unsure: { leading: <IconSlot icon="alertTriangle" className="text-warning" />, detail: "May already have been read" },
} as const;

const NEEDS_EDIT = "A password was removed.";

function lookOf({ state, needsEdit }: WaitingMessage) {
  if (!needsEdit) return LOOK[state];
  return { leading: LOOK.unsure.leading, detail: state === "unsure" ? `${LOOK.unsure.detail}. ${NEEDS_EDIT}` : `${NEEDS_EDIT} Edit it before sending.` };
}

interface RowProps extends Pick<Props, "working" | "noEdit" | "onSendNow" | "onEdit" | "focusBox"> {
  message: WaitingMessage;
  onRemove: (byKeyboard: boolean) => void;
}

function WaitingRow({ message, working, noEdit, onSendNow, onEdit, onRemove, focusBox }: RowProps) {
  const { id, text, state, needsEdit } = message;
  const words = useId();
  const off = state === "sending";
  const plain = state === "waiting" && !needsEdit;
  return (
    <li data-cv-chat-waiting-row={state}>
      <ListRow
        {...lookOf(message)}
        nested={plain}
        size={plain ? "md" : "lg"}
        title={text}
        trailingVisible
        trailingWraps
        trailing={
          <>
            <Button
              size="sm"
              variant="ghost"
              title={needsEdit ? "Edit it before sending" : working ? "Stop the reply and send this now" : "Send this now, by itself"}
              aria-describedby={words}
              disabled={off || needsEdit}
              onClick={() => {
                focusBox();
                void onSendNow(id);
              }}
            >
              Send now
            </Button>
            <IconButton size="sm" icon="pencil" label="Edit" aria-describedby={words} disabled={off || noEdit !== undefined} disabledReason={off ? undefined : noEdit} onClick={() => void onEdit(id)} />
            <IconButton size="sm" icon="trash" label="Remove" aria-describedby={words} disabled={off} data-cv-chat-waiting-remove={id} onClick={(e) => onRemove(e.detail === 0)} />
          </>
        }
      >
        <span id={words} className="font-normal text-ink">
          {text}
        </span>
      </ListRow>
    </li>
  );
}

/** What the user sent while a reply ran, oldest first, in a tray the message box lies on. */
export default function ChatWaitingList({ list, name, working, replying, noEdit, onSendNow, onEdit, onRemove, focusBox }: Props) {
  const { held, messages } = list;
  const scroller = useRef<HTMLUListElement>(null);
  const count = messages.length;
  const when = replying ? whenRead(list, name) : null;
  const before = useRef(count);
  useEffect(() => {
    // The newest one stands last, where a long list hides it.
    if (count > before.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
    before.current = count;
  }, [count]);

  /** The button goes with its row; someone on the keyboard goes on at the next one. */
  const remove = async (id: string, byKeyboard: boolean) => {
    const at = messages.findIndex((m) => m.id === id);
    const next = byKeyboard ? (messages[at + 1] ?? messages[at - 1]) : undefined;
    await onRemove(id);
    const button = next && scroller.current?.querySelector<HTMLButtonElement>(`[data-cv-chat-waiting-remove="${CSS.escape(next.id)}"]`);
    if (button && !button.disabled) button.focus();
    else focusBox();
  };

  return (
    <>
      {/* There before the first message, or a screen reader would not read it out. */}
      <span aria-live="polite" className="sr-only">
        {count > 0 ? titleOf(list) : ""}
      </span>
      {count > 0 && (
        <Tray data-cv-chat-waiting={held ? "held" : "waiting"} tucked>
          <TrayHead
            title={titleOf(list)}
            leading={<IconSlot icon={held ? "pauseCircle" : "clock"} className="text-ink-muted" />}
            description={held ? heldWords(list) : undefined}
            wrap
            meta={when}
          />
          <ul
            ref={scroller}
            aria-label="Waiting messages"
            className="max-h-41 overflow-y-auto px-1 pb-1"
            onClickCapture={(e) => {
              // The first click of a double-click can take its row away, and the next row then stands under the pointer.
              if (e.detail > 1) e.stopPropagation();
            }}
          >
            {messages.map((message) => (
              <WaitingRow
                key={message.id}
                message={message}
                working={working}
                noEdit={noEdit}
                onSendNow={onSendNow}
                onEdit={onEdit}
                onRemove={(byKeyboard) => void remove(message.id, byKeyboard)}
                focusBox={focusBox}
              />
            ))}
          </ul>
        </Tray>
      )}
    </>
  );
}
