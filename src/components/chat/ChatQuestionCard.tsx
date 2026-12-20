import type { Question } from "../ai/ApprovalQuestionBody";
import ApprovalCard from "./ApprovalCard";
import { titleOf } from "./QuestionForm";

export { titleOf };

/**
 * A waiting question with no tool row to open on (a secret a call reveals or types, a Codex question
 * no running call matched), as a card at the end of the chat. Once answered it leaves a receipt.
 */
export default function ChatQuestionCard({ question }: { question: Question }) {
  return <ApprovalCard question={question} data-cv-chat-question-card="" />;
}
