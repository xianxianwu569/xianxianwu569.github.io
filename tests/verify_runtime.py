"""
运行时验证（Playwright + headless Chrome，移动端视口 390x844 / DSR 2.4）
先在项目根起静态服务：python -m http.server 8899
再运行：python tests/verify_runtime.py
"""
import json
import re
import sys
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8899/index.html"

# 截图里那种 AI 给出的 LaTeX 指数表达式
LATEX_EXPR = r"\frac{u-2}{e^{u+1}}"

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


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2.4,
        is_mobile=True,
        has_touch=True,
    )
    page = ctx.new_page()
    console_errors = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: console_errors.append("PAGEERROR: " + str(e)))

    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(1200)

    # ---------- 1. 注入 AI 形状的合成题目 ----------
    # 用 Python 序列化 JSON 后传入，避免 JS 字符串字面量里的 \f / \t 转义歧义
    # （真实 AI 输出经 safeParsePhysicsJSON 修复后也是这种形状）
    ai_data = {
        "meta": {"id": "test-ai-shape", "subject": "physics", "title": "AI形状合成测试题",
                 "type": "calculation", "domain": "mechanics", "modules": ["动量"], "difficulty": 3},
        "problem": {
            "sentences": [{"id": "C1", "text": "系统水平初动量守恒。"}],
            "subQuestions": [{"id": "Q1", "text": "求子弹穿出时的速度。"}],
            "options": [],
        },
        "calculation": {
            "sketch": None,
            "audit": [{
                "step": "object",
                "questions": [{
                    "id": "A1", "kind": "single", "stem": "系统初动量是多少？",
                    "options": [], "unlockLayers": [],
                    "whiteboard": {"col": "object", "text": "系统水平初动量"},
                }],
            }],
            "pitfallSummary": [], "modules": ["动量"],
            "derivation": {
                "steps": [{
                    "title": "第1步 动量守恒",
                    "skeleton": "取系统为研究对象。",
                    "equations": [
                        {"kind": "law",
                         "header": {"object": "子弹+木块", "process": "穿出过程", "reference": "取 $x$ 方向为正"},
                         "terms": [
                             {"latex": "$m_0 v_0$", "note": "系统水平初动量"},
                             {"latex": "=", "op": True},
                             {"latex": "$m v + M V$", "note": "子弹穿出时动量"},
                         ]},
                        {"kind": "algebra", "content": "$m_0 v_0 = m v + M V$"},
                        {"kind": "algebra"},
                        {"kind": "numeric", "algebra": "$v = \\frac{m_0 v_0 - M V}{m}$"},
                    ],
                    "criticalChecks": [], "probes": [], "result": "求得子弹末速度。",
                }],
                "aiPerspective": {"title": "", "points": []},
            },
        },
        "internalVerification": {"knowns": [], "processEquations": [], "criticalChecks": [],
                                 "dimensionCheck": "", "referenceConsistency": "", "finalAnswers": []},
    }
    ai_json = json.dumps(ai_data, ensure_ascii=False)

    page.evaluate(
        """async (jsonStr) => {
        const { db } = await import('/src/core/db.js');
        const { safeParsePhysicsJSON } = await import('/src/core/safe-json.js');
        const parsed = safeParsePhysicsJSON(jsonStr);
        if (!parsed.ok) { console.error('inject parse failed', parsed.error); return; }
        const data = parsed.data;
        data.meta.id = 'test-ai-shape';
        await db.put('problems', { id: 'test-ai-shape', data, isDemo: false,
                                   createdAt: Date.now(), updatedAt: Date.now() });
        }""",
        ai_json,
    )
    print("注入合成题目完成")

    # ---------- 2. 打开该题并展开到「全部推演」 ----------
    page.goto(BASE + "#/learn/test-ai-shape", wait_until="networkidle")
    page.wait_for_timeout(1600)
    page.evaluate(
        """() => {
        const btns = Array.from(document.querySelectorAll('.seg button'));
        const last = btns[btns.length - 1];
        if (last) last.click();
        }"""
    )
    page.wait_for_timeout(900)

    # ---------- 3. 方程渲染检查 ----------
    res = page.evaluate(
        """() => {
        const eqs = Array.from(document.querySelectorAll('.eq'));
        const out = { eqCount: eqs.length, texCells: [], notes: [], eqKinds: [],
                      plains: [], heads: [], headTexts: [],
                      rawDollarLeak: 0, dollarSamples: [], katexErrorCount: 0, emptyPlainCount: 0,
                      ellipseHeads: [] };
        const bodyText = document.body.innerText;
        const re = /\\$+[A-Za-z\\\\][^\\n$]{0,40}\\$/g;
        const m = bodyText.match(re) || [];
        out.rawDollarLeak = m.length;
        out.dollarSamples = m.slice(0, 5);
        for (const eq of eqs) {
          const kindEl = eq.querySelector('.eq-kind');
          out.eqKinds.push(kindEl ? kindEl.textContent : null);
          for (const t of eq.querySelectorAll('.eq-tex')) {
            out.texCells.push({ hasKatex: !!t.querySelector('.katex'),
                                hasError: !!t.querySelector('.katex-error'),
                                text: t.textContent.trim().slice(0, 40) });
          }
          for (const n of eq.querySelectorAll('.eq-note')) {
            const txt = n.textContent.trim();
            if (txt) out.notes.push(txt);
          }
          for (const pl of eq.querySelectorAll('.eq-plain')) {
            const html = pl.innerHTML.trim();
            out.plains.push({ htmlLen: html.length,
                              hasKatex: !!pl.querySelector('.katex'),
                              text: pl.textContent.trim().slice(0, 50) });
            if (!html) out.emptyPlainCount++;
          }
          const head = eq.querySelector('.eq-head');
          if (head) {
            const cs = getComputedStyle(head);
            const r = head.getBoundingClientRect();
            const rad = parseFloat(cs.borderRadius) || 0;
            out.heads.push({ radius: cs.borderRadius, wrap: cs.flexWrap,
                             w: Math.round(r.width), h: Math.round(r.height) });
            out.headTexts.push(head.textContent.trim().slice(0, 90));
            // 真正的"椭圆"= border-radius:999px（计算半径 ≈ 高度一半）；
            // 小圆角信息条允许多行换行，故以「半径 ≤16px 且 < 高度一半」为准。
            if (rad > 16 || rad >= Math.max(16, r.height / 2)) {
              out.ellipseHeads.push({ w: Math.round(r.width), h: Math.round(r.height), radius: rad });
            }
          }
        }
        out.katexErrorCount = document.querySelectorAll('.katex-error').length;
        return out;
        }"""
    )

    print("\n=== 方程渲染检查 ===")
    print("  方程卡数量:", res["eqCount"])
    print("  eq-kind 标签:", json.dumps(res["eqKinds"], ensure_ascii=False))
    print("  公式格:", json.dumps(res["texCells"], ensure_ascii=False))
    print("  批注文本:", json.dumps(res["notes"], ensure_ascii=False))
    print("  plain 块:", json.dumps(res["plains"], ensure_ascii=False))
    print("  头标样式:", json.dumps(res["heads"], ensure_ascii=False))
    print("  头标文本:", json.dumps(res["headTexts"], ensure_ascii=False))

    check("无裸 $ 源码泄漏", res["rawDollarLeak"] == 0,
          f"泄漏 {res['rawDollarLeak']} 处 {res['dollarSamples']}")
    check("无 KaTeX 错误", res["katexErrorCount"] == 0, f"错误 {res['katexErrorCount']} 个")
    check("公式格均已渲染", len(res["texCells"]) > 0 and
          all(t["hasKatex"] or t["text"] for t in res["texCells"]),
          f"共 {len(res['texCells'])} 格")
    check("批注仍存在", len(res["notes"]) >= 2,
          f"批注 {len(res['notes'])} 条: {res['notes']}")
    check("无空壳 plain", res["emptyPlainCount"] == 0, f"空壳 {res['emptyPlainCount']} 个")
    check("头标不变椭圆", len(res["ellipseHeads"]) == 0, f"椭圆 {res['ellipseHeads']}")
    check("头标文本不含裸 $", all("$" not in t for t in res["headTexts"]),
          json.dumps(res["headTexts"], ensure_ascii=False))

    algebra_labels = [k for k in res["eqKinds"] if k == "联立化简"]
    print("  联立化简标签数:", len(algebra_labels), "(源数据 2 个 algebra，其中 1 个为空)")
    check("空内容 algebra 不产生空壳标签", len(algebra_labels) == 1,
          f"实得 {len(algebra_labels)} 个（期望 1）")

    # ---------- 4. 白板检查 ----------
    wb = page.evaluate(
        """() => {
        const slots = Array.from(document.querySelectorAll('.wb-slot'));
        return { wbExists: !!document.querySelector('.whiteboard'),
                 slotCount: slots.length,
                 slotLabels: slots.map(s => s.textContent.trim()),
                 cols: Array.from(document.querySelectorAll('.wb-col-title')).map(c => c.textContent.trim()) };
        }"""
    )
    print("\n=== 白板检查 ===")
    print(" ", json.dumps(wb, ensure_ascii=False))
    check("白板存在", wb["wbExists"])
    check("白板槽位已生成（whiteboardTag 归一生效）", wb["slotCount"] >= 1,
          f"槽位 {wb['slotCount']} 个")

    # ---------- 5. 交互动图检查 ----------
    vis = page.evaluate(
        """async (exprText) => {
        const { getVisualTemplate } = await import('/src/visual/templates/registry.js');
        const { safeCompile, numDeriv, getCompileError } = await import('/src/visual/math-kernel.js');
        const tpl = getVisualTemplate('derivative_tangent');
        const canvas = document.createElement('canvas');
        canvas.width = 360; canvas.height = 260;
        document.body.appendChild(canvas);
        const pal = { c1:'#3A6B57', c2:'#C88A2B', c3:'#C0563F', crit:'#8C5E17',
                      ink2:'#555', axis:'#CCC', pine:'#3A6B57', aux:'#AAA' };
        const inst = tpl.create(canvas, { expr: exprText }, pal);
        inst.render(0);
        const ctx2 = canvas.getContext('2d');
        const data = ctx2.getImageData(0, 0, canvas.width, canvas.height).data;
        let nonBlank = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonBlank++;
        const fn = safeCompile(exprText, NaN, { defaultVar: 'x' });
        const k = numDeriv((x) => fn({ x }), 1);
        const err = getCompileError();
        const caption = inst.describe(1);
        canvas.remove();
        return { nonBlank, k, err, caption };
        }""",
        LATEX_EXPR,
    )

    print("\n=== 交互动图检查 ===")
    print(" ", json.dumps(vis, ensure_ascii=False))
    check("LaTeX 表达式编译无错误", vis["err"] == "", f'err="{vis["err"]}"')
    check("导数值有效", isinstance(vis["k"], (int, float)) and vis["k"] == vis["k"],
          f"f'(1)={vis['k']}")
    check("画布已绘制内容", vis["nonBlank"] > 500, f"非空像素 {vis['nonBlank']}")
    check("描述文本不含「不可导」", "不可导" not in vis["caption"], vis["caption"])

    print("\n=== 控制台错误 ===")
    print(" ", console_errors[:8] if console_errors else "（无）")
    check("无未捕获页面错误",
          not any(e.startswith("PAGEERROR") for e in console_errors),
          f"{len(console_errors)} 条控制台消息")

    page.screenshot(path="tests/_verify_ai_shape.png", full_page=True)
    browser.close()

print(f"\n=== 结果: {passed} 通过, {failed} 失败 ===")
sys.exit(1 if failed else 0)
