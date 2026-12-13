"""Send one email right away (used for one-time codes).

Render's free plan blocks outgoing mail, so the email is handed to the
CareKagaz Google Apps Script (scripts/reminders.gs, deployed as a web app),
which sends it from the CareKagaz Gmail account. The request carries the same
CRON_SECRET the reminder emails use, so nobody else can send mail through it.
"""

import httpx

from app.config import get_settings


class MailNotSetUp(RuntimeError):
    pass


def send(to: str, subject: str, body: str) -> None:
    s = get_settings()
    if not s.mail_url or not s.cron_secret:
        raise MailNotSetUp("Email isn't set up on the server yet.")
    r = httpx.post(
        s.mail_url,
        json={"secret": s.cron_secret, "to": to, "subject": subject, "body": body},
        follow_redirects=True,  # Apps Script answers through a redirect
        timeout=30,
    )
    r.raise_for_status()
    if '"ok":true' not in r.text.replace(" ", ""):
        raise httpx.HTTPError(f"The mail script said: {r.text[:200]}")
