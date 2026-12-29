"""Vercel Python serverless entrypoint for the Smart Masjid FastAPI backend.

Vercel's Python runtime serves the module-level ``app`` ASGI application.
All /api/* routes are rewritten to this function by vercel.json; FastAPI
matches them because its routers are mounted under the /api prefix.
"""
import os
import sys

# Make the backend package importable (it lives in ../backend).
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.main import app  # noqa: E402  (import after sys.path tweak)
