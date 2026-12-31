import { PictureNote } from "./preview/PictureNote";
import { ScreenCardPicture, WholeScreenPicture } from "./preview/ScreenCardPicture";
import { TerminalCardPicture } from "./preview/TerminalCardPicture";
import type { ScreenProtocol } from "./preview/useScreenPicture";
import { WebCardPicture } from "./preview/WebCardPicture";

type Source = "terminal" | "screen" | "web";
type Form = "chat" | "card";

function isScreen(connectionType: string): connectionType is ScreenProtocol {
  return connectionType === "rdp" || connectionType === "vnc";
}

function sourceOf(connectionType: string): Source {
  if (isScreen(connectionType)) return "screen";
  return connectionType === "web" ? "web" : "terminal";
}

function Picture({ sessionId, connectionType, form }: { sessionId: string; connectionType: string; form: Form }) {
  if (isScreen(connectionType)) {
    const Screen = form === "chat" ? WholeScreenPicture : ScreenCardPicture;
    return <Screen sessionId={sessionId} protocol={connectionType} />;
  }
  return connectionType === "web" ? <WebCardPicture sessionId={sessionId} whole={form === "chat"} /> : <TerminalCardPicture sessionId={sessionId} />;
}

interface SessionPreviewProps {
  sessionId: string;
  connectionType: string;
  /** "chat" shows a whole screen or page, since a chat's card can be five times as wide as it is high. "card" fills the box and cuts off what does not fit. */
  form?: Form;
  /** The session is not open yet, so there is nothing to ask a picture of. For "card". */
  connecting?: boolean;
}

/** A session's live picture, for the picture box of the design system's SessionCard: the terminal's screen, the remote desktop, or the page. */
export default function SessionPreview({ sessionId, connectionType, form = "chat", connecting = false }: SessionPreviewProps) {
  return (
    <div data-cv-session-preview={sourceOf(connectionType)} className="h-full">
      {connecting ? <PictureNote>Connecting...</PictureNote> : <Picture sessionId={sessionId} connectionType={connectionType} form={form} />}
    </div>
  );
}
