"""Calls of the private chats (helpers/phone_call.py), with the real Pyrogram of the image (no Telegram needed):
what Telegram sends about a call, what Pyrogram 2.0.106 makes of it, and what the listener posts to the CRM."""
import asyncio
import os
import tempfile
import unittest
from types import SimpleNamespace as NS

from pyrogram import raw, types

import listener_session_string as listener
from helpers import phone_call, profile_photo
from helpers.chat_filter import NO_CONTENT, reason_to_skip

ME, CLIENT = 500, 42
DATE = 1_797_000_000


def raw_call(reason=None, duration=None, video=False, out=False, mid=7):
    """The chat's service message about a call, as Telegram sends it to the manager's account."""
    action = raw.types.MessageActionPhoneCall(call_id=123456789, video=video or None, reason=reason, duration=duration)
    # private chat: peer_id is the client either way; an outgoing message is from the manager
    return raw.types.MessageService(id=mid, peer_id=raw.types.PeerUser(user_id=CLIENT), date=DATE, action=action,
                                    out=out or None, from_id=raw.types.PeerUser(user_id=ME) if out else None)


# as Telegram sends them (User._parse iterates restriction_reason, which a constructed raw object leaves None)
USERS = {
    CLIENT: raw.types.User(id=CLIENT, first_name="Клиент", access_hash=11, restriction_reason=[]),
    ME: raw.types.User(id=ME, first_name="Менеджер", access_hash=22, is_self=True, restriction_reason=[]),
}


class FakeClient:
    """invoke() answers messages.GetMessages with the raw messages given; Message._parse needs message_cache."""

    def __init__(self, raw_messages=(), error=None, name="session_5"):
        self.name = name
        self.raw = list(raw_messages)
        self.error = error
        self.requests = []
        self.message_cache = {}

    async def invoke(self, query, *args, **kwargs):
        self.requests.append(query)
        if self.error:
            raise self.error
        wanted = {i.id for i in query.id}
        return raw.types.messages.Messages(messages=[m for m in self.raw if m.id in wanted], chats=[], users=[])


def parse(client, raw_message):
    return asyncio.run(types.Message._parse(client, raw_message, dict(USERS), {}))


class WhatPyrogramGives(unittest.TestCase):
    def test_a_call_reaches_the_handlers_as_an_empty_message_without_its_direction(self):
        parsed = parse(FakeClient(), raw_call(reason=raw.types.PhoneCallDiscardReasonMissed()))
        self.assertIsNone(parsed.service)  # Pyrogram 2.0.106 has no service type for MessageActionPhoneCall
        self.assertFalse(parsed.text or parsed.caption)
        self.assertEqual(reason_to_skip(parsed, ME), NO_CONTENT)  # the listener used to drop calls here
        self.assertTrue(phone_call.may_be_call(parsed))
        out = parse(FakeClient(), raw_call(reason=raw.types.PhoneCallDiscardReasonHangup(), duration=65, out=True))
        self.assertFalse(out.outgoing)  # not set for service messages: the raw `out` says it
        self.assertEqual(reason_to_skip(out, ME), "saved messages")


class CallOf(unittest.TestCase):
    def test_the_outcome_of_a_call(self):
        self.assertEqual(phone_call.call_of(raw_call(reason=raw.types.PhoneCallDiscardReasonMissed())),
                         {"reason": "missed", "duration": None, "video": False, "outgoing": False})
        self.assertEqual(phone_call.call_of(raw_call(reason=raw.types.PhoneCallDiscardReasonBusy()))["reason"], "busy")
        talked = phone_call.call_of(raw_call(reason=raw.types.PhoneCallDiscardReasonHangup(), duration=125, out=True))
        self.assertEqual(talked, {"reason": "hangup", "duration": 125, "video": False, "outgoing": True})
        self.assertEqual(phone_call.call_of(raw_call(reason=raw.types.PhoneCallDiscardReasonDisconnect(), video=True))["video"], True)
        self.assertIsNone(phone_call.call_of(raw_call())["reason"])

    def test_other_messages_are_not_calls(self):
        title = raw.types.MessageService(id=3, peer_id=raw.types.PeerUser(user_id=CLIENT), date=DATE,
                                         action=raw.types.MessageActionChatEditTitle(title="x"))
        self.assertIsNone(phone_call.call_of(title))
        self.assertIsNone(phone_call.call_of(raw.types.Message(id=4, peer_id=raw.types.PeerUser(user_id=CLIENT), date=DATE, message="привет")))
        self.assertIsNone(phone_call.call_of(None))

    def test_missed_is_a_client_call_nobody_talked_in(self):
        self.assertTrue(phone_call.is_missed({"duration": None, "outgoing": False}))
        self.assertTrue(phone_call.is_missed({"duration": 0, "outgoing": False}))
        self.assertFalse(phone_call.is_missed({"duration": 30, "outgoing": False}))
        self.assertFalse(phone_call.is_missed({"duration": None, "outgoing": True}))

    def test_only_an_empty_message_of_a_private_chat_is_looked_up(self):
        private = NS(id=CLIENT, type="ChatType.PRIVATE")
        base = dict(empty=False, service=None, chat=private, text=None, caption=None, contact=None, location=None, voice=None,
                    audio=None, document=None, video=None, animation=None, video_note=None, photo=None, sticker=None)
        self.assertTrue(phone_call.may_be_call(NS(**base)))
        self.assertFalse(phone_call.may_be_call(NS(**{**base, "text": "привет"})))
        self.assertFalse(phone_call.may_be_call(NS(**{**base, "service": "PINNED_MESSAGE"})))
        self.assertFalse(phone_call.may_be_call(NS(**{**base, "empty": True})))
        self.assertFalse(phone_call.may_be_call(NS(**{**base, "chat": NS(id=-100, type="ChatType.SUPERGROUP")})))

    def test_fetch_asks_for_the_raw_message_by_its_id(self):
        client = FakeClient([raw_call(reason=raw.types.PhoneCallDiscardReasonMissed(), mid=7)])
        self.assertEqual(asyncio.run(phone_call.fetch(client, 7))["reason"], "missed")
        request = client.requests[0]
        self.assertIsInstance(request, raw.functions.messages.GetMessages)
        self.assertEqual([i.id for i in request.id], [7])
        self.assertIsNone(asyncio.run(phone_call.fetch(client, 8)))


