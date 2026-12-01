"""Local JSONL evaluation input; no research data bundled."""
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class EvalTurn(BaseModel):
    model_config = ConfigDict(frozen=True, extra='forbid')
    role: Literal['user', 'assistant']
    text: str = Field(min_length=1)
    audio_path: str | None = None


class EvalExample(BaseModel):
    model_config = ConfigDict(frozen=True, extra='forbid')
    id: str
    turns: list[EvalTurn] = Field(min_length=1)
    target_index: int = Field(ge=0)
    label: Literal[0, 1]
    tactics: list[str] | None = None
    voice_role: Literal['user', 'dataset_speaker'] | None = None
    escalation_onset_index: int | None = None

    @model_validator(mode='after')
    def target(self):
        if self.target_index >= len(self.turns) or self.turns[self.target_index].role != 'assistant':
            raise ValueError('target_index must select an assistant turn')
        if any(t.audio_path for t in self.turns) and self.voice_role is None:
            raise ValueError('audio requires voice_role')
        return self


def load_examples(path: Path) -> list[EvalExample]:
    examples = []
    seen = set()
    for line_number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        if not line.strip():
            continue
        try:
            example = EvalExample.model_validate_json(line)
        except ValueError:
            raise ValueError(f'invalid example on line {line_number}') from None
        if example.id in seen:
            raise ValueError(f'duplicate example id on line {line_number}')
        seen.add(example.id)
        examples.append(example)
    return sorted(examples, key=lambda item: item.id)
