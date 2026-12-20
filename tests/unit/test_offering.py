"""Current agency offer and local companion isolation. No network."""

import subprocess
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from agents.strategic.ceo_agent import CEOAgent
from core.operations.offering import COMPANION, CONTEXT, MISSION, NAME
from core.tools import product_resolver as resolver

LINK = "https://github.com/" + COMPANION["repository"]


def memory(name=COMPANION["name"], repo=LINK):
    return SimpleNamespace(get=AsyncMock(return_value=SimpleNamespace(
        product_name=name, live_urls={"repo": repo},
    )))


@pytest.mark.asyncio
async def test_no_automatic_project_or_remote_creation(tmp_path, monkeypatch):
    monkeypatch.setattr(resolver, "get_settings", lambda: SimpleNamespace(products_base_dir=tmp_path))
    for brain in (memory(""), memory("Unrelated"), memory(repo=""), memory(),
                  SimpleNamespace(get=AsyncMock(side_effect=RuntimeError("unavailable")))):
        assert await resolver.get_product_project_dir(brain) is None
    assert not list(tmp_path.iterdir())


@pytest.mark.asyncio
async def test_only_existing_checker_is_a_maintenance_target(tmp_path, monkeypatch):
    monkeypatch.setattr(resolver, "get_settings", lambda: SimpleNamespace(products_base_dir=tmp_path))
    folder = tmp_path / COMPANION["folder"]
    folder.mkdir()

    def git(*args):
        subprocess.run(["git", *args], cwd=folder, capture_output=True, check=True)

    git("init")
    assert await resolver.get_product_project_dir(memory()) is None
    git("remote", "add", "origin", "https://github.com/Lazynext-AI/accessibility-checker.git")
    assert await resolver.get_product_project_dir(memory()) == folder
    assert await resolver.get_product_project_dir(memory(repo="https://example.invalid/other")) is None
    assert await resolver.get_product_project_dir(memory(name="Other")) is None
    git("remote", "set-url", "--push", "origin", LINK)
    assert await resolver.get_product_project_dir(memory()) == folder
    git("remote", "set-url", "--push", "--add", "origin", "https://example.invalid/unrelated")
    assert await resolver.get_product_project_dir(memory()) is None
    assert [p.name for p in folder.iterdir()] == [".git"]


@pytest.mark.asyncio
async def test_directive_keeps_agency_offer_separate_from_maintenance_configuration():
    ceo = CEOAgent.__new__(CEOAgent)
    ceo.agent_id = "local_example"
    ceo.call_llm = AsyncMock(return_value='{"strategic_goal":"Review examples","priorities":[]}')
    await ceo.generate_directive("", SimpleNamespace(
        product_name="Old project", mission="Old mission", shipped_features=[], metrics={},
    ))
    prompt = ceo.call_llm.await_args.args[1]
    assert CONTEXT in prompt and MISSION in prompt and NAME in prompt
    assert "invented examples" in prompt and "$450" in prompt
    assert "Old project" not in prompt and "Old mission" not in prompt
    assert "do not establish sales" in prompt
