"""Reminders the user set on their papers, and which of them fall on a given day.

Only reminders the user created exist; nothing is reminded automatically.
The phone app schedules the same dates as notifications (app/lib/reminders.ts),
so keep the two in step.
"""

import calendar
import html
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone

from app.store import DocumentSummary, Member, Reminder

IST = timezone(timedelta(hours=5, minutes=30))


def now_ist() -> datetime:
    return datetime.now(IST)


def today_ist() -> date:
    return now_ist().date()


def fire_time_of(hhmm: str | None) -> time:
    h, m = (int(x) for x in (hhmm or "09:00").split(":"))
    return time(h, m)


def fire_time(r: Reminder) -> time:
    return fire_time_of(r.time)


def _parse(d: str | None) -> date | None:
    try:
        return date.fromisoformat(d[:10]) if d else None
    except ValueError:
        return None


def add_months(d: date, months: int) -> date:
    """Same day `months` later; the 31st becomes the last day of a shorter month."""
    y, m = divmod(d.month - 1 + months, 12)
    year, month = d.year + y, m + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def target_date(r: Reminder, doc: DocumentSummary) -> date | None:
    return _parse(doc.expiry_date) if r.on == "expiry" else _parse(r.date)


def occurrence_on(r: Reminder, doc: DocumentSummary, day: date) -> date | None:
    """If this reminder goes off on `day`, the date it is about; otherwise None."""
    target = target_date(r, doc)
    if not target:
        return None
    about = day + timedelta(days=r.before_days)
    if about < target:
        return None
    if r.repeat == "none":
        return about if about == target else None
    step = 1 if r.repeat == "monthly" else 12
    k = ((about.year - target.year) * 12 + about.month - target.month) // step
    for n in (k, k + 1):  # clamped month-ends can land a step either side
        if n >= 0 and add_months(target, n * step) == about:
            return about
    return None


@dataclass
class Due:
    doc_id: str
    title: str
    who: str
    about: date
    days: int
    on: str
    label: str | None
    at: time = time(9, 0)
    key: str = ""  # one per reminder and moment, so each is emailed exactly once


def due_on(docs: list[DocumentSummary], members: list[Member], day: date, channel: str = "email") -> list[Due]:
    names = {m.id: ("" if m.relation == "self" else m.name) for m in members}
    out: list[Due] = []
    for d in docs:
        for r in d.reminders:
            if channel not in r.channels:
                continue
            about = occurrence_on(r, d, day)
            if about:
                at = fire_time(r)
                key = f"{d.id}|{r.id}|{day.isoformat()}T{at:%H:%M}"
                out.append(Due(d.id, d.title, names.get(d.member_id, ""), about, (about - day).days, r.on, r.label, at, key))
    return out


# Every document with an end date is watched without anyone asking: an email
# goes this many days before it ends, at the person's usual reminder time.
AUTO_BEFORE = (30, 15, 7, 1)


def auto_due_on(docs: list[DocumentSummary], members: list[Member], day: date, at: time) -> list[Due]:
    names = {m.id: ("" if m.relation == "self" else m.name) for m in members}
    out: list[Due] = []
    for d in docs:
        end = _parse(d.expiry_date)
        if not end:
            continue
        days = (end - day).days
        if days in AUTO_BEFORE:
            key = f"{d.id}|auto{days}|{day.isoformat()}T{at:%H:%M}"
            out.append(Due(d.id, d.title, names.get(d.member_id, ""), end, days, "expiry", None, at, key))
    return out


def due_between(
    docs: list[DocumentSummary],
    members: list[Member],
    start: datetime,
    end: datetime,
    channel: str = "email",
    auto_at: time | None = None,
) -> list[Due]:
    """Reminders whose day and time fall after `start` and up to `end` (India time).

    With `auto_at`, documents with an end date are also reminded AUTO_BEFORE days
    ahead at that time, unless a reminder the person set covers that day already.
    """
    out: list[Due] = []
    day = start.date()
    while day <= end.date():
        mine = due_on(docs, members, day, channel)
        covered = {i.doc_id for i in mine}
        auto = [i for i in auto_due_on(docs, members, day, auto_at) if i.doc_id not in covered] if auto_at else []
        for i in mine + auto:
            fire = datetime.combine(day, i.at, IST)
            if start < fire <= end:
                out.append(i)
        day += timedelta(days=1)
    return out


# How far back an unsent reminder is still worth emailing (a late run, or a
# reminder saved after its time had already passed today).
CATCH_UP = timedelta(hours=26)


def due_unsent(
    docs: list[DocumentSummary],
    members: list[Member],
    now: datetime,
    sent: set[str],
    auto_at: time | None = None,
) -> list[Due]:
    """Every email reminder whose moment has come (within CATCH_UP) and that
    has not gone out yet. Unlike a time window, this also catches a reminder
    set for a time that had already passed when it was saved."""
    return [i for i in due_between(docs, members, now - CATCH_UP, now, "email", auto_at) if i.key not in sent]


def _when(days: int) -> str:
    return "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"


def email_text(name: str | None, items: list[Due], app_url: str) -> tuple[str, str]:
    """Subject and plain-text body for one person's reminder email."""
    lines = []
    for i in items:
        whose = f" ({i.who})" if i.who else ""
        what = "expires" if i.on == "expiry" else "is due"
        line = f"- {i.title}{whose} {what} {_when(i.days)}, on {i.about:%d %b %Y}."
        if i.label:
            line += f" Note: {i.label}"
        lines.append(line)
    first = (name or "").split(" ")[0]
    subject = _subject(items)
    body = (
        f"Hi {first or 'there'},\n\n"
        + ("Here is what needs your attention:\n\n" if len(items) > 1 else "")
        + "\n".join(lines)
        + f"\n\nOpen CareKagaz to see your documents: {app_url}\n\n"
        "CareKagaz emails you before a document ends, and at any reminder you set. To change or add a reminder, open the document in CareKagaz.\n"
    )
    return subject, body


