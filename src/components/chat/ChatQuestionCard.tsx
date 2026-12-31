import { useRef, useState } from "react";
import type { Question } from "../ai/ApprovalQuestionBody";
import ApprovalCard, { titleOf } from "./ApprovalCard";
import { foldFrom, folding, type Fold } from "./answeredFold";

export { titleOf };

/** What stands at the end of the chat: a waiting card, or the box an answered one is folding away. */
type Place = { question: Question; fold: Fold | null };

/** The places after the cards changed: the cards in their order, and an answered one where it was while it folds. */
function placesAfter(before: readonly Place[], cards: readonly Question[], waiting: readonly Question[], measure: (q: Question) => Fold | null): Place[] {
  const has = (questions: readonly Question[], { question }: Place) => questions.some((q) => q.request_id === question.request_id);
  const places: Place[] = cards.map((question) => ({ question, fold: null }));
  before.forEach((place, at) => {
    // One that moved onto its tool call row still waits, and leaves nothing here.
    if (has(cards, place) || has(waiting, place)) return;
    const fold = place.fold ?? measure(place.question);
    if (fold) places.splice(at, 0, { question: place.question, fold });
  });
  return places;
}

const sameCards = (a: readonly Question[], b: readonly Question[]) => a.length === b.length && a.every((q, i) => q === b[i]);

interface Props {
  /** Every question the chat's agent waits on, the ones on their tool rows too. */
  waiting: readonly Question[];
  /** The ones with no tool row to open on (a secret a call reveals or types, a Codex question no running call matched). */
  cards: readonly Question[];
}

/** The waiting questions that are cards at the end of the chat. Once answered, each folds away and leaves a receipt. */
export default function ChatQuestionCards({ waiting, cards }: Props) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const [shown, setShown] = useState(() => ({ cards, places: cards.map((question): Place => ({ question, fold: null })) }));
  // Compared card by card: the list is made again with every word of a reply.
  if (!sameCards(shown.cards, cards)) {
    // Read here, as the page still shows the card that goes.
    const measure = (q: Question) => foldFrom(nodes.current.get(q.request_id) ?? null);
    setShown({ cards, places: placesAfter(shown.places, cards, waiting, measure) });
  }
  const gone = (id: string) => setShown((now) => ({ ...now, places: now.places.filter((place) => place.question.request_id !== id) }));
  return shown.places.map(({ question, fold }) => {
    const id = question.request_id;
    if (fold) return <div key={id} aria-hidden="true" className="cv-fold-away" {...folding(fold, () => gone(id))} />;
    return (
      <ApprovalCard
        key={id}
        ref={(node) => {
          if (!node) return;
          nodes.current.set(id, node);
          return () => void nodes.current.delete(id);
        }}
        question={question}
        data-cv-chat-question-card=""
      />
    );
  });
}
