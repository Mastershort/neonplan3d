"""Tests for the stores' set-up on different Home Assistant versions."""

import importlib.util
import sys

from homeassistant.helpers.storage import Store
import pytest

from custom_components.neonplan3d import storage


@pytest.mark.skipif(sys.version_info < (3, 14), reason="annotations are evaluated lazily from Python 3.14 on")
def test_import_with_type_checking_only_annotation(monkeypatch: pytest.MonkeyPatch) -> None:
    """Home Assistant 2027.1 annotates Store.__init__ with a name that exists only for type checkers (#1528)."""

    def init(self, hass, version, key, *, owner: OnlyForTypeCheckers = None, serialize_in_event_loop=True):  # noqa: F821
        """Stand in for Store.__init__ of Home Assistant 2027.1."""

    with monkeypatch.context() as patch:
        patch.setattr(Store, "__init__", init)
        # run the module again under a name of its own, so the loaded one keeps its classes
        spec = importlib.util.spec_from_file_location("custom_components.neonplan3d._storage_2027", storage.__file__)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    assert module._OFF_LOOP == {"serialize_in_event_loop": False}
