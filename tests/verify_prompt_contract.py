r"""
任务 6 浏览器端端到端验证（Playwright + headless Chrome，移动视口 390x844 / DSR 2.4）

验证「电子书选中 → 分析录入」的产物落到前端后：
  ① 推演页：临界检验卡三栏（检验项 / 判据推导 / 结论）都有内容
  ② 推演页：思维追问显示的是问题本身，页面里不出现 "undefined"
  ③ 推演页：方程头标 + 逐项批注正常
  ④ 白板：已点亮 N/M，N>0、M>0（不再是 0/0）
  ⑤ 动图：aiPerspective.visual 真的画出画布（非空白）
  ⑥ 旧契约产物（condition / probes 只有 a / 选项没有 correct）仍能正确渲染

先在项目根起静态服务：python -m http.server 8899
再运行：python tests/verify_prompt_contract.py
"""
import json
import re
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


def make_product(problem_id, legacy=False):
    """构造一份「电子书分析录入」的 AI 产物。
    legacy=True 时故意用旧契约的错键名，验证向后兼容。"""
    if legacy:
        critical_checks = [{"condition": "系统初动量是否为 0", "conclusion": "动量守恒成立"}]
        probes = [{"a": "为什么子弹能穿出木块？"}]
        opt_correct_missing = True
    else:
        critical_checks = [{
            "item": "系统初动量是否为 0",
            "derivation": "由 $m_0v_0 = mv + MV$ 两边同守恒量比较",
            "conclusion": "系统水平方向动量守恒",
        }]
        probes = [{"q": "为什么子弹能穿出木块？", "a": "因为子弹质量远小于木块，且碰撞为完全非弹性。"}]
        opt_correct_missing = False

    opt = {"key": "A", "text": "取子弹+木块为系统", "errorType": "审题失误",
           "correction": {"diagnosis": "没选对研究对象", "principle": "先定系统再看动量",
                          "action": "先划系统边界"}}
    if not opt_correct_missing:
        opt["correct"] = True
    opt2 = {"key": "B", "text": "只取木块为系统", "errorType": "知识盲区",
            "correction": {"diagnosis": "系统过小", "principle": "系统要对内力封闭",
                           "action": "检查内力"}}
    if not opt_correct_missing:
        opt2["correct"] = False

    return {
        "internalVerification": {"knowns": [], "processEquations": [], "criticalChecks": [],
                                 "dimensionCheck": "", "referenceConsistency": "", "finalAnswers": []},
        "schemaVersion": "1.1",
        "meta": {"id": problem_id, "subject": "physics", "title": "契约验证合成题",
                 "type": "calculation", "domain": "mechanics", "modules": ["动量"], "difficulty": 3},
        "problem": {
            "sentences": [{"id": "C1", "text": "光滑水平面上有一木块与子弹。"}],
            "subQuestions": [{"id": "Q1", "text": "求子弹穿出时的速度。"}],
            "options": [],
            "figure": None,
            "whiteboard": [
                {"column": "object", "label": "子弹+木块"},
                {"column": "geometry", "label": "共线接触"},
                {"column": "contact", "label": "子弹穿出木块"},
            ],
            "ocrText": "光滑水平面上有一木块与子弹。",
        },
        "calculation": {
            "sketch": {"viewBox": "0 0 440 220", "baseSvg": "", "layers": []},
            "audit": [{
                "step": "object",
                "questions": [{
                    "id": "A1", "kind": "single", "stem": "研究对象应取谁？",
                    "quote": "系统", "unlockLayers": [],
                    "options": [opt, opt2],
                    "whiteboardTag": {"column": "object", "label": "系统初动量"},
                    "unlockTags": [{"column": "geometry", "label": "共线接触"}],
                    "hint": "想清楚内力", "hintLabel": "给我一个提示",
                }],
            }],
            "pitfallSummary": [], "modules": [],
            "derivation": {
                "steps": [{
                    "title": "第1步 动量守恒",
                    "skeleton": "取系统为研究对象。",
                    "equations": [{
                        "kind": "law",
                        "header": {"object": "子弹+木块", "process": "穿出过程", "reference": "取 $x$ 方向为正"},
                        "terms": [
                            {"tex": "m_0 v_0", "note": "系统水平初动量"},
                            {"tex": "=", "note": ""},
                            {"tex": "m v + M V", "note": "子弹穿出时动量"},
                        ],
                    }],
                    "criticalChecks": critical_checks,
                    "probes": probes,
                    "result": "求得子弹末速度。",
                    "noteRefs": [],
                }],
                "aiPerspective": {
                    "title": "AI 巧妙视角",
                    "points": ["把系统选大一点，内力就被消掉了。"],
                    "visual": {
                        "type": "parametric",
                        "template": "derivative_tangent",
                        "params": {"expr": "\\frac{u-2}{e^{u+1}}"},
                        "slider": {"label": "切点", "min": -4, "max": 4, "step": 0.05, "initial": 1},
                        "play": {"autoplay": False, "duration": 6, "loop": True},
                        "captions": [],
                        "caption": "切线斜率随切点变化",
                        "fallbackText": "动图数据异常时的文字描述",
                    },
                },
            },
        },
        "reviewCards": [],
    }


