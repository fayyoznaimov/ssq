"""POST /resolve-phone: does a phone number have Telegram? Looked up with a manager's own account.

Telegram finds a user by phone only through contacts.importContacts, so the number is imported into
the manager's Telegram contacts (under the given name, or the phone). By default it stays there: the
manager can write to the client later, and Pyrogram needs the peer for that (the background lookup of
a client who wrote on WhatsApp). With "forget": true (the button «Найти фото и мессенджеры» of the
contact card, which may run through another person's account) the address book is left as it was:
a number that is a contact already is read from the contacts without importing it (the name the
person saved stays), and a number imported for the lookup is deleted again right after it
(contacts.deleteContacts, and contacts.deleteByPhones for a number without Telegram, which Telegram
keeps as an imported phone otherwise). A number without Telegram, or one the user hides by privacy
settings, gives tg_id null. FloodWait is answered at once with 429 and the seconds to wait, never
slept through: the CRM calls this in the background.

app.py validates the request (parse_request) and puts a PhoneLookup into the listener's queue, the
same one /new-message uses; the listener runs lookup() with that manager's client and answers
through the shared results dict. Phone numbers are logged only masked (mask_phone).
"""
import re
import time
import uuid
from typing import Optional

# at import time, not inside lookup(): Pyrogram's first import needs the main thread's event loop
from pyrogram import raw, types
from pyrogram.errors import FloodWait, RPCError

PHONE_RE = re.compile(r"^\+?\d{7,15}$")
SEPARATORS_RE = re.compile(r"[\s\-().]")
NAME_MAX = 64   # Telegram's limit for a contact's first and last name

NOT_FOUND = {"tg_id": None, "username": None, "first_name": None, "last_name": None, "photo": None}


class PhoneLookup:
    """A request from app.py to the listener process (pickled through the multiprocessing queue)."""

    def __init__(self, user_id: int, phone: str, first_name: Optional[str] = None, last_name: Optional[str] = None,
                 deadline: Optional[float] = None, request_id: Optional[str] = None, forget: bool = False):
        self.user_id = user_id
        self.phone = phone
        self.first_name = first_name
        self.last_name = last_name
        self.forget = forget    # leave the manager's address book as it was (see the module's description)
        self.deadline = deadline if deadline is not None else time.time() + 20
        self.request_id = request_id or uuid.uuid4().hex


def normalize_phone(value) -> Optional[str]:
    """'+998 (90) 123-45-67' -> '+998901234567'; None when it is not a phone number."""
    if not isinstance(value, str):
        return None
    compact = SEPARATORS_RE.sub("", value.strip())
    if not PHONE_RE.match(compact):
        return None
    return "+" + compact.lstrip("+")


def mask_phone(phone) -> str:
    """'+998901234567' -> '+9989******67': enough to tell numbers apart in a log, not the number."""
    text = str(phone or "")
    if len(text) <= 6:
        return "*" * len(text)
    return text[:5] + "*" * (len(text) - 7) + text[-2:]


def optional_name(value) -> Optional[str]:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value[:NAME_MAX] or None


def parse_request(body, timeout: float = 20) -> PhoneLookup:
    """The body of POST /resolve-phone -> PhoneLookup; ValueError(message for the 400 answer) otherwise."""
    if not isinstance(body, dict):
        raise ValueError("Нужен JSON: {user_id, phone}")
    user_id = body.get("user_id")
    if isinstance(user_id, bool) or not isinstance(user_id, (int, str)) or not str(user_id).strip().isdigit():
        raise ValueError("Нужен user_id менеджера")
    phone = normalize_phone(body.get("phone"))
    if phone is None:
        raise ValueError("Неверный номер телефона: нужен формат +998901234567")
    return PhoneLookup(
        user_id=int(str(user_id).strip()),
        phone=phone,
        first_name=optional_name(body.get("first_name")),
        last_name=optional_name(body.get("last_name")),
        deadline=time.time() + timeout,
        forget=body.get("forget") is True,
    )


def found(user, photo: Optional[str]) -> dict:
    return {
        "tg_id": user.id,
        "username": getattr(user, "username", None) or None,
        "first_name": getattr(user, "first_name", None) or None,
        "last_name": getattr(user, "last_name", None) or None,
        "photo": photo,
    }


def digits_of(phone) -> str:
    return re.sub(r"\D", "", str(phone or ""))


