"""Capture and compare project file hashes for a single integration task."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys


TASK_PATHS = {
    "BASE": set(),
    "1a": {
        "app/kitchen-app.tsx", "components/scenery-daily-reading.tsx",
        "app/scenery-daily-reading.css", "tests/integration-1a.test.mjs",
    },
    "1b": {"components/kitchen-sections.tsx", "tests/integration-1b.test.mjs"},
    "1c": {
        "app/kitchen-app.tsx", "components/recipe-chat-home.tsx",
        "components/kitchen-home/KitchenHome.tsx", "components/season-reminder.tsx",
        "app/season-reminder.css", "components/planner/index.tsx", "lib/planner/season.ts",
        "tests/integration-1c.test.mjs",
    },
    "2a": {
        "app/kitchen-app.tsx", "components/food-notebook.tsx", "components/personality-tool.tsx",
        "components/notebook-personality.tsx", "lib/personality.ts", "app/food-notebook.css",
        "tests/integration-2a.test.mjs",
    },
    "2b": {
        "app/kitchen-app.tsx", "components/planner/index.tsx", "lib/planner/session.ts",
        "tests/integration-2b.test.mjs",
    },
    "3a": {
        "components/social.tsx", "components/meal-confirmation.tsx", "components/meal-kcal-correction.tsx",
        "app/api/kitchen/route.ts", "lib/vision/meal.ts", "lib/client.ts", "lib/server/store.ts",
        "app/food-notebook.css", "tests/social.test.mjs", "tests/integration-3a.test.mjs",
    },
    "3b": {
        "components/kitchen-home/SceneShell.tsx", "components/palace-kitchen.tsx",
        "lib/kitchen-season.ts", "tests/integration-3b.test.mjs",
    },
}

FORMAT = "integration-scope-v1"
ROOT_EXCLUSIONS = {
    "dist", "out", "outputs", "work", "coverage", ".next", ".vinext", ".wrangler",
    ".sites-runtime", ".agents", ".codex", ".aws", ".pnp", "next-env.d.ts",
}
ANYWHERE_EXCLUSIONS = {
    ".git", "node_modules", "__pycache__", ".cache", ".pytest_cache", ".venv",
    ".ds_store", "thumbs.db", "secrets.json", "credentials.json",
    "id_rsa", "id_ed25519", "id_ecdsa",
}


def excluded(relative):
    parts = tuple(part.lower() for part in relative.parts)
    name = parts[-1]
    if parts[0] in ROOT_EXCLUSIONS or name in ANYWHERE_EXCLUSIONS:
        return True
    if parts[0] == ".yarn" and len(parts) > 1 and parts[1] not in {"patches", "plugins", "releases", "sdks", "versions"}:
        return True
    if name.startswith((".env", ".dev.vars")):
        return name not in {".env.example", ".dev.vars.example"}
    return name.startswith((".pnp.", "npm-debug.log", "yarn-debug.log", "yarn-error.log", "pnpm-debug.log")) or name.endswith(
        (".tsbuildinfo", ".pyc", ".pem", ".key", ".pfx", ".p12")
    )


def is_link(info):
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def signature(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def file_hash(path, observed):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        if signature(os.fstat(source.fileno())) != signature(observed):
            raise ValueError(f"读取前文件已变化，请重试：{path}")
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    if signature(path.lstat()) != signature(observed):
        raise ValueError(f"读取期间文件已变化，请重试：{path}")
    return digest.hexdigest()


def collect(root):
    files = {}
    pending = [root]
    while pending:
        folder = pending.pop()
        if is_link(folder.lstat()):
            raise ValueError(f"源码目录变为了链接或重解析点：{folder}")
        for path in folder.iterdir():
            relative = path.relative_to(root)
            if excluded(relative):
                continue
            info = path.lstat()
            if is_link(info):
                raise ValueError(f"源码范围内发现链接或重解析点：{relative}")
            if stat.S_ISDIR(info.st_mode):
                pending.append(path)
            elif stat.S_ISREG(info.st_mode):
                files[relative.as_posix()] = file_hash(path, info)
            else:
                raise ValueError(f"无法采集此文件类型：{relative}")
    if not files:
        raise ValueError("根目录中没有可比较的项目文件")
    return files


def read_baseline(path):
    with path.open(encoding="utf-8") as source:
        data = json.load(source)
    if not isinstance(data, dict) or data.get("format") != FORMAT:
        raise ValueError("基线格式不匹配")
    files = data.get("files")
    if not isinstance(files, dict) or not files:
        raise ValueError("基线文件清单缺失或为空")
    for name, digest in files.items():
        relative = PurePosixPath(name)
        if (not relative.parts or relative.is_absolute() or ".." in relative.parts
                or name != relative.as_posix() or not isinstance(digest, str)
                or not re.fullmatch("[a-f0-9]{64}", digest)):
            raise ValueError("基线含无效路径或 SHA-256")
    return files


def compare(baseline, current, task):
    allowed = TASK_PATHS[task]
    changes = set()
    failed = False
    for name in sorted(baseline.keys() | current.keys()):
        if baseline.get(name) == current.get(name):
            continue
        changes.add(name)
        if name not in current:
            status = "删除"
        elif name not in baseline:
            status = "新增"
        else:
            status = "修改"
        accepted = name in allowed and name in current
        print(f"{'允许' if accepted else '拒绝'} {status}  {name}")
        if not accepted:
            failed = True
    if task != "BASE" and not any(not name.startswith("tests/") for name in changes & allowed):
        print("缺少本项产品文件改动，空差异和仅修改测试均未通过。")
        failed = True
    if failed:
        return 1
    print(f"{task} 范围预检通过（{len(changes)} 个文件差异）。行为验收另行执行。")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    capture = commands.add_parser("capture", help="生成只含相对路径和 SHA-256 的新清单")
    check = commands.add_parser("check", help="比对指定任务允许修改的范围")
    for command in (capture, check):
        command.add_argument("--root", type=Path, required=True)
    capture.add_argument("--out", type=Path, required=True)
    check.add_argument("--baseline", type=Path, required=True)
    check.add_argument("--task", choices=TASK_PATHS, required=True)
    args = parser.parse_args()
    if is_link(args.root.lstat()):
        raise ValueError("根目录本身是链接或重解析点")
    root = args.root.resolve(strict=True)
    if not root.is_dir():
        raise ValueError("根路径必须是目录")
    if args.command == "capture":
        output = args.out.resolve()
        work = root / "work"
        if output.is_relative_to(root) and (output == work or not output.is_relative_to(work)):
            raise ValueError("清单必须位于项目外部或项目的 work 目录")
        files = collect(root)
        with args.out.open("x", encoding="utf-8", newline="\n") as target:
            json.dump({"format": FORMAT, "files": files}, target, ensure_ascii=False, sort_keys=True, indent=2)
            target.write("\n")
        print(f"已生成清单，包含 {len(files)} 个项目文件。")
        return 0
    return compare(read_baseline(args.baseline), collect(root), args.task)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as error:
        print(f"预检失败：{error}", file=sys.stderr)
        sys.exit(2)
