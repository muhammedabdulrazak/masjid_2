from getpass import getpass
import sys

from pydantic import EmailStr, TypeAdapter
from sqlalchemy import select

from .database import Session
from .models import User
from .security import audit, hasher


def main():
    if "--if-empty" in sys.argv:
        with Session() as db:
            if db.scalar(select(User.id).where(User.role == "SUPER_ADMIN")):
                return
    email = TypeAdapter(EmailStr).validate_python(input("Owner email > ")).lower()
    password = getpass("Password (12+ characters) > ")
    if not 12 <= len(password) <= 256 or password != getpass("Repeat password > "):
        raise SystemExit("Invalid or mismatched password")
    with Session.begin() as db:
        if db.scalar(select(User).where(User.role == "SUPER_ADMIN")):
            raise SystemExit("Owner already exists")
        user = User(email=email, password=hasher.hash(password), role="SUPER_ADMIN")
        db.add(user)
        audit(db, user, "owner.created")


if __name__ == "__main__":
    main()
