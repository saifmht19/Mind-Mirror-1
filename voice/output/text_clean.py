"""Pure English speech text preparation; no model imports."""
import re
import unicodedata

from voice.contracts import SynthesisError


def clean_for_speech(text: str) -> str:
    text = re.sub(r'```.*?(?:```|$)|~~~.*?(?:~~~|$)', ' ', text, flags=re.S)
    text = re.sub(r'!?\[([^\]]*)\]\([^)]*\)', r'\1', text)
    text = re.sub(r'https?://[^\s<>]+|www\.[^\s<>]+',
                  lambda m: 'link' + m[0][len(m[0].rstrip('.,!?;:')):], text)
    text = re.sub(r'(?m)^\s*(?:[-+*]|\d+[.)])\s+', '', text)
    text = re.sub(r'[*_#`~>|]', '', text)
    text = ''.join(c for c in text if unicodedata.category(c) not in ('So', 'Sk')
                   and c not in '\u200d\ufe0f\u20e3')
    text = re.sub(r'\s+', ' ', text).strip()
    if not any(c.isalnum() for c in text):
        raise SynthesisError('nothing to speak')
    return text


def _bounded(text: str) -> list[str]:
    parts = []
    while len(text) > 300:
        candidates = list(re.finditer(r'[,;]\s+', text[:301]))
        cut = candidates[-1].end() if candidates else text.rfind(' ', 0, 301)
        if cut <= 0:
            cut = 300
        parts.append(text[:cut].strip())
        text = text[cut:].strip()
    if text:
        parts.append(text)
    return parts


def split_sentences(text: str) -> list[str]:
    # Preserve list boundaries before whitespace normalization.
    lines = re.split(r'\n(?=\s*(?:[-+*]|\d+[.)])\s)', text)
    result = []
    for line in lines:
        cleaned = clean_for_speech(line)
        protected = re.sub(r'\b(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St)\.|\be\.g\.|\bi\.e\.|\b[A-Z]\.(?=\s+[A-Z])',
                           lambda m: m[0].replace('.', '\ue000'), cleaned)
        protected = re.sub(r'(?<=\d)\.(?=\d)', '\ue000', protected)
        protected = re.sub(r'\.{2,}', lambda m: '\ue001' * len(m[0]), protected)
        chunks = re.split(r'(?<=[.!?])\s+|(?<=[.!?]["”\'])\s+', protected)
        for chunk in chunks:
            result.extend(_bounded(chunk.replace('\ue000', '.').replace('\ue001', '.')))
    return result