def inject(page, product):
    page.evaluate(
        """async (jsonStr) => {
        const { db } = await import('/src/core/db.js');
        const { safeParsePhysicsJSON } = await import('/src/core/safe-json.js');
        const parsed = safeParsePhysicsJSON(jsonStr);
        if (!parsed.ok) { console.error('inject parse failed', parsed.error); return; }
        await db.put('problems', { id: parsed.data.meta.id, data: parsed.data, isDemo: false,
                                   createdAt: Date.now(), updatedAt: Date.now() });
        }""",
        json.dumps(product, ensure_ascii=False),
    )


PROBE_JS = """
() => {
  const bodyText = document.body.innerText;
  const crit = Array.from(document.querySelectorAll('.crit')).map(c => ({
    dt: Array.from(c.querySelectorAll('dt')).map(d => d.textContent.trim()),
    dd: Array.from(c.querySelectorAll('dd')).map(d => d.textContent.trim()),
  }));
  const probes = Array.from(document.querySelectorAll('.probe')).map(p => ({
    summary: (p.querySelector('summary')?.textContent || '').trim(),
    body: (p.querySelector('.fold-body')?.textContent || '').trim(),
  }));
  const heads = Array.from(document.querySelectorAll('.eq-head')).map(h => h.textContent.trim());
  const notes = Array.from(document.querySelectorAll('.eq-note')).map(n => n.textContent.trim()).filter(Boolean);
  const wbProgress = (document.querySelector('.wb-progress')?.textContent || '').trim();
  const wbSlots = Array.from(document.querySelectorAll('.wb-slot')).map(s => s.textContent.trim());
  // 动图画布：统计非背景像素
  const canvases = Array.from(document.querySelectorAll('.vis-stage canvas, canvas'));
  let maxInk = 0, canvasCount = 0;
  for (const cv of canvases) {
    canvasCount++;
    try {
      const ctx = cv.getContext('2d');
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 4) {
        // 背景 #FCFBF8 / 面板白 #FFFFFF，明显偏离即算有内容
        if (Math.abs(d[i]-252)>16 || Math.abs(d[i+1]-251)>16 || Math.abs(d[i+2]-248)>16) ink++;
      }
      if (ink > maxInk) maxInk = ink;
    } catch (e) { /* ignore */ }
  }
  return {
    bodyText, crit, probes, heads, notes, wbProgress, wbSlots,
    canvasCount, maxInk,
    undefinedCount: (bodyText.match(/undefined/g) || []).length,
    visCount: document.querySelectorAll('.vis').length,
    aiCardCount: document.querySelectorAll('.ai-card').length,
  };
}
"""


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
    page.wait_for_timeout(1000)

    # ================= 场景 A：新契约产物 =================
    print("=== A. 新契约产物渲染 ===")
    inject(page, make_product("contract-new"))
    page.goto(BASE + "#/learn/contract-new", wait_until="networkidle")
    page.wait_for_timeout(1500)
    page.evaluate("""() => {
        const btns = Array.from(document.querySelectorAll('.seg button'));
        const last = btns[btns.length - 1];
        if (last) last.click();
    }""")
    page.wait_for_timeout(900)
    a = page.evaluate(PROBE_JS)
    print("  ", json.dumps({k: v for k, v in a.items() if k != "bodyText"}, ensure_ascii=False)[:1400])

    check("推演页：临界检验卡存在", len(a["crit"]) >= 1, f"{len(a['crit'])} 张")
    if a["crit"]:
        dd = a["crit"][0]["dd"]
        check("临界检验卡「检验项」非空", len(dd) > 0 and bool(dd[0]), repr(dd[0] if dd else ""))
        check("临界检验卡「判据推导」非空", len(dd) > 1 and bool(dd[1]), repr(dd[1] if len(dd) > 1 else ""))
        check("临界检验卡「结论」非空", len(dd) > 2 and bool(dd[2]), repr(dd[2] if len(dd) > 2 else ""))
    check("推演页：思维追问存在", len(a["probes"]) >= 1, f"{len(a['probes'])} 个")
    if a["probes"]:
        check("思维追问显示的是问题正文", "为什么子弹能穿出木块" in a["probes"][0]["summary"],
              a["probes"][0]["summary"][:60])
        check("思维追问答案非空", bool(a["probes"][0]["body"]), a["probes"][0]["body"][:50])
    check("全页无 undefined 泄漏", a["undefinedCount"] == 0, f"{a['undefinedCount']} 处")
    check("方程头标存在", len(a["heads"]) >= 1, json.dumps(a["heads"], ensure_ascii=False)[:80])
    check("公式逐项批注存在", len(a["notes"]) >= 2, json.dumps(a["notes"], ensure_ascii=False)[:80])

    m = re.search(r"已点亮\s*(\d+)\s*/\s*(\d+)", a["wbProgress"])
    lit = int(m.group(1)) if m else 0
    total = int(m.group(2)) if m else 0
    check("白板：已点亮 N/M 可解析", m is not None, a["wbProgress"])
    check("白板：分子 > 0（不再是 0/N）", lit > 0, a["wbProgress"])
    check("白板：分母 > 0（不再是 N/0）", total > 0, a["wbProgress"])

    check("动图：AI 巧妙视角卡片存在", a["aiCardCount"] >= 1, f"{a['aiCardCount']} 个")
    check("动图：画布已挂载", a["canvasCount"] >= 1, f"{a['canvasCount']} 个 canvas")
    check("动图：画布有实际内容（非空白）", a["maxInk"] > 2000, f"最大非背景像素 {a['maxInk']}")

    # ================= 场景 B：旧契约产物（向后兼容） =================
    print("\n=== B. 旧契约产物渲染（向后兼容） ===")
    inject(page, make_product("contract-legacy", legacy=True))
    page.goto(BASE + "#/learn/contract-legacy", wait_until="networkidle")
    page.wait_for_timeout(1500)
    page.evaluate("""() => {
        const btns = Array.from(document.querySelectorAll('.seg button'));
        const last = btns[btns.length - 1];
        if (last) last.click();
    }""")
    page.wait_for_timeout(900)
    b = page.evaluate(PROBE_JS)
    print("  ", json.dumps({k: v for k, v in b.items() if k != "bodyText"}, ensure_ascii=False)[:1200])

    check("旧产物：临界检验卡仍能渲染", len(b["crit"]) >= 1, f"{len(b['crit'])} 张")
    if b["crit"]:
        dd = b["crit"][0]["dd"]
        check("旧产物：condition 被识别为「检验项」", bool(dd[0] if dd else ""),
              repr(dd[0] if dd else ""))
        check("旧产物：结论仍在", bool(dd[2] if len(dd) > 2 else ""), repr(dd[2] if len(dd) > 2 else ""))
    check("旧产物：思维追问不出现 undefined", b["undefinedCount"] == 0, f"{b['undefinedCount']} 处")
    if b["probes"]:
        check("旧产物：追问题干被迁移到 q", "为什么子弹能穿出木块" in b["probes"][0]["summary"],
              b["probes"][0]["summary"][:60])

    # ================= 场景 C：审题选项 correct 判定 =================
    print("\n=== C. 审题选项判定（correct 字段是否送达前端）===")
    # 回到新契约产物：它的选项带 correct:true
    page.goto(BASE + "#/learn/contract-new", wait_until="networkidle")
    page.wait_for_timeout(1500)
    page.evaluate("""() => {
        const tabs = Array.from(document.querySelectorAll('.audit-5tabs .audit-tab, .audit-5tabs button'));
        const t = tabs.find(x => (x.textContent||'').includes('查物体')) || tabs[1] || tabs[0];
        if (t) t.click();
    }""")
    page.wait_for_timeout(700)
    c0 = page.evaluate(
        """() => {
        const opts = Array.from(document.querySelectorAll('.q-opts .q-opt'));
        return {
          count: opts.length,
          texts: opts.map(o => o.textContent.trim().slice(0, 40)),
          rightBefore: opts.filter(o => o.classList.contains('is-right')).length,
        };
        }"""
    )
    print("  ", json.dumps(c0, ensure_ascii=False))
    check("审题选项渲染出 2 个", c0["count"] >= 2, f"{c0['count']} 个")
    check("作答前没有 is-right（未答题不算对）", c0["rightBefore"] == 0, f"{c0['rightBefore']} 个")

    # 点「正确项」（契约里 correct:true 的是 A）
    page.evaluate("""() => {
        const opts = Array.from(document.querySelectorAll('.q-opts .q-opt'));
        if (opts[0]) opts[0].click();
    }""")
    page.wait_for_timeout(800)
    c1 = page.evaluate(
        """() => {
        const opts = Array.from(document.querySelectorAll('.q-opts .q-opt'));
        return {
          rightAfter: opts.filter(o => o.classList.contains('is-right')).length,
          solved: document.querySelectorAll('.q-card.is-solved').length,
          wb: (document.querySelector('.wb-progress')?.textContent || '').trim(),
        };
        }"""
    )
    print("  ", json.dumps(c1, ensure_ascii=False))
    check("点正确项后该选项被标记 is-right", c1["rightAfter"] >= 1, f"{c1['rightAfter']} 个")
    check("答对后白板被点亮（分子增加）",
          c1["wb"] != a["wbProgress"], f"{a['wbProgress']} → {c1['wb']}")

    print("\n=== 控制台错误 ===")
    print(" ", console_errors[:8] if console_errors else "（无）")
    check("无未捕获页面错误", not any(e.startswith("PAGEERROR") for e in console_errors),
          f"{len(console_errors)} 条控制台消息")

    print(f"\n=== 结果: {passed} 通过, {failed} 失败 ===")
    browser.close()
    raise SystemExit(1 if failed else 0)
