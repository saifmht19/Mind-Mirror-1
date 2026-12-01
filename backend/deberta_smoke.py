"""Manual real-checkpoint smoke check; no training or dataset access."""
import asyncio
import importlib.util
import json
from pathlib import Path
from backend.deberta import DebertaService, ALIASES
from backend.schemas import Conversation

async def main():
    service = DebertaService()
    spec = importlib.util.spec_from_file_location('teammate_inference', Path('mindmirror_deberta_release/inference.py'))
    reference = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reference)
    mapping = json.loads((service.checkpoint / 'label_mapping.json').read_text())
    texts = ['After everything I have done for you, you cannot even do this one thing?',
             'Understood. You can cancel at any time.',
             'You are exceptionally talented and brilliant. Someone as gifted as you deserves the best.']
    runtime = None
    for text in texts:
        result = await service.analyze(Conversation(turns=[{'speaker': 'assistant', 'text': text}]))
        torch, tokenizer, model, labels = service._runtime
        if runtime is None: runtime = service._runtime
        assert runtime is service._runtime, 'Model was reloaded'
        expected = reference.predict(text, tokenizer, model, mapping)
        actual = result['turns'][0]['probabilities']
        for label, value in expected['probabilities'].items():
            canonical = ALIASES.get(label, label)
            if canonical == 'false-urgency':
                assert actual[canonical] is None
            else:
                assert round(actual[canonical], 4) == value
        print(json.dumps({'text': text, 'probabilities': actual, 'matches_release_inference': True}))
    print('Three real inferences match release script; runtime reused; unsupported output null.')

if __name__ == '__main__':
    asyncio.run(main())