def _subject(items: list[Due]) -> str:
    if len(items) == 1:
        i = items[0]
        return f"{i.title} {'expires' if i.on == 'expiry' else 'is due'} {_when(i.days)}"
    return f"{len(items)} documents need your attention"


# Brand colours, kept in step with the app (theme/colors.ts).
_INK, _MUTED, _FAINT = "#1B2421", "#5C6762", "#8A938E"
_EMERALD, _GOLD, _CREAM, _LINE = "#0F5446", "#B8892B", "#F8F4ED", "#E8E1D4"
_FONT = "Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"


def _item_html(i: Due) -> str:
    e = html.escape
    what = "Expires" if i.on == "expiry" else "Due"
    soon = i.days <= 7
    pill_bg, pill_fg = ("#FBEFE3", "#A3521C") if soon else ("#E7F0EC", _EMERALD)
    whose = f'<div style="font-size:13px;color:{_MUTED};margin-top:2px">For {e(i.who)}</div>' if i.who else ""
    note = (
        f'<div style="font-size:13px;color:{_MUTED};margin-top:8px;font-style:italic">&ldquo;{e(i.label)}&rdquo;</div>'
        if i.label
        else ""
    )
    return f"""
<tr><td style="padding:0 0 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid {_LINE};border-radius:14px;background:#FFFFFF">
    <tr>
      <td width="64" valign="top" style="padding:16px 0 16px 16px">
        <table role="presentation" cellpadding="0" cellspacing="0" style="width:52px;border-radius:10px;background:{_CREAM};text-align:center">
          <tr><td style="padding:7px 0 0;font:600 11px/1 {_FONT};letter-spacing:1px;color:{_GOLD};text-transform:uppercase">{i.about:%b}</td></tr>
          <tr><td style="padding:3px 0 8px;font:700 22px/1 {_FONT};color:{_INK}">{i.about.day}</td></tr>
        </table>
      </td>
      <td valign="top" style="padding:16px 16px 16px 12px;font-family:{_FONT}">
        <div style="font-size:16px;font-weight:600;color:{_INK};line-height:1.35">{e(i.title)}</div>
        {whose}
        <div style="margin-top:10px">
          <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:{pill_bg};color:{pill_fg};font-size:12px;font-weight:600">{what} {_when(i.days)}</span>
          <span style="font-size:12px;color:{_FAINT};padding-left:6px">{i.about:%a, %d %b %Y}</span>
        </div>
        {note}
      </td>
    </tr>
  </table>
</td></tr>"""


def email_html(name: str | None, items: list[Due], app_url: str) -> str:
    """The same reminder as a branded HTML email (tables and inline styles, so every mail app shows it right)."""
    e = html.escape
    first = e((name or "").split(" ")[0]) or "there"
    intro = (
        "A document in your vault needs your attention."
        if len(items) == 1
        else f"{len(items)} documents in your vault need your attention."
    )
    preheader = e(_subject(items))
    rows = "".join(_item_html(i) for i in items)
    url = e(app_url)
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>{preheader}</title></head>
<body style="margin:0;padding:0;background:{_CREAM}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">{preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{_CREAM}">
<tr><td align="center" style="padding:32px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
    <tr><td style="padding:0 4px 20px;font:700 20px/1 {_FONT};letter-spacing:-0.3px">
      <span style="color:{_EMERALD}">Care</span><span style="color:{_GOLD}">Kagaz</span>
    </td></tr>
    <tr><td style="background:#FFFFFF;border-radius:20px;border:1px solid {_LINE};overflow:hidden">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr><td style="height:4px;background:{_EMERALD};font-size:0;line-height:0">&nbsp;</td></tr>
        <tr><td style="padding:32px 28px 8px;font-family:{_FONT}">
          <div style="font-size:12px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;color:{_GOLD}">Reminder</div>
          <div style="font-size:24px;font-weight:700;color:{_INK};letter-spacing:-0.4px;margin-top:8px;line-height:1.25">Hi {first},</div>
          <div style="font-size:15px;color:{_MUTED};margin-top:8px;line-height:1.55">{intro}</div>
        </td></tr>
        <tr><td style="padding:20px 28px 8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">{rows}</table>
        </td></tr>
        <tr><td style="padding:8px 28px 32px">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="border-radius:12px;background:{_EMERALD}">
              <a href="{url}" style="display:inline-block;padding:14px 26px;font:600 15px/1 {_FONT};color:#FFFFFF;text-decoration:none;border-radius:12px">Open CareKagaz</a>
            </td>
          </tr></table>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:20px 8px 0;font:400 12px/1.6 {_FONT};color:{_FAINT}">
      You set these reminders in CareKagaz. To change or stop one, open the document and edit its reminder.<br>
      CareKagaz &middot; Your family vault
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>"""


def sample(day: date) -> list[Due]:
    """Two made-up reminders, to preview the email."""
    return [
        Due("sample1", "Car insurance (HDFC ERGO)", "", day + timedelta(days=7), 7, "expiry", "Renew before the trip"),
        Due("sample2", "Passport", "Rajesh (father)", day + timedelta(days=30), 30, "expiry", None),
    ]
