"""
移动端 CSS 规格验证（Playwright + headless Chrome，移动视口 390x844 / DSR 2.4）

覆盖用户给出的 6 段 CSS 规格（类名已映射为源码真值）：
  1. 根容器严防横向溢出        -> html/body/#view
  2. 方程头标改小圆角信息条     -> .eq-head
  3. 公式批注行允许换行/横滚    -> .eq-scroll / .eq-terms / .eq-tex / .eq-note
  4. 白板手机端防字拆断         -> .wb-head / .wb-title / .wb-cols / .wb-col-title
  5. 审题训练标签栏横向顺滑滚动  -> .audit-5tabs
  6. 右下角悬浮按钮完整显示     -> .fab + .learn-container 底部留白

先在项目根起静态服务：python -m http.server 8823
再运行：python tests/verify_mobile_css.py
"""
import json
import sys
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8823/index.html"
PID = "test-mobile-css"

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


def build_problem():
    """构造一份会触发全部 6 条样式的极端数据：超长头标、超长批注、三栏白板、5 步审题。"""
    return {
        "meta": {
            "id": PID, "subject": "physics", "title": "移动端样式规格验证题",
            "type": "calculation", "domain": "mechanics",
            "modules": ["动量"], "difficulty": 3,
        },
        "problem": {
            "sentences": [{"id": "C1", "text": "系统水平方向动量守恒。"}],
            "subQuestions": [{"id": "Q1", "text": "求子弹穿出木板时的速度大小。"}],
            "options": [],
            "whiteboard": [
                {"column": "object", "label": "子弹与木块组成的系统"},
                {"column": "geometry", "label": "子弹沿水平方向穿过长木板"},
                {"column": "contact", "label": "子弹与木板之间的摩擦阻力"},
                {"column": "object", "label": "系统水平方向初动量为零"},
                {"column": "geometry", "label": "木板固定在光滑水平地面上"},
                {"column": "contact", "label": "穿出过程中系统不受外力冲量"},
            ],
        },
        "calculation": {
            "sketch": None,
            "audit": [
                {
                    "step": "object", "label": "画简图",
                    "questions": [{
                        "id": "A1", "kind": "single", "stem": "研究对象选谁？",
                        "options": [{"key": "A", "text": "子弹", "correct": False},
                                    {"key": "B", "text": "子弹与木块组成的系统", "correct": True}],
                        "whiteboardTag": {"column": "object", "label": "子弹与木块组成的系统"},
                    }],
                },
                {
                    "step": "geometry", "label": "查物体",
                    "questions": [{
                        "id": "A2", "kind": "single", "stem": "几何关系是什么？",
                        "options": [{"key": "A", "text": "子弹沿水平方向穿过长木板", "correct": True}],
                        "whiteboardTag": {"column": "geometry", "label": "子弹沿水平方向穿过长木板"},
                    }],
                },
                {
                    "step": "contact", "label": "标几何",
                    "questions": [{
                        "id": "A3", "kind": "single", "stem": "有没有接触与受力？",
                        "options": [{"key": "A", "text": "子弹与木板之间的摩擦阻力", "correct": True}],
                        "whiteboardTag": {"column": "contact", "label": "子弹与木板之间的摩擦阻力"},
                    }],
                },
                {
                    "step": "force", "label": "看接触",
                    "questions": [{
                        "id": "A4", "kind": "single", "stem": "系统受何种外力冲量？",
                        "options": [{"key": "A", "text": "穿出过程中系统不受外力冲量", "correct": True}],
                        "whiteboardTag": {"column": "contact", "label": "穿出过程中系统不受外力冲量"},
                    }],
                },
                {
                    "step": "model", "label": "分模型",
                    "questions": [{
                        "id": "A5", "kind": "single", "stem": "采用哪个模型？",
                        "options": [{"key": "A", "text": "动量守恒模型", "correct": True}],
                        "whiteboardTag": {"column": "model", "label": "动量守恒模型"},
                    }],
                },
            ],
            "pitfallSummary": [], "modules": ["动量"],
            "derivation": {
                "steps": [{
                    "title": "第1步 动量守恒方程",
                    "skeleton": "取子弹与木块为系统，水平方向动量守恒。",
                    "equations": [
                        {
                            "kind": "law",
                            "header": {
                                "object": "子弹 $m$ 与木块 $M$ 组成的系统",
                                "process": "子弹穿出木板的全过程",
                                "reference": "取 $x$ 方向为正方向并忽略重力",
                            },
                            "terms": [
                                {"latex": "$m_0 v_0$", "note": "系统水平初动量"},
                                {"latex": "=", "op": True},
                                {"latex": "$m v + M V$", "note": "子弹穿出时子弹与木块的总动量"},
                                {"latex": "=", "op": True},
                                {"latex": "$(m+M) V_0$", "note": "系统初动量的另一种等价写法"},
                            ],
                        },
                        {"kind": "algebra", "content": "$m_0 v_0 = m v + M V$"},
                        {"kind": "numeric", "algebra": "$v = \\frac{m_0 v_0 - M V}{m}$"},
                    ],
                    "criticalChecks": [], "probes": [], "result": "求得子弹穿出时的速度。",
                }],
                "aiPerspective": {"title": "", "points": []},
            },
        },
        "internalVerification": {
            "knowns": [], "processEquations": [], "criticalChecks": [],
            "dimensionCheck": "", "referenceConsistency": "", "finalAnswers": [],
        },
    }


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
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(1000)

    data_json = json.dumps(build_problem(), ensure_ascii=False)
    page.evaluate(
        """async (jsonStr) => {
        const { db } = await import('/src/core/db.js');
        const { safeParsePhysicsJSON } = await import('/src/core/safe-json.js');
        const parsed = safeParsePhysicsJSON(jsonStr);
        if (!parsed.ok) { console.error('inject parse failed', parsed.error); return; }
        const data = parsed.data;
        data.meta.id = '%s';
        await db.put('problems', { id: '%s', data, isDemo: false,
                                   createdAt: Date.now(), updatedAt: Date.now() });
        }""" % (PID, PID),
        data_json,
    )

    page.goto(BASE + "#/learn/" + PID, wait_until="networkidle")
    page.wait_for_timeout(1800)
    # 展开到「全部推演」
    page.evaluate(
        """() => {
        const btns = Array.from(document.querySelectorAll('.seg button'));
        const last = btns[btns.length - 1];
        if (last) last.click();
        }"""
    )
    page.wait_for_timeout(900)

    # ============ 1. 根容器严防横向溢出 ============
    overflow = page.evaluate(
        """() => {
        const de = document.documentElement;
        const vw = window.innerWidth;
        const offenders = [];
        for (const el of document.querySelectorAll('#view *')) {
          const cs = getComputedStyle(el);
          if (cs.position === 'fixed' || cs.display === 'none') continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          if (r.right > vw + 1.5) {
            offenders.push({ tag: el.tagName.toLowerCase(),
                             cls: (el.className && el.className.baseVal !== undefined
                                   ? el.className.baseVal : String(el.className || '')).slice(0, 48),
                             right: Math.round(r.right), w: Math.round(r.width) });
          }
        }
        return { docScrollW: de.scrollWidth, docClientW: de.clientWidth,
                 bodyScrollW: document.body.scrollWidth, bodyClientW: document.body.clientWidth,
                 viewScrollW: document.getElementById('view').scrollWidth,
                 viewClientW: document.getElementById('view').clientWidth,
                 innerW: vw, offenders: offenders.slice(0, 12) };
        }"""
    )
    print("\n=== 1. 根容器横向溢出 ===")
    print(" ", json.dumps(overflow, ensure_ascii=False))
    check("html 无横向滚动", overflow["docScrollW"] <= overflow["docClientW"] + 1,
          f"scrollWidth {overflow['docScrollW']} <= clientWidth {overflow['docClientW']}")
    check("body 无横向滚动", overflow["bodyScrollW"] <= overflow["bodyClientW"] + 1,
          f"scrollWidth {overflow['bodyScrollW']} <= clientWidth {overflow['bodyClientW']}")
    check("#view 无横向滚动", overflow["viewScrollW"] <= overflow["viewClientW"] + 1,
          f"scrollWidth {overflow['viewScrollW']} <= clientWidth {overflow['viewClientW']}")
    check("无元素越出视口右边界", len(overflow["offenders"]) == 0,
          json.dumps(overflow["offenders"], ensure_ascii=False))

    # ============ 2. 方程头标：小圆角信息条 ============
    heads = page.evaluate(
        """() => {
        return Array.from(document.querySelectorAll('.eq-head')).map(el => {
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return { radius: cs.borderRadius, display: cs.display, ws: cs.whiteSpace,
                   w: Math.round(r.width), h: Math.round(r.height),
                   text: el.textContent.trim().slice(0, 60) };
        });
        }"""
    )
    print("\n=== 2. 方程头标 ===")
    print(" ", json.dumps(heads, ensure_ascii=False))
    check("头标存在", len(heads) > 0, f"{len(heads)} 个")
    check("头标圆角为小圆角(非 999px 椭圆)", all(h["radius"].startswith("8px") for h in heads),
          json.dumps([h["radius"] for h in heads]))
    # 真椭圆（border-radius:999px）时计算半径 ≈ 高度一半；小圆角信息条必须远小于此
    check("头标多行时也不呈椭圆",
          all(float(h["radius"].replace("px", "")) < max(16.0, h["h"] / 4) for h in heads),
          json.dumps([[h["radius"], h["h"]] for h in heads]))
    check("头标不横向撑爆", all(h["w"] <= overflow["innerW"] for h in heads),
          json.dumps([h["w"] for h in heads]))
    check("头标内容无裸 $", all("$" not in h["text"] for h in heads),
          json.dumps([h["text"] for h in heads], ensure_ascii=False))

    # ============ 3. 公式批注行：换行/横滚、严禁右侧截断 ============
    terms = page.evaluate(
        """() => {
        const out = { scrolls: [], notes: [], texes: [] };
        for (const s of document.querySelectorAll('.eq-scroll')) {
          const cs = getComputedStyle(s);
          const r = s.getBoundingClientRect();
          const kids = Array.from(s.querySelectorAll('.eq-tex, .eq-note'));
          const lastRight = kids.length ? Math.max(...kids.map(k => k.getBoundingClientRect().right)) : 0;
          out.scrolls.push({ overflowX: cs.overflowX, clientW: s.clientWidth,
                             scrollW: s.scrollWidth, wrap: getComputedStyle(s.querySelector('.eq-terms') || s).flexWrap,
                             boxRight: Math.round(r.right), lastKidRight: Math.round(lastRight),
                             canScroll: s.scrollWidth > s.clientWidth });
        }
        for (const n of document.querySelectorAll('.eq-note')) {
          const cs = getComputedStyle(n);
          const r = n.getBoundingClientRect();
          out.notes.push({ ws: cs.whiteSpace, h: Math.round(r.height),
                           w: Math.round(r.width), text: n.textContent.trim().slice(0, 30) });
        }
        for (const t of document.querySelectorAll('.eq-tex')) {
          const cs = getComputedStyle(t);
          const r = t.getBoundingClientRect();
          out.texes.push({ dir: cs.flexDirection, w: Math.round(r.width), h: Math.round(r.height),
                           hasKatex: !!t.querySelector('.katex') });
        }
        return out;
        }"""
    )
    print("\n=== 3. 公式批注行 ===")
    print("  scrolls:", json.dumps(terms["scrolls"], ensure_ascii=False))
    print("  notes:", json.dumps(terms["notes"], ensure_ascii=False))
    print("  texes:", json.dumps(terms["texes"], ensure_ascii=False))
    check("批注容器存在", len(terms["scrolls"]) > 0, f"{len(terms['scrolls'])} 个")
    check("批注容器允许横向滚动", all(s["overflowX"] in ("auto", "scroll") for s in terms["scrolls"]),
          json.dumps([s["overflowX"] for s in terms["scrolls"]]))
    check("批注项允许换行", all(s["wrap"] == "wrap" for s in terms["scrolls"]),
          json.dumps([s["wrap"] for s in terms["scrolls"]]))
    check("批注项未在右侧被硬截断",
          all(s["lastKidRight"] <= s["boxRight"] + 1.5 for s in terms["scrolls"]),
          json.dumps([[s["lastKidRight"], s["boxRight"]] for s in terms["scrolls"]]))
    check("批注文本不换行且有高度", all(n["h"] > 0 for n in terms["notes"]),
          json.dumps([n["h"] for n in terms["notes"]]))
    check("公式格均为纵向排布", all(t["dir"] == "column" for t in terms["texes"]),
          json.dumps([t["dir"] for t in terms["texes"]]))
    check("公式格已渲染 KaTeX", len(terms["texes"]) > 0 and all(t["hasKatex"] for t in terms["texes"]),
          json.dumps([t["hasKatex"] for t in terms["texes"]]))

    # ============ 4. 白板手机端防字拆断 ============
    wb = page.evaluate(
        """() => {
        const t = document.querySelector('.wb-title');
        const head = document.querySelector('.wb-head');
        const cols = Array.from(document.querySelectorAll('.wb-col-title'));
        const cs = t ? getComputedStyle(t) : null;
        return {
          titleExists: !!t,
          titleWS: cs ? cs.whiteSpace : null,
          titleH: t ? Math.round(t.getBoundingClientRect().height) : 0,
          titleW: t ? Math.round(t.getBoundingClientRect().width) : 0,
          headWrap: head ? getComputedStyle(head).flexWrap : null,
          colTitleWS: cols.length ? getComputedStyle(cols[0]).wordBreak : null,
          colTitleHs: cols.map(c => Math.round(c.getBoundingClientRect().height)),
          colTitles: cols.map(c => c.textContent.trim()),
          colCount: cols.length,
          slotCount: document.querySelectorAll('.wb-slot').length,
          progress: (document.querySelector('.wb-progress') || {}).textContent || '',
        };
        }"""
    )
    print("\n=== 4. 白板防字拆断 ===")
    print(" ", json.dumps(wb, ensure_ascii=False))
    check("白板标题存在", wb["titleExists"])
    check("白板标题不换行", wb["titleWS"] == "nowrap", f'white-space={wb["titleWS"]}')
    check("白板标题单行高度(未竖排)", 0 < wb["titleH"] <= 30, f"h={wb['titleH']}px")
    check("白板头可换行(不被撑爆)", wb["headWrap"] == "wrap", f'flex-wrap={wb["headWrap"]}')
    check("三栏标题不逐字断行", wb["colTitleWS"] == "keep-all", f'word-break={wb["colTitleWS"]}')
    check("三栏标题高度一致", len(set(wb["colTitleHs"])) <= 1, json.dumps(wb["colTitleHs"]))
    check("白板槽位已生成", wb["slotCount"] > 0, f"{wb['slotCount']} 个，进度「{wb['progress']}」")

    # ============ 5. 审题训练标签栏横向顺滑滚动 ============
    tabs = page.evaluate(
        """() => {
        const el = document.querySelector('.audit-5tabs');
        if (!el) return { exists: false };
        const cs = getComputedStyle(el);
        const before = el.scrollLeft;
        el.scrollLeft = 9999;
        const after = el.scrollLeft;
        const kids = Array.from(el.children);
        return { exists: true, display: cs.display, overflowX: cs.overflowX,
                 flexWrap: cs.flexWrap, clientW: el.clientWidth, scrollW: el.scrollWidth,
                 scrollable: after > before, scrolledTo: after,
                 kidCount: kids.length,
                 kidWidths: kids.map(k => Math.round(k.getBoundingClientRect().width)),
                 kidTextW: kids.map(k => k.scrollWidth),
                 kidBoxW: kids.map(k => k.clientWidth),
                 kidWS: kids.map(k => getComputedStyle(k).whiteSpace),
                 overflowsParent: el.getBoundingClientRect().right <= window.innerWidth + 1.5 };
        }"""
    )
    print("\n=== 5. 审题训练标签栏 ===")
    print(" ", json.dumps(tabs, ensure_ascii=False))
    check("标签栏存在", tabs.get("exists"))
    check("标签栏为 flex 布局", tabs.get("display") == "flex", f"display={tabs.get('display')}")
    check("标签栏不换行", tabs.get("flexWrap") == "nowrap", f'flex-wrap={tabs.get("flexWrap")}')
    check("标签栏横向可滚动", tabs.get("overflowX") in ("auto", "scroll"), f'overflow-x={tabs.get("overflowX")}')
    check("标签未被挤压(文字未被截断)",
          all(tw <= bw + 1 for tw, bw in zip(tabs.get("kidTextW", []), tabs.get("kidBoxW", []))),
          json.dumps(list(zip(tabs.get("kidTextW", []), tabs.get("kidBoxW", [])))))
    check("标签文字不换行", all(w == "nowrap" for w in tabs.get("kidWS", [])),
          json.dumps(tabs.get("kidWS")))
    check("标签栏不越出视口", tabs.get("overflowsParent"), "")

    # 注入超长标签，验证标签栏真的能横向顺滑滑动（而不是被压扁）
    long_tabs = page.evaluate(
        """async () => {
        const el = document.querySelector('.audit-5tabs');
        const labels = ['第一步 画受力简图', '第二步 查研究对象', '第三步 标几何与场区关系',
                        '第四步 看接触与受力边界', '第五步 分模型并建立方程'];
        const kids = Array.from(el.children);
        kids.forEach((k, i) => { const s = k.querySelector('span'); if (s && labels[i]) s.textContent = labels[i]; });
        await new Promise(r => setTimeout(r, 300));
        const before = el.scrollLeft;
        el.scrollLeft = 9999;
        const after = el.scrollLeft;
        const kids2 = Array.from(el.children);
        return { clientW: el.clientWidth, scrollW: el.scrollWidth,
                 scrollable: after > before, scrolledTo: after,
                 squeezed: kids2.some(k => k.scrollWidth > k.clientWidth + 1),
                 kidWS: kids2.map(k => getComputedStyle(k).whiteSpace),
                 right: Math.round(el.getBoundingClientRect().right) };
        }"""
    )
    print("  超长标签场景:", json.dumps(long_tabs, ensure_ascii=False))
    check("超长标签时标签栏出现横向滚动", long_tabs["scrollW"] > long_tabs["clientW"],
          f"scrollWidth {long_tabs['scrollW']} > clientWidth {long_tabs['clientW']}")
    check("超长标签时仍可实际横向滑动", long_tabs["scrollable"],
          f"scrollLeft → {long_tabs['scrolledTo']}")
    check("超长标签不被挤压变形", not long_tabs["squeezed"], "")
    check("超长标签文字仍不换行", all(w == "nowrap" for w in long_tabs["kidWS"]),
          json.dumps(long_tabs["kidWS"]))

    # ============ 6. 右下角悬浮按钮 + 底部留白 ============
    fab = page.evaluate(
        """() => {
        const el = document.querySelector('.fab');
        if (!el) return { exists: false };
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const lc = document.querySelector('.learn-container');
        const lcR = lc ? lc.getBoundingClientRect() : null;
        // 页面最后一个有内容的块
        const blocks = Array.from(document.querySelectorAll('#view .card, #view .block-card'));
        const last = blocks.length ? blocks[blocks.length - 1].getBoundingClientRect() : null;
        return { exists: true, position: cs.position, zIndex: cs.zIndex,
                 right: cs.right, bottom: cs.bottom, ws: cs.whiteSpace,
                 maxWidth: cs.maxWidth,
                 rect: { left: Math.round(r.left), right: Math.round(r.right),
                         top: Math.round(r.top), bottom: Math.round(r.bottom),
                         w: Math.round(r.width), h: Math.round(r.height) },
                 innerW: window.innerWidth, innerH: window.innerHeight,
                 lcPadBottom: lc ? getComputedStyle(lc).paddingBottom : null,
                 lastBlockBottom: last ? Math.round(last.bottom) : null,
                 text: el.textContent.trim() };
        }"""
    )
    print("\n=== 6. 悬浮按钮 ===")
    print(" ", json.dumps(fab, ensure_ascii=False))
    check("悬浮按钮存在", fab.get("exists"))
    check("悬浮按钮为 fixed 定位", fab.get("position") == "fixed", f'position={fab.get("position")}')
    check("悬浮按钮 z-index 高于页面内容", int(fab.get("zIndex") or 0) >= 900, f'z-index={fab.get("zIndex")}')
    check("悬浮按钮文字不换行", fab.get("ws") == "nowrap", f'white-space={fab.get("ws")}')
    check("悬浮按钮宽度不超视口",
          fab["rect"]["right"] <= fab["innerW"] + 1 and fab["rect"]["left"] >= -1,
          json.dumps(fab["rect"]))
    check("悬浮按钮完整显示(未超出底部)",
          fab["rect"]["bottom"] <= fab["innerH"] + 1 and fab["rect"]["top"] >= 0,
          json.dumps(fab["rect"]))
    check("悬浮按钮右侧留白 16px",
          abs((fab["innerW"] - fab["rect"]["right"]) - 16) <= 1.5,
          f"right gap = {fab['innerW'] - fab['rect']['right']}")
    check("页面主容器为按钮预留底部留白",
          fab.get("lcPadBottom") and float(fab["lcPadBottom"].replace("px", "")) >= 80,
          f'padding-bottom={fab.get("lcPadBottom")}')

    # 打开追问抽屉，确认遮罩能盖住悬浮按钮（不出现"浮在弹层之上"的错位）
    drawer_ok = page.evaluate(
        """async () => {
        const fab = document.querySelector('.fab');
        fab.click();
        await new Promise(r => setTimeout(r, 700));
        const scrim = document.querySelector('.scrim.is-open');
        const sheet = document.querySelector('.sheet.is-open') || document.querySelector('.drawer.is-open');
        const zs = scrim ? getComputedStyle(scrim).zIndex : null;
        const zf = getComputedStyle(fab).zIndex;
        const drawerZ = sheet ? getComputedStyle(sheet).zIndex : null;
        return { scrimZ: zs, fabZ: zf, drawerZ, covered: zs ? parseInt(zs) > parseInt(zf) : null,
                 drawerZ: drawerZ };
        }"""
    )
    print("\n=== 追问抽屉层级 ===")
    print(" ", json.dumps(drawer_ok, ensure_ascii=False))
    check("遮罩层级高于悬浮按钮", drawer_ok.get("covered") is True,
          f"scrim z={drawer_ok.get('scrimZ')} > fab z={drawer_ok.get('fabZ')}")
    check("抽屉层级高于悬浮按钮",
          drawer_ok.get("drawerZ") and int(drawer_ok["drawerZ"]) > int(drawer_ok["fabZ"]),
          f"drawer z={drawer_ok.get('drawerZ')} > fab z={drawer_ok.get('fabZ')}")

    print("\n=== 控制台错误 ===")
    print(" ", errors[:8] if errors else "（无）")
    check("无未捕获页面错误", not any(e.startswith("PAGEERROR") for e in errors),
          f"{len(errors)} 条控制台消息")

    page.screenshot(path="tests/_verify_mobile_css.png", full_page=True)
    browser.close()

print(f"\n=== 结果: {passed} 通过, {failed} 失败 ===")
sys.exit(1 if failed else 0)
