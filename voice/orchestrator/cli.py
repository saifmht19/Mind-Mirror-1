import argparse
import asyncio
from pathlib import Path

from .pipeline import Pipeline


def main():
    parser = argparse.ArgumentParser(description='Standalone voice pipeline')
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('serve')
    turn = commands.add_parser('turn')
    turn.add_argument('--audio', type=Path, required=True)
    turn.add_argument('--session', help='Existing sessions require the HTTP service; CLI sessions are process-local')
    args = parser.parse_args()
    if args.command == 'serve':
        import uvicorn
        uvicorn.run('voice.orchestrator.app:create_app', factory=True, host='127.0.0.1', port=8001)
        return
    if args.session:
        parser.error('--session cannot resume an in-memory session from another CLI process; use the HTTP API')
    async def run():
        pipeline = Pipeline()
        try:
            sid = pipeline.store.create()
            result = await pipeline.run_turn(sid, args.audio.read_bytes(), 'audio/wav')
            print(result.model_dump_json())
        finally:
            await pipeline.close()
    asyncio.run(run())


if __name__ == '__main__':
    main()
