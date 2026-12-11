# Custom Agents & macOS Guardrails (`poke`, `muse-planner`, `pickle`)

이 디렉터리는 Hide (`with-hide/hide`)에 내부 에이전트 풀(`poke`, `muse-planner`, `pickle`)을 Rust 재컴파일 없이 등록하고, 999 스타일 PGID 프로세스 트리 정리와 T7 Auto-GC 가드레일을 연동하기 위한 구성 자산을 담습니다.

## 1. 커스텀 에이전트 TOML 템플릿 (`templates/`)

Hide는 `~/.hide/agents/*.toml`을 `Origin::User` 스키마(`schema = 1`, `hooks = "none"`)로 읽습니다.

| 파일 | `id` | 역할 | 실행 파일명 | 비고 |
| --- | --- | --- | --- | --- |
| `templates/poke.toml` | `poke` | L3 아비터 · 검증 | `poke-runner`, `poke-arbiter`, `poke` | MoIM/OpenClaw REST · MCP 브릿지 인자(`--bridge moim-openclaw`) 및 환경변수(`POKE_BRIDGE_URL`, `POKE_MCP_URL`, `OPENCLAW_GATEWAY_URL`) 연동 |
| `templates/muse-planner.toml` | `muse-planner` | 기획 · 프롬프트 설계 | `muse-planner`, `muse-plan-cli` | Hide 내장 Meta CLI용 `muse.toml`(`id = "muse"`, `executables = ["muse", ...]`)과 충돌 방지 |
| `templates/pickle.toml` | `pickle` | 미디어 · 비디오 · 스토리보드 | `pickle-runner`, `pickle-media`, `pickle` | 장시간 FFmpeg/MPS 작업을 PGID 격리 래퍼로 보호 |

### 스펙 검증 명령
```bash
python3 scripts/custom-agents/validate-agent-toml.py custom-agents/templates ~/.hide/agents
```

## 2. 999 스타일 PGID 프로세스 트리 클리너 & OSC 7501 래퍼

- **Electron 호스트 모듈**: `desktop/src/main/processTreeCleaner.ts`
  - `runSupervisedProcessGroup()`으로 자식 프로세스를 독립 PGID(`detached: true`)에 띄우고 `AbortSignal` 취소 또는 타임아웃 시 `SIGTERM → 유예 대기 → SIGKILL`을 `-pgid` 전체에 전송합니다.
  - macOS `/bin/ps`로 `Z*`(좀비)를 제외한 생존 멤버가 2회 연속 0건이 될 때까지 확인해 고아 프로세스를 차단합니다.
- **CLI 패인 실행 래퍼**: `scripts/custom-agents/pgid-runner.mjs`
  - 실행 시작·완료·오류 시 Hide `hide-holder`가 네이티브로 인식하는 **OSC 7501** 시퀀스(`\x1b]7501;app=<agent>:state=working|done|error\x07`)를 자동 출력합니다.
  - 예시:
    ```bash
    POKE_BRIDGE_URL=http://127.0.0.1:8787 \
      node scripts/custom-agents/pgid-runner.mjs --agent poke --timeout-ms 300000 --bridge moim-openclaw -- poke-runner

    node scripts/custom-agents/pgid-runner.mjs --agent pickle --timeout-ms 600000 -- pickle-runner
    ```

## 3. T7 Auto-GC 미션 종료 가드레일 훅

- 스크립트: `scripts/custom-agents/t7-auto-gc.sh`
- 기본 동작은 `--dry-run`이며 실제 삭제는 `--apply`를 명시할 때만 수행합니다.
- 커밋되지 않은 변경이 있는 워크트리(`[KEEP:DIRTY]`)는 건드리지 않고, 디스크에서 사라진 워크트리 메타데이터(`git worktree prune`)와 재현 가능한 임시 캐시(`.vite`, `.vitest`, `target/tmp`, `target/relay-tools-build`, 만료된 `~/.hide/cache`)만 정리합니다.
- 실행 예시:
  ```bash
  bash scripts/custom-agents/t7-auto-gc.sh            # 사전 점검 (dry-run)
  bash scripts/custom-agents/t7-auto-gc.sh --apply    # 실제 정리
  ```
