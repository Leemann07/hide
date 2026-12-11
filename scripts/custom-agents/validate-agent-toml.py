#!/usr/bin/env python3
"""
Spec-parity validator for Hide Origin::User agent TOML files (schema 1).
Mirrors `hide-agent-adapter/src/definition/file.rs`, `definition.rs`, and
`hide-screen-rules/src/lib.rs`, plus checks zero ID/executable/alias collision
against all built-in `hide-agent-adapter/agents/*.toml` definitions.
"""

from __future__ import annotations

import pathlib
import re
import sys
import tomllib

SCHEMA = 1
ENGINE_VERSION = 3
MAX_ID_BYTES = 32
MAX_RULES = 128
MAX_WORDS = 63
LINE_BYTES = 8 * 1024

ALLOWED_TOP_KEYS = {
    "schema",
    "id",
    "name",
    "based_on",
    "executables",
    "packages",
    "aliases",
    "home",
    "hooks",
    "start",
    "resume",
    "account",
    "screen",
    "answer",
    "desk",
    "switch",
    "interrupt",
    "session",
    "sign_in",
}
USER_FORBIDDEN_KEYS = {"answer", "desk", "switch", "interrupt", "session", "sign_in"}
VALID_STATES = {"idle", "working", "blocked", "unknown"}

ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
ALIAS_RE = re.compile(r"^[a-z0-9_-]{1,32}$")
PLAIN_CMD_RE = re.compile(r"^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,63}$")
VERSION_RE = re.compile(r"^\d+(?:\.\d+)*$")


def load_builtin_claims(repo_root: pathlib.Path) -> tuple[set[str], set[str], set[str]]:
    ids: set[str] = set()
    exes: set[str] = set()
    aliases: set[str] = set()
    agents_dir = repo_root / "hide-agent-adapter" / "agents"
    for path in sorted(agents_dir.glob("*.toml")):
        data = tomllib.loads(path.read_text(encoding="utf-8"))
        ids.add(data["id"])
        for exe in data.get("executables", []):
            exes.add(exe)
        for alias in data.get("aliases", []):
            aliases.add(alias)
    return ids, exes, aliases


def validate_gate(path_name: str, gate: dict, depth: int = 0) -> list[str]:
    errs: list[str] = []
    if depth > 8:
        return [f"{path_name}: gate nesting exceeds 8"]
    for key in ("regex", "line_regex"):
        for pat in gate.get(key, []):
            if len(pat) > 512:
                errs.append(f"{path_name}: matcher exceeds 512 chars")
            try:
                re.compile(pat)
            except re.error as exc:
                errs.append(f"{path_name}: invalid regex {pat!r}: {exc}")
    for key in ("all", "any", "not"):
        for child in gate.get(key, []):
            errs.extend(validate_gate(path_name, child, depth + 1))
    return errs


