from fastapi import FastAPI
from .router import create_router


def create_app(components=None):
    app = FastAPI(title='MindMirror voice')
    app.include_router(create_router(components), prefix='/api/voice')
    return app
