"""
回归验证：用内置 demo 数据确认既有渲染未被破坏
覆盖：demo-calc-arc-board / demo-choice-magnetic-circle / demo-math-conic-locus / demo-math-solid-3d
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


DEMOS = [
    "demo-calc-arc-board",
    "demo-choice-magnetic-circle",
    "demo-math-conic-locus",
    "demo-math-solid-3d",
]

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2.4,
        is_mobile=True,
        has_touch=True,
    )
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("PAGEERROR: " + str(e)))

    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(1200)

    for demo in DEMOS:
        print(f"\n=== {demo} ===")
        page.goto(f"{BASE}#/learn/{demo}", wait_until="networkidle")
        page.wait_for_timeout(1500)
        # 展开到全部推演
        page.evaluate(
            """() => {
            const btns = Array.from(document.querySelectorAll('.seg button'));
            const last = btns[btns.length - 1];
            if (last) last.click();
            }"""
        )
        page.wait_for_timeout(700)

        r = page.evaluate(
            """() => {
            const eqs = Array.from(document.querySelectorAll('.eq'));
            let katexCells = 0, emptyCells = 0, katexErr = 0;
            for (const eq of eqs) {
              for (const t of eq.querySelectorAll('.eq-tex')) {
                if (t.querySelector('.katex')) katexCells++;
                else if (!t.textContent.trim()) emptyCells++;
              }
              if (eq.querySelector('.katex-error')) katexErr++;
            }
            const bodyText = document.body.innerText;
            const re = /\\$+[A-Za-z\\\\][^\\n$]{0,40}\\$/g;
            const dollar = (bodyText.match(re) || []).length;
            const heads = Array.from(document.querySelectorAll('.eq-head')).map(el => {
              const r2 = el.getBoundingClientRect();
              const rad = parseFloat(getComputedStyle(el).borderRadius) || 0;
              return { h: Math.round(r2.height), rad: rad };
            });
            return { eqCount: eqs.length, katexCells, emptyCells, katexErr, dollar,
                     headHeights: heads.map(x => x.h),
                     headRadii: heads.map(x => x.rad),
                     notes: document.querySelectorAll('.eq-note').length,
                     plainKatex: document.querySelectorAll('.eq-plain .katex').length };
            }"""
        )
        print("  ", json.dumps(r, ensure_ascii=False))
        check(f"{demo} 无 KaTeX 错误", r["katexErr"] == 0, f"{r['katexErr']} 个")
        check(f"{demo} 无裸 $ 泄漏", r["dollar"] == 0, f"{r['dollar']} 处")
        check(f"{demo} 无空白公式格", r["emptyCells"] == 0, f"{r['emptyCells']} 个")
        # 真正的"椭圆"= border-radius:999px（计算半径 ≈ 高度一半）。
        # 小圆角信息条允许多行换行，因此以「半径 ≤16px 且远小于高度一半」为准。
        check(f"{demo} 头标不变椭圆",
              all(rad <= 16 and rad < max(16.0, h / 2) for rad, h in zip(r["headRadii"], r["headHeights"])),
              f"高度 {r['headHeights']} 半径 {r['headRadii']}")
        if r["eqCount"] > 0:
            check(f"{demo} 公式已渲染", r["katexCells"] > 0 or r["plainKatex"] > 0,
                  f"katex格 {r['katexCells']} plain {r['plainKatex']}")

    check("无未捕获页面错误", not any(e.startswith("PAGEERROR") for e in errors),
          f"{len(errors)} 条")

    browser.close()

print(f"\n=== 回归结果: {passed} 通过, {failed} 失败 ===")
sys.exit(1 if failed else 0)
