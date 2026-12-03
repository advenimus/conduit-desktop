import { EmptyState } from "../../ui";

export default function ChatsPlaceholder() {
  return (
    <EmptyState
      icon="message"
      title="No chats yet"
      description="Chats with an agent show up here."
      className="flex-1 justify-center px-6"
    />
  );
}
