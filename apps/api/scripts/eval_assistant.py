"""Run the assistant evaluation set (evals/assistant_es.json) against the real model.

Each case sends one user message in a fixed, fictional group (no database) and grades the
tool calls of the model's first round: which tool, and the arguments that matter (amount in
cents, dates, payer, category, split). Text answers are printed for a human to read; only
the tool calls are graded.

It calls Anthropic, so it costs money (about 50 short requests with a cached prompt): run it
on purpose, after a change of prompt, tools or model, from apps/api with the key in .env:

    uv run python scripts/eval_assistant.py            # every case
    uv run python scripts/eval_assistant.py --only luz-a-medias --only nafta-4-meses
"""

import argparse
import asyncio
import json
import sys
import time
from datetime import date
from pathlib import Path
from typing import Any
from uuid import UUID

from split_ranch.assistant.agent import system_prompt
from split_ranch.assistant.context import GroupContext, MemberInfo
from split_ranch.assistant.model import AnthropicModel, RoundEnd, TextDelta
from split_ranch.assistant.tools import TOOL_DEFINITIONS
from split_ranch.core.actor import GroupActor
from split_ranch.core.settings import Settings

EVAL_FILE = Path(__file__).resolve().parents[1] / "evals" / "assistant_es.json"


def _id(kind: int, n: int) -> UUID:
    return UUID(f"{kind:08d}-0000-4000-8000-{n:012d}")


class Fixture:
    """The fictional group of the set, with stable ids for its names."""

    def __init__(self, spec: dict[str, Any]) -> None:
        self.members = {name: _id(1, i + 1) for i, name in enumerate(spec["members"])}
        self.categories = {name: _id(2, i + 1) for i, name in enumerate(spec["categories"])}
        you = self.members[spec["you"]]
        self.ctx = GroupContext(
            actor=GroupActor(user_id=_id(3, 1), group_id=_id(4, 1), member_id=you, role="admin"),
            group_name=spec["group_name"],
            timezone=spec["time_zone"],
            today=date.fromisoformat(spec["today"]),
            locale=spec["locale"],
            members=[MemberInfo(i, name, True) for name, i in self.members.items()],
            categories={i: name for name, i in self.categories.items()},
            category_names={i: name for name, i in self.categories.items()},
            split_rule=spec["split_rule"],
        )

    def resolve(self, value: Any) -> Any:
        """'@Name' -> member id, '#Name' -> category id (as the model sends them)."""
        if isinstance(value, str) and value[:1] == "@":
            return str(self.members[value[1:]])
        if isinstance(value, str) and value[:1] == "#":
            return str(self.categories[value[1:]])
        if isinstance(value, list):
            return [self.resolve(v) for v in value]
        return value


def _matches(fx: Fixture, expected: Any, actual: Any, *, split: bool = False) -> bool:
    if isinstance(expected, dict) and set(expected) == {"any"}:
        return any(_matches(fx, option, actual, split=split) for option in expected["any"])
    if expected is None:
        return actual is None
    if split:
        if not isinstance(actual, dict) or actual.get("split_type") not in expected["split_type"]:
            return False
        if "members" not in expected:
            return True
        ids = sorted({str(s.get("member_id")) for s in actual.get("shares") or []})
        return _matches(fx, expected["members"], ids, split=False)
    if isinstance(expected, list) and isinstance(actual, list):
        return sorted(fx.resolve(expected)) == sorted(actual)
    return bool(fx.resolve(expected) == actual)


def grade(fx: Fixture, expect: dict[str, Any], calls: list[dict[str, Any]]) -> list[str]:
    """Problems with this round's tool calls; empty when the case passes."""
    names = [c["name"] for c in calls]
    problems = [f"called {n}, which it must not" for n in expect.get("forbid", []) if n in names]
    tools = expect["tool"]
    if not calls:
        if None not in tools:
            problems.append(f"no tool call, expected {tools}")
        return problems
    candidates = [c for c in calls if c["name"] in tools]
    if not candidates:
        return [*problems, f"called {names}, expected {tools}"]
    wanted = expect.get("args", {})
    best: list[str] | None = None
    for call in candidates:
        wrong = [
            f"{key}={call['input'].get(key)!r}"
            for key, value in wanted.items()
            if not _matches(fx, value, call["input"].get(key), split=key == "split")
        ]
        if best is None or len(wrong) < len(best):
            best = wrong
    return [*problems, *(f"wrong {w}" for w in best or [])]


async def run_case(model: AnthropicModel, fx: Fixture, case: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    text: list[str] = []
    end: RoundEnd | None = None
    async for event in model.stream_round(
        system=system_prompt(fx.ctx),
        messages=[{"role": "user", "content": [{"type": "text", "text": case["utterance"]}]}],
        tools=TOOL_DEFINITIONS,
    ):
        if isinstance(event, TextDelta):
            text.append(event.text)
        else:
            end = event
    assert end is not None
    calls = [
        {
            "name": b["name"] if isinstance(b, dict) else b.name,
            "input": b["input"] if isinstance(b, dict) else b.input,
        }
        for b in end.content
        if (b["type"] if isinstance(b, dict) else b.type) == "tool_use"
    ]
    return {
        "id": case["id"],
        "problems": grade(fx, case["expect"], calls),
        "calls": calls,
        "text": "".join(text).strip(),
        "usage": end.usage,
        "seconds": round(time.perf_counter() - started, 1),
    }


async def main(only: list[str]) -> int:
    data = json.loads(EVAL_FILE.read_text(encoding="utf-8"))
    fx = Fixture(data["context"])
    cases = [c for c in data["cases"] if not only or c["id"] in only]
    settings = Settings()
    if not settings.anthropic_api_key:
        print("ANTHROPIC_API_KEY is not set (apps/api/.env).", file=sys.stderr)
        return 2
    model = AnthropicModel(settings)
    print(f"{len(cases)} cases against {model.model} (effort {settings.ai_effort})\n")
    results = []
    try:
        for case in cases:
            result = await run_case(model, fx, case)
            results.append(result)
            mark = "PASS" if not result["problems"] else "FAIL"
            print(f"{mark} {case['id']}: {case['utterance']}")
            for problem in result["problems"]:
                print(f"     - {problem}")
            for call in result["calls"]:
                print(f"     > {call['name']} {json.dumps(call['input'], ensure_ascii=False)}")
            if result["text"]:
                print(f'     " {result["text"][:200]}')
    finally:
        await model.close()
    passed = sum(1 for r in results if not r["problems"])
    tokens: dict[str, int] = {}
    for r in results:
        for key, value in r["usage"].items():
            tokens[key] = tokens.get(key, 0) + value
    print(f"\n{passed}/{len(results)} passed. Tokens: {tokens}")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--only", action="append", default=[], help="Run only this case id")
    sys.exit(asyncio.run(main(parser.parse_args().only)))
