import { EmptyState } from "../../ui";

/** The chat tab's body until chats run in the app. */
export default function ChatTabPlaceholder() {
  return (
    <EmptyState
      data-cv-chat-placeholder=""
      icon="message"
      title="No chat open"
      description="The chat you open shows here, beside the sessions it uses."
      className="flex-1 justify-center bg-editor px-6"
    />
  );
}