class ListenerPostsCalls(unittest.TestCase):
    """handle(): a call goes to POST /telegram/incoming with "call" and the right direction."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.saved = (listener.config.SERVICE_DB, listener.deliver, profile_photo.fresh_photo)
        listener.config.SERVICE_DB = os.path.join(self.tmp.name, "svc.db")
        listener.init_db()
        listener.chat_marks.clear()
        self.posted = []

        async def fake_deliver(payload):
            self.posted.append(payload)
            return {"status": "saved", "deal_ids": []}

        async def no_photo(client, peer, cache):
            return profile_photo.PHOTO_UNCHANGED

        listener.deliver = fake_deliver
        profile_photo.fresh_photo = no_photo

    def tearDown(self):
        listener.config.SERVICE_DB, listener.deliver, profile_photo.fresh_photo = self.saved
        listener.contexts_by_name.clear()
        listener.chat_marks.clear()
        self.tmp.cleanup()

    def run_handle(self, raw_messages, message_raw, edited=False, error=None):
        client = FakeClient(raw_messages, error=error)
        listener.contexts_by_name[client.name] = listener.ClientContext(5, client.name, client, NS(id=ME))
        message = parse(client, message_raw)
        asyncio.run(listener.handle(client, message, edited=edited))
        return client

    def test_a_missed_call_of_the_client(self):
        call = raw_call(reason=raw.types.PhoneCallDiscardReasonMissed(), mid=7)
        self.run_handle([call], call)
        self.assertEqual(len(self.posted), 1)
        p = self.posted[0]
        self.assertEqual((p["agent_id"], p["chat"]["tg_id"], p["tg_message_id"], p["outgoing"], p["text"], p["files"]),
                         (5, CLIENT, 7, False, "", []))
        self.assertEqual(p["call"], {"reason": "missed", "duration": None, "video": False})
        self.assertEqual(listener.marks_of(5)[CLIENT], 7)

    def test_a_call_of_the_manager_is_outgoing_to_the_client(self):
        call = raw_call(reason=raw.types.PhoneCallDiscardReasonHangup(), duration=65, out=True, mid=9)
        self.run_handle([call], call)
        p = self.posted[0]
        self.assertEqual((p["chat"]["tg_id"], p["outgoing"], p["call"]["duration"]), (CLIENT, True, 65))

    def test_an_empty_message_that_is_not_a_call_and_a_failed_lookup_are_skipped(self):
        other = raw.types.MessageService(id=11, peer_id=raw.types.PeerUser(user_id=CLIENT), date=DATE,
                                         action=raw.types.MessageActionScreenshotTaken())
        self.run_handle([other], other)
        call = raw_call(reason=raw.types.PhoneCallDiscardReasonMissed(), mid=12)
        client = self.run_handle([call], call, error=ConnectionError("network"))
        self.assertEqual(len(client.requests), 1)
        self.assertEqual(self.posted, [])

    def test_an_edit_is_never_looked_up(self):
        call = raw_call(reason=raw.types.PhoneCallDiscardReasonMissed(), mid=13)
        client = self.run_handle([call], call, edited=True)
        self.assertEqual((client.requests, self.posted), ([], []))


if __name__ == "__main__":
    unittest.main()
