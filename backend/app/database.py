import os

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


# On a connection pooler in transaction mode (e.g. Supabase's :6543 pooler,
# used for serverless/Vercel), server-side prepared statements must be
# disabled or psycopg will raise "prepared statement already exists". This is
# a no-op for direct connections and the :5432 session pooler.
_connect_args = {}
if (
    "pooler.supabase.com:6543" in settings.database_url
    or os.getenv("DISABLE_PREPARED_STATEMENTS") == "1"
):
    _connect_args["prepare_threshold"] = None

engine = create_engine(
    settings.database_url, pool_pre_ping=True, connect_args=_connect_args
)
Session = sessionmaker(bind=engine, expire_on_commit=False)


def database():
    with Session() as db:
        yield db
