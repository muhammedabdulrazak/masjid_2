"""add content.blob for database-backed image storage

Revision ID: a1b2c3d4e5f6
Revises: bdef9141dcc2
Create Date: 2026-12-30

Stores poster/image bytes directly in the row when the host has no writable
disk and no S3 bucket (e.g. serverless deployments like Vercel).
"""

from collections.abc import Sequence
from typing import Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1b2c3d4e5f6"
down_revision: Union[str, Sequence[str], None] = "bdef9141dcc2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("content", sa.Column("blob", sa.LargeBinary(), nullable=True))


def downgrade() -> None:
    op.drop_column("content", "blob")