async def existing_contact(client, phone: str):
    """The manager's own contact with this number (a pyrogram User), or None: only read, nothing imported."""
    wanted = digits_of(phone)
    for person in await client.get_contacts():
        if digits_of(getattr(person, "phone_number", None)) == wanted:
            return person
    return None


async def forget_imported(client, phone: str, raw_user) -> bool:
    """Deletes a number imported for the lookup from the manager's contacts again; False when Telegram refused."""
    try:
        if raw_user is not None:
            await client.invoke(raw.functions.contacts.DeleteContacts(
                id=[raw.types.InputUser(user_id=raw_user.id, access_hash=getattr(raw_user, "access_hash", 0) or 0)]),
                sleep_threshold=0)
        # a number without Telegram stays among the imported phones (Telegram tells when it joins): gone too
        await client.invoke(raw.functions.contacts.DeleteByPhones(phones=[digits_of(phone)]), sleep_threshold=0)
        return True
    except Exception:   # noqa: BLE001 - the lookup itself is done; the answer says the number stayed
        return False


async def photo_of(client, user, download_photo) -> Optional[str]:
    if getattr(user, "photo", None) is None:
        return None
    try:
        return await download_photo(client, user.photo)
    except Exception:   # noqa: BLE001
        return None


async def lookup(client, me_id: int, request: PhoneLookup, download_photo) -> dict:
    """{"ok": True, "result": {tg_id, username, first_name, last_name, photo}} (with "forget" and a number
    that could not be deleted again also "forgotten": false)
    or {"ok": False, "status": 429|502, "message": ..., "retry_after"?: seconds}.
    `download_photo(client, chat_photo)` -> file name or None (helpers/profile_photo.download)."""
    if request.forget:
        try:
            known = await existing_contact(client, request.phone)
        except FloodWait as error:
            seconds = int(error.value or 0)
            return {"ok": False, "status": 429, "retry_after": seconds,
                    "message": f"Telegram ограничил запросы, повторите через {seconds} с"}
        except RPCError as error:
            return {"ok": False, "status": 502,
                    "message": f"Telegram не отдал контакты: {getattr(error, 'ID', None) or type(error).__name__}"}
        if known is not None:
            # already in the manager's address book: read as it is, nothing imported, nothing deleted
            if known.id == me_id or getattr(known, "is_deleted", False) or getattr(known, "is_bot", False):
                return {"ok": True, "result": dict(NOT_FOUND)}
            return {"ok": True, "result": found(known, await photo_of(client, known, download_photo))}

    contact = types.InputPhoneContact(request.phone, request.first_name or request.phone, request.last_name or "")
    try:
        # sleep_threshold=0: a FloodWait of any length is raised here instead of being slept through
        imported = await client.invoke(raw.functions.contacts.ImportContacts(contacts=[contact]), sleep_threshold=0)
    except FloodWait as error:
        seconds = int(error.value or 0)
        return {"ok": False, "status": 429, "retry_after": seconds,
                "message": f"Telegram ограничил поиск по номеру, повторите через {seconds} с"}
    except RPCError as error:
        return {"ok": False, "status": 502,
                "message": f"Telegram не выполнил поиск по номеру: {getattr(error, 'ID', None) or type(error).__name__}"}

    if contact.client_id in (getattr(imported, "retry_contacts", None) or []):
        # Telegram's daily limit for importing numbers that are not in the address book yet
        return {"ok": False, "status": 429, "message": "Telegram временно ограничил поиск по номеру, повторите позже"}

    entries = list(getattr(imported, "imported", None) or [])
    user_ids = {entry.user_id for entry in entries if entry.client_id == contact.client_id} \
        or {entry.user_id for entry in entries}
    raw_user = next((u for u in (getattr(imported, "users", None) or []) if getattr(u, "id", None) in user_ids), None)
    user = types.User._parse(client, raw_user) if raw_user is not None else None
    if user is not None and user.id == me_id:
        return {"ok": True, "result": dict(NOT_FOUND)}   # the manager's own number: nothing was added
    if user is None or getattr(user, "is_deleted", False) or getattr(user, "is_bot", False):
        result = dict(NOT_FOUND)
    else:
        # the photo first: it is read while the number is still a contact
        result = found(user, await photo_of(client, user, download_photo))
    if request.forget and not await forget_imported(client, request.phone, raw_user if user is not None else None):
        result["forgotten"] = False
    return {"ok": True, "result": result}
