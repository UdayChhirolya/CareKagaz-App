from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    ai_provider: str = "gemini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash"
    # Tried in order when the main model is busy (free tier often returns 503).
    gemini_fallback_models: str = "gemini-3.7-flash,gemini-3.5-flash-lite"
    ai_timeout_seconds: int = 45
    # Optional relay for Gemini calls (relay/ folder). Google refuses calls from
    # the Singapore server, so they go through a relay in a supported region.
    gemini_base_url: str = ""

    supabase_url: str = ""
    supabase_service_key: str = ""
    # Master key for encrypting stored files and private text: 32 random bytes,
    # base64. Keep it only in Render's environment, never in the code or database.
    encryption_key: str = ""

    cors_origins: str = "http://localhost:8081"

    # Daily reminder email: the scheduler calls /internal/reminders/due with this secret.
    cron_secret: str = ""
    # The Apps Script web app that sends one-off emails (codes) from Gmail.
    mail_url: str = ""
    app_url: str = "https://carekagaz.expo.app"

    # Optional: a Google API key with the Drive API on lists big shared folders
    # reliably. Without it, Drive's public folder page is read instead.
    google_api_key: str = ""


    @property
    def gemini_models(self) -> list[str]:
        extra = [m.strip() for m in self.gemini_fallback_models.split(",") if m.strip()]
        return [self.gemini_model, *extra]

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
