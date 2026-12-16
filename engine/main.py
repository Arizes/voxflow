import os

import uvicorn

from voxflow_engine.server import app

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("VOXFLOW_PORT", "18421")))
