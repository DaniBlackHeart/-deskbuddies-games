import { useState } from "react";
import type { PublicQuestion } from "../types";

type AnswerInputProps = {
  question: PublicQuestion;
  disabled: boolean;
  onSubmit: (payload: { choiceIndex?: number; answerText?: string }) => void;
  submittedChoice?: number;
  submittedText?: string;
};

// Answer choices as a two-column grid of lettered buttons (canvas "Trivia Night play"). Tapping locks the answer in,
// and the locked one says so in text, not only with color.
export default function AnswerInput({
  question,
  disabled,
  onSubmit,
  submittedChoice,
  submittedText,
}: AnswerInputProps) {
  const [typedValue, setTypedValue] = useState("");
  const hasSubmitted = submittedChoice !== undefined || submittedText !== undefined;

  if (question.type === "multiple_choice" && question.choices) {
    const letters = ["A", "B", "C", "D", "E", "F"];
    return (
      <div className="tq-choices" role="group" aria-label="Answer choices">
        {question.choices.map((choice, index) => {
          const isSelected = submittedChoice === index;
          return (
            <button
              key={index}
              type="button"
              className={"tq-choice" + (isSelected ? " tq-choice--on" : "")}
              aria-pressed={isSelected}
              disabled={disabled || hasSubmitted}
              onClick={() => onSubmit({ choiceIndex: index })}
            >
              <span className="tq-choice__letter" aria-hidden="true">{letters[index]}</span>
              <span className="tq-choice__text">{choice}</span>
              {isSelected && <span className="tq-choice__lock">Locked in</span>}
            </button>
          );
        })}
      </div>
    );
  }

  // typed answer
  return (
    <form
      className="tq-typed"
      onSubmit={(e) => {
        e.preventDefault();
        if (!typedValue.trim() || hasSubmitted) return;
        onSubmit({ answerText: typedValue.trim() });
      }}
    >
      <label htmlFor="tq-answer" className="tq-typed__label">Your answer</label>
      <div className="tq-typed__row">
        <input
          id="tq-answer"
          type="text"
          placeholder="Type your answer…"
          value={hasSubmitted ? submittedText ?? "" : typedValue}
          onChange={(e) => setTypedValue(e.target.value)}
          disabled={disabled || hasSubmitted}
          autoComplete="off"
          className="tq-typed__input"
        />
        <button type="submit" className="btn btn-primary" disabled={disabled || hasSubmitted}>
          {hasSubmitted ? "Locked in" : "Submit"}
        </button>
      </div>
    </form>
  );
}
