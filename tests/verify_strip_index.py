"""
验证题号剥离：注入自带编号的小问与题干，确认页面不再出现重复编号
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


# 自带题号的小问 + 自带题号的题干（模拟 AI 输出与电子书录入）
ai_data = {
    "meta": {"id": "test-strip-idx", "subject": "physics", "title": "题号剥离测试",
             "type": "calculation", "domain": "mechanics", "modules": ["动量"], "difficulty": 3},
    "problem": {
        "sentences": [
            {"id": "C1", "text": "12. 已知光滑水平面上有一木块与子弹。"},
            {"id": "C2", "text": "（2）求子弹穿出时的速度。"},
            {"id": "C3", "text": "1.5 m/s 的初速度，求动量守恒。"},
        ],
        "subQuestions": [
            {"id": "Q1", "text": "(1) 求系统初动量。"},
            {"id": "Q2", "text": "（2）求子弹末速度；"},
            {"id": "Q3", "text": "3. 求木块位移。"},
        ],
        "options": [],
    },
    "calculation": {
        "sketch": None,
        "audit": [], "pitfallSummary": [], "modules": [],
        "derivation": {"steps": [], "aiPerspective": {"title": "", "points": []}},
    },
    "internalVerification": {"knowns": [], "processEquations": [], "criticalChecks": [],
                             "dimensionCheck": "", "referenceConsistency": "", "finalAnswers": []},
}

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

    page.evaluate(
        """async (jsonStr) => {
        const { db } = await import('/src/core/db.js');
        const { safeParsePhysicsJSON } = await import('/src/core/safe-json.js');
        const parsed = safeParsePhysicsJSON(jsonStr);
        if (!parsed.ok) { console.error('inject failed', parsed.error); return; }
        const data = parsed.data;
        data.meta.id = 'test-strip-idx';
        await db.put('problems', { id: 'test-strip-idx', data, isDemo: false,
                                   createdAt: Date.now(), updatedAt: Date.now() });
        }""",
        json.dumps(ai_data, ensure_ascii=False),
    )

    page.goto(BASE + "#/learn/test-strip-idx", wait_until="networkidle")
    page.wait_for_timeout(1600)

    r = page.evaluate(
        """() => {
        const subq = Array.from(document.querySelectorAll('.pc-subq div')).map(d => ({
          marker: (d.querySelector('b') || {}).textContent || '',
          text: (d.querySelector('span') || {}).textContent || ''
        }));
        const sents = Array.from(document.querySelectorAll('.pc-text .sent')).map(s => ({
          id: (s.querySelector('.sent-id') || {}).textContent || '',
          text: (s.querySelector('span:last-child') || {}).textContent || ''
        }));
        return { subq, sents, bodyText: document.querySelector('.pc-text') ? document.querySelector('.pc-text').innerText : '' };
        }"""
    )

    print("=== 小问列表 ===")
    for s in r["subq"]:
        print(f"   {s['marker']} | {s['text']}")
    print("\n=== 题干句 ===")
    for s in r["sents"]:
        print(f"   {s['id']} | {s['text']}")

    # 小问：不得出现 "(1) (1)" 这类重复编号
    dup = [s for s in r["subq"] if s["text"].startswith("(") or s["text"].startswith("（")]
    check("小问无重复编号", len(dup) == 0, f"仍有编号前缀: {[d['text'][:20] for d in dup]}")
    check("小问文本正确剥离", r["subq"][0]["text"] == "求系统初动量。", repr(r["subq"][0]["text"]))
    check("全角小问号已剥离", r["subq"][1]["text"] == "求子弹末速度；", repr(r["subq"][1]["text"]))
    check("数字点编号已剥离", r["subq"][2]["text"] == "求木块位移。", repr(r["subq"][2]["text"]))

    # 题干：剥掉题号，但小数不能被误伤
    check("题干题号已剥离", r["sents"][0]["text"] == "已知光滑水平面上有一木块与子弹。", repr(r["sents"][0]["text"]))
    check("题干全角编号已剥离", r["sents"][1]["text"] == "求子弹穿出时的速度。", repr(r["sents"][1]["text"]))
    check("小数未被误伤", r["sents"][2]["text"] == "1.5 m/s 的初速度，求动量守恒。", repr(r["sents"][2]["text"]))

    check("无未捕获页面错误", not any(e.startswith("PAGEERROR") for e in errors), f"{len(errors)} 条")

    page.screenshot(path="tests/_verify_strip_idx.png", full_page=True)
    browser.close()

print(f"\n=== 结果: {passed} 通过, {failed} 失败 ===")
sys.exit(1 if failed else 0)
