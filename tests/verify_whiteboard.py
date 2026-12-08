"""
验证任务 3：审题白板「已点亮 0/0」修复
覆盖三种数据形状：
  A. AI 形状：calculation.audit[].questions[].whiteboardTag（当前主流路径）
  B. 任务规格形状：problem.readingTraining[].questions[].unlockTags / boardTag / highlights
  C. 主白板数组：problem.whiteboard / boardItems / clues
  D. 完全无白板数据 → 兜底占位，不再 0/0
"""
import json
import sys
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8899/index.html"

passed = 0
failed = 0


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  PASS  {name} {detail}")
    else:
        failed += 1
        print(f"  FAIL  {name} {detail}")


def make_problem(pid, extra_problem=None, extra_calc=None):
    return {
        "meta": {"id": pid, "subject": "physics", "title": "白板测试",
                 "type": "calculation", "domain": "mechanics", "modules": ["动量"], "difficulty": 3},
        "problem": {
            "sentences": [{"id": "C1", "text": "已知光滑水平面上有一木块与子弹。"}],
            "subQuestions": [{"id": "Q1", "text": "求子弹穿出时的速度。"}],
            "options": [],
            **(extra_problem or {}),
        },
        "calculation": {
            "sketch": None,
            "audit": [], "pitfallSummary": [], "modules": [],
            "derivation": {"steps": [], "aiPerspective": {"title": "", "points": []}},
            **(extra_calc or {}),
        },
        "internalVerification": {"knowns": [], "processEquations": [], "criticalChecks": [],
                                 "dimensionCheck": "", "referenceConsistency": "", "finalAnswers": []},
    }


CASES = [
    ("A_whiteboardTag", make_problem(
        "wb-case-a",
        extra_calc={"audit": [{"step": "object", "questions": [
            {"id": "A1", "kind": "single", "stem": "研究对象？", "options": [],
             "whiteboardTag": {"column": "object", "label": "子弹与木块"}},
            {"id": "A2", "kind": "single", "stem": "几何？", "options": [],
             "whiteboardTag": {"column": "geometry", "label": "共线加速"}},
            {"id": "A3", "kind": "single", "stem": "受力？", "options": [],
             "whiteboardTag": {"column": "contact", "label": "光滑接触"}},
        ]}]},
    ), "主流路径：audit + whiteboardTag"),
    ("B_readingTraining", make_problem(
        "wb-case-b",
        extra_problem={"readingTraining": [{"step": "object", "questions": [
            {"id": "R1", "unlockTags": [{"column": "objectState", "label": "子弹初动量"},
                                       {"column": "geometry", "label": "共线加速"}]},
            {"id": "R2", "boardTag": {"column": "contactForce", "label": "无摩擦接触"}},
            {"id": "R3", "highlights": ["受力分析"]},
        ]}]},
    ), "规格形状：readingTraining + unlockTags/boardTag/highlights"),
    ("C_boardArrays", make_problem(
        "wb-case-c",
        extra_problem={
            "whiteboard": [{"column": "object", "label": "木块与子弹"}],
            "boardItems": [{"column": "geometry", "label": "光滑水平面"}],
            "clues": ["contact:木块与地面"],
        },
    ), "主白板数组：whiteboard / boardItems / clues"),
    ("D_noData", make_problem(
        "wb-case-d",
        extra_calc={"audit": [{"step": "object", "questions": [
            {"id": "A1", "kind": "single", "stem": "对象？", "options": []},
            {"id": "A2", "kind": "single", "stem": "几何？", "options": []},
        ]}]},
    ), "完全无白板数据 → 兜底占位"),
]

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2.4, is_mobile=True, has_touch=True,
    )
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("PAGEERROR: " + str(e)))

    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(1200)

    for pid, data, desc in CASES:
        print(f"\n=== {pid} — {desc} ===")
        page.evaluate(
            """async (args) => {
            const { jsonStr, pid } = args;
            const { db } = await import('/src/core/db.js');
            const { safeParsePhysicsJSON } = await import('/src/core/safe-json.js');
            const parsed = safeParsePhysicsJSON(jsonStr);
            if (!parsed.ok) { console.error('inject failed', parsed.error); return; }
            const d = parsed.data;
            d.meta.id = pid;
            await db.put('problems', { id: pid, data: d, isDemo: false,
                                       createdAt: Date.now(), updatedAt: Date.now() });
            }""",
            {"jsonStr": json.dumps(data, ensure_ascii=False), "pid": pid},
        )
        page.goto(f"{BASE}#/learn/{pid}", wait_until="networkidle")
        page.wait_for_timeout(1500)

        r = page.evaluate(
            """() => {
            const prog = document.querySelector('.wb-progress');
            const cols = Array.from(document.querySelectorAll('.wb-col')).map(c => ({
              title: (c.querySelector('.wb-col-title') || {}).textContent || '',
              slots: c.querySelectorAll('.wb-slot').length
            }));
            const lit = document.querySelectorAll('.wb-slot.is-lit').length;
            const total = document.querySelectorAll('.wb-slot').length;
            // 占位槽位 = 标签为「对象与状态/几何关系/接触与受力」这类通用占位文案
            const placeholders = document.querySelectorAll('.wb-slot.is-placeholder').length;
            const litText = Array.from(document.querySelectorAll('.wb-slot.is-lit'))
              .map(e => e.textContent.trim());
            return { progress: prog ? prog.textContent.trim() : null, cols, lit, total,
                     placeholders, litText,
                     wbExists: !!document.querySelector('.whiteboard') };
            }"""
        )
        print(f"   进度文本: {r['progress']}")
        print(f"   各栏槽位: {json.dumps(r['cols'], ensure_ascii=False)}")

        check(f"{pid} 白板存在", r["wbExists"])
        check(f"{pid} 进度文本非 0/0", r["progress"] and r["progress"] != "已点亮 0/0",
              f"→ {r['progress']}")
        # 进度分母必须 > 0
        if r["progress"]:
            denom = int(r["progress"].split("/")[1].strip())
            check(f"{pid} 分母非零", denom > 0, f"分母={denom}")
            # 分母 = 可点亮槽位数 = 总槽位 - 占位槽位
            expected = r["total"] - r["placeholders"]
            check(f"{pid} 分母等于可点亮槽位数", denom == expected,
                  f"分母={denom} 可点亮={expected} (总槽位 {r['total']} - 占位 {r['placeholders']})")

    check("无未捕获页面错误", not any(e.startswith("PAGEERROR") for e in errors), f"{len(errors)} 条")

    browser.close()

print(f"\n=== 结果: {passed} 通过, {failed} 失败 ===")
sys.exit(1 if failed else 0)