def validate_user_toml(
    path: pathlib.Path,
    builtin_ids: set[str],
    builtin_exes: set[str],
    builtin_aliases: set[str],
    seen_ids: set[str],
    seen_exes: set[str],
    seen_aliases: set[str],
) -> list[str]:
    name = path.name
    errs: list[str] = []
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        return [f"{name}: TOML parse error: {exc}"]

    unknown = set(data.keys()) - ALLOWED_TOP_KEYS
    if unknown:
        errs.append(f"{name}: unknown top-level keys: {sorted(unknown)}")
    forbidden = set(data.keys()) & USER_FORBIDDEN_KEYS
    if forbidden:
        errs.append(f"{name}: forbidden Origin::User tables: {sorted(forbidden)}")

    if data.get("schema") != SCHEMA:
        errs.append(f"{name}: schema must be {SCHEMA}")

    agent_id = data.get("id", "")
    if not isinstance(agent_id, str) or not ID_RE.match(agent_id) or len(agent_id.encode()) > MAX_ID_BYTES:
        errs.append(f"{name}: invalid id {agent_id!r}")
    elif agent_id in builtin_ids:
        errs.append(f"{name}: id {agent_id!r} collides with built-in agent")
    elif agent_id in seen_ids:
        errs.append(f"{name}: duplicate user id {agent_id!r}")
    seen_ids.add(agent_id)

    display = data.get("name")
    if not isinstance(display, str) or not display.strip() or len(display) > 64:
        errs.append(f"{name}: invalid name {display!r}")

    if data.get("hooks") != "none" and not data.get("based_on"):
        errs.append(f"{name}: Origin::User standalone agent must set hooks = \"none\"")

    executables = data.get("executables")
    if not isinstance(executables, list) or not executables:
        errs.append(f"{name}: executables must be a non-empty list")
    else:
        if not PLAIN_CMD_RE.match(executables[0]):
            errs.append(f"{name}: first executable {executables[0]!r} must be a plain command name")
        for exe in executables:
            if "/" in exe or "\\" in exe or any(c.isspace() for c in exe) or len(exe) > 64:
                errs.append(f"{name}: invalid executable {exe!r}")
            if exe in builtin_exes or exe in seen_exes:
                errs.append(f"{name}: executable {exe!r} collides with existing agent")
            seen_exes.add(exe)

    for alias in data.get("aliases", []):
        if not ALIAS_RE.match(alias):
            errs.append(f"{name}: invalid alias {alias!r}")
        if alias in builtin_aliases or alias in seen_aliases:
            errs.append(f"{name}: alias {alias!r} collides with existing agent")
        seen_aliases.add(alias)

    start = data.get("start", {})
    if start:
        unknown_start = set(start.keys()) - {"args", "ready"}
        if unknown_start:
            errs.append(f"{name}: unknown [start] keys: {sorted(unknown_start)}")
        args = start.get("args", [])
        if len(args) > MAX_WORDS or sum(len(w.encode()) for w in args) > LINE_BYTES:
            errs.append(f"{name}: start.args exceeds word/byte limit")
        if any("'" in w or "{session}" in w for w in args):
            errs.append(f"{name}: start.args contains disallowed apostrophe or {{session}}")

    screen = data.get("screen")
    idle_rule_ids: set[str] = set()
    if screen is not None:
        version = screen.get("version", "")
        if not isinstance(version, str) or not VERSION_RE.match(version):
            errs.append(f"{name}: invalid screen.version {version!r}")
        min_engine = screen.get("min_engine_version")
        if not isinstance(min_engine, int) or min_engine < 1 or min_engine > ENGINE_VERSION:
            errs.append(f"{name}: screen.min_engine_version must be 1..={ENGINE_VERSION}")
        rules = screen.get("rules", [])
        if not isinstance(rules, list) or len(rules) > MAX_RULES:
            errs.append(f"{name}: screen.rules invalid or exceeds {MAX_RULES}")
        for rule in rules:
            state = rule.get("state")
            if state not in VALID_STATES:
                errs.append(f"{name}: rule {rule.get('id')!r} has invalid state {state!r}")
            if state == "idle" and isinstance(rule.get("id"), str):
                idle_rule_ids.add(rule["id"])
            errs.extend(validate_gate(f"{name}:{rule.get('id')}", rule))

    ready = start.get("ready") if isinstance(start, dict) else None
    if ready is not None and ready not in idle_rule_ids:
        errs.append(f"{name}: start.ready {ready!r} does not reference an idle rule in [screen]")

    return errs


def main() -> int:
    repo_root = pathlib.Path(__file__).resolve().parents[2]
    targets = [pathlib.Path(arg) for arg in sys.argv[1:]] or [repo_root / "custom-agents" / "templates"]
    builtin_ids, builtin_exes, builtin_aliases = load_builtin_claims(repo_root)
    failures: list[str] = []
    total = 0
    for target in targets:
        files = sorted(target.glob("*.toml")) if target.is_dir() else [target]
        seen_ids: set[str] = set()
        seen_exes: set[str] = set()
        seen_aliases: set[str] = set()
        for file_path in files:
            total += 1
            failures.extend(
                validate_user_toml(
                    file_path,
                    builtin_ids,
                    builtin_exes,
                    builtin_aliases,
                    seen_ids,
                    seen_exes,
                    seen_aliases,
                )
            )
    if failures:
        for line in failures:
            print(f"FAIL: {line}", file=sys.stderr)
        return 1
    print(f"custom agent TOML contract ok ({total} files checked against {len(builtin_ids)} built-in agents)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
