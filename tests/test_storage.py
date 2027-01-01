"""The stores' keyword for serialising off the event loop is found without evaluating annotations (#1528)."""

from __future__ import annotations

from homeassistant.helpers.storage import Store

from custom_components.neonplan3d import storage


def test_takes_reads_the_parameters_and_never_the_annotations() -> None:
    def plain(self, key, *, serialize_in_event_loop=True):
        return key

    def without(self, key):
        serialize_in_event_loop = key  # a local of that name is no parameter
        return serialize_in_event_loop

    class Broken:
        """Python 3.14 evaluates annotations lazily: a name that only exists for type checking raises there."""

        def __init__(self, owner=None, *, serialize_in_event_loop=True):
            self.owner = owner

    def annotate(_format):
        raise NameError("name 'ConfigEntry' is not defined")

    Broken.__init__.__annotate__ = annotate  # ignored before 3.14, the real thing from 3.14 on

    assert storage._takes(plain, "serialize_in_event_loop")
    assert not storage._takes(without, "serialize_in_event_loop")
    assert storage._takes(Broken.__init__, "serialize_in_event_loop")
    assert not storage._takes(len, "serialize_in_event_loop")


def test_big_stores_are_serialised_off_the_loop_where_home_assistant_knows_the_keyword() -> None:
    known = "serialize_in_event_loop" in Store.__init__.__code__.co_varnames
    assert (storage._OFF_LOOP == {"serialize_in_event_loop": False}) is known
