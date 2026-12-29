from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: str
    secret_key: str = Field(min_length=32)
    public_url: str = "http://localhost:8080"
    redis_url: str = ""
    media_root: str = "media"
    s3_bucket: str = ""
    s3_endpoint: str = ""
    smtp_host: str = ""
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_port: int = 587

    @property
    def secure(self):
        return self.public_url.startswith("https://")

    @model_validator(mode="after")
    def validate_deployment(self):
        from urllib.parse import urlsplit

        url = urlsplit(self.public_url)
        if (
            url.path
            or not url.hostname
            or (not self.secure and url.hostname not in ("localhost", "127.0.0.1"))
        ):
            raise ValueError(
                "PUBLIC_URL must be an HTTPS origin or loopback HTTP, without trailing slash"
            )
        return self


settings = Settings()
