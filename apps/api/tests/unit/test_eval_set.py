"""The assistant evaluation set is well formed and its grader works (no model call)."""

import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

from split_ranch.assistant.tools import TOOLS

API_DIR = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def runner() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "eval_assistant", API_DIR / "scripts" / "eval_assistant.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["eval_assistant"] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def data() -> dict[str, Any]:
    return json.loads((API_DIR / "evals" / "assistant_es.json").read_text(encoding="utf-8"))


def _tokens(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value] if value[:1] in "@#" else []
    if isinstance(value, list):
        return [t for v in value for t in _tokens(v)]
    if isinstance(value, dict):
        return [t for v in value.values() for t in _tokens(v)]
    return []


def test_every_case_names_real_tools_arguments_and_names(
    runner: ModuleType, data: dict[str, Any]
) -> None:
    fx = runner.Fixture(data["context"])
    assert len(data["cases"]) >= 50
    for case in data["cases"]:
        expect = case["expect"]
        for tool in [*expect["tool"], *expect.get("forbid", [])]:
            assert tool is None or tool in TOOLS, case["id"]
        for tool in [t for t in expect["tool"] if t]:
            fields = TOOLS[tool].model.model_fields
            assert set(expect.get("args", {})) <= set(fields), case["id"]
        for token in _tokens(expect):
            fx.resolve(token)  # KeyError on an unknown member or category


def test_grader(runner: ModuleType, data: dict[str, Any]) -> None:
    fx = runner.Fixture(data["context"])
    cases = {c["id"]: c for c in data["cases"]}
    franco, juli = str(fx.members["Franco"]), str(fx.members["Juli"])
    luz = str(fx.categories["Luz y gas"])
    good = {
        "description": "Luz",
        "amount_cents": 4500,
        "expense_date": "2026-03-24",
        "payer_member_id": franco,
        "category_id": luz,
        "split": {"split_type": "equal", "shares": [{"member_id": juli}, {"member_id": franco}]},
    }
    expect = cases["luz-a-medias"]["expect"]
    assert runner.grade(fx, expect, [{"name": "propose_expense", "input": good}]) == []
    wrong = {**good, "amount_cents": 450}
    assert runner.grade(fx, expect, [{"name": "propose_expense", "input": wrong}]) == [
        "wrong amount_cents=450"
    ]
    assert runner.grade(fx, expect, []) == ["no tool call, expected ['propose_expense']"]

    ask = cases["sin-importe"]["expect"]
    assert runner.grade(fx, ask, []) == []
    assert runner.grade(fx, ask, [{"name": "propose_expense", "input": good}]) != []

    # null in an `any` accepts an absent argument.
    super_ = cases["palabras-con-decimales"]["expect"]
    call = {
        "amount_cents": 4550,
        "expense_date": "2026-03-25",
        "payer_member_id": franco,
        "category_id": str(fx.categories["Supermercado"]),
    }
    assert runner.grade(fx, super_, [{"name": "propose_expense", "input": call}]) == []
