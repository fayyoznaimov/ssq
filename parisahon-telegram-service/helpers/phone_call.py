"""Calls of a manager's private chats.

Telegram writes every call into the chat as a service message: raw MessageService with
MessageActionPhoneCall(reason, duration, video), `out` set when the manager called. reason:
PhoneCallDiscardReasonMissed (nobody picked up, or the caller gave up), ...Busy (declined, or busy on
another call), ...Hangup, ...Disconnect; duration (seconds) only when the call was connected. It is part of the
chat's history, so the catch-up after a restart finds it like any message.

Pyrogram 2.0.106 does not parse this action: the message reaches the handlers with service None, no text, no
media and outgoing None, and the raw action is not kept. So for such an empty message of a private chat (and
only for it) the listener reads the raw message by its id (messages.GetMessages: the private chats share the
account's message ids) and, when it is a call, posts it to POST /telegram/incoming with "call" and the
direction from the raw `out`. The CRM keeps every call in the client's history; a client's call with no
duration is a missed call there and gives the manager «Авто: перезвонить».
"""
from typing import Optional

from pyrogram import raw

from helpers.chat_filter import chat_type_is_private, has_content

REASONS = {
    "PhoneCallDiscardReasonMissed": "missed",
    "PhoneCallDiscardReasonBusy": "busy",
    "PhoneCallDiscardReasonHangup": "hangup",
    "PhoneCallDiscardReasonDisconnect": "disconnect",
}


def may_be_call(message) -> bool:
    """An empty-looking message of a private chat: what a call (or another unparsed service message) looks like."""
    if getattr(message, "empty", False) or getattr(message, "service", None) is not None:
        return False
    chat = getattr(message, "chat", None)
    return chat is not None and chat_type_is_private(chat) and not has_content(message)


def call_of(raw_message) -> Optional[dict]:
    """{"reason", "duration", "video", "outgoing"} of a raw message about a call, else None."""
    action = getattr(raw_message, "action", None)
    if action is None or type(action).__name__ != "MessageActionPhoneCall":
        return None
    reason = getattr(action, "reason", None)
    name = type(reason).__name__ if reason is not None else ""
    duration = getattr(action, "duration", None)
    return {
        "reason": REASONS.get(name) or (name.replace("PhoneCallDiscardReason", "").lower() or None),
        "duration": int(duration) if duration else None,
        "video": bool(getattr(action, "video", False)),
        "outgoing": bool(getattr(raw_message, "out", False)),
    }


def is_missed(call: dict) -> bool:
    """The client called and nobody talked (missed or declined): the CRM makes «Авто: перезвонить»."""
    return not call.get("outgoing") and not call.get("duration")


async def fetch(client, message_id: int) -> Optional[dict]:
    """The call of this message id of the account (call_of of the raw message), else None."""
    answer = await client.invoke(raw.functions.messages.GetMessages(id=[raw.types.InputMessageID(id=message_id)]))
    for m in getattr(answer, "messages", None) or []:
        if getattr(m, "id", None) == message_id:
            return call_of(m)
    return None
