r"""
任务 5 浏览器端到端验证（Playwright + headless Chrome，移动视口 390x844 / DSR 2.4）

覆盖：
  - 求值器自动识别真实自变量（x / u / t）
  - e^(...) / \mathrm{e}^(...) → exp、ln → log、^ → **、隐式乘号
  - 绘制前采样过滤无效点 + 坐标轴 auto-scale
  - 中心差分切线斜率
  - 不再误判「不可导」（区分「不在定义域内」与「确实不可导」）

先在项目根起静态服务：python -m http.server 8823
再运行：python tests/verify_visual_auto.py
"""
import json
import sys
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8823/index.html"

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


# LaTeX 目标用例：g(u) = (u-2)/e^(u+1)
LATEX_G = "\\frac{u-2}{e^{u+1}}"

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
    page.wait_for_timeout(900)

    # ---------- 1. 求值器：归一 + 自变量识别 + 求值 ----------
    res = page.evaluate(
        """async (latexG) => {
        const { normalizeEvalExpr } = await import('/src/core/latex-to-plain.js');
        const { findFreeVars } = await import('/src/core/expr.js');
        const { safeCompile, numDerivCentral, autoScaleBounds, sampleCurve, getCompileError } =
          await import('/src/visual/math-kernel.js');

        const norm = {
          latex: normalizeEvalExpr(latexG),
          mathrm: normalizeEvalExpr('\\\\mathrm{e}^{u+1}'),
          caret: normalizeEvalExpr('x^2'),
          starStar: normalizeEvalExpr('x**2'),
          implicitXe: normalizeEvalExpr('xe^x'),
          twoX: normalizeEvalExpr('2x'),
          ln: normalizeEvalExpr('ln(x+1)'),
        };
        const vars = {
          latex: findFreeVars(norm.latex),
          t: findFreeVars('sin(t)*t'),
          x: findFreeVars('0.25*x^3'),
        };

        const f = safeCompile(latexG, NaN, { defaultVar: 'x' });
        const ft = safeCompile('sin(t)*t', NaN, { defaultVar: 'x' });
        const fimp = safeCompile('xe^x', NaN, { defaultVar: 'x' });
        const flin = safeCompile('ln(x+1)', NaN, { defaultVar: 'x' });

        const sc = autoScaleBounds((x) => f(x), -4, 4);
        return {
          norm, vars,
          varName: f.varName,
          f1: f(1),
          f0: f(0),
          d1: numDerivCentral((x) => f(x), 1),
          tVarName: ft.varName,
          tVal: ft(1),
          impVal: fimp(2),
          lnVal: flin(1),
          compileErr: getCompileError(),
          scale: sc ? { ymin: sc.ymin, ymax: sc.ymax, fullYmin: sc.fullYmin,
                        fullYmax: sc.fullYmax, invalid: sc.invalid, pts: sc.points.length } : null,
        };
        }""",
        LATEX_G,
    )

    print("\n=== 1. 求值器归一 ===")
    print(" ", json.dumps(res["norm"], ensure_ascii=False))
    print("  vars:", json.dumps(res["vars"], ensure_ascii=False))
    check("LaTeX \\frac 归一为 exp 形式", res["norm"]["latex"] == "(u-2)/(exp(u+1))",
          res["norm"]["latex"])
    check("\\mathrm{e}^ → exp(...)", res["norm"]["mathrm"] == "exp(u+1)", res["norm"]["mathrm"])
    check("^ → **", res["norm"]["caret"] == "x**2", res["norm"]["caret"])
    check("** 保持不变", res["norm"]["starStar"] == "x**2", res["norm"]["starStar"])
    check("xe^x → x*e**x（隐式乘号补全）", res["norm"]["implicitXe"] == "x*e**x",
          res["norm"]["implicitXe"])
    check("ln 保持函数名", res["norm"]["ln"] == "ln(x+1)", res["norm"]["ln"])

    print("\n=== 2. 自动识别真实自变量 ===")
    check("u 被识别为自变量", res["varName"] == "u", f"varName={res['varName']}")
    check("t 被识别为自变量", res["tVarName"] == "t", f"varName={res['tVarName']}")
    check("u 的自由变量集合正确", res["vars"]["latex"] == ["u"], json.dumps(res["vars"]["latex"]))
    check("t 的自由变量集合正确", res["vars"]["t"] == ["t"], json.dumps(res["vars"]["t"]))

    print("\n=== 3. 求值与中心差分 ===")
    check("无编译错误", res["compileErr"] == "", f'err="{res["compileErr"]}"')
    check("g(1) = (1-2)/e^2", abs(res["f1"] - (-0.1353352832366127)) < 1e-9, f'f(1)={res["f1"]}')
    check("g(0) = -2/e（非恒定曲线）", abs(res["f0"] - (-0.7357588823428847)) < 1e-9, f'f(0)={res["f0"]}')
    check("g'(1) = 2/e^2（中心差分）", abs(res["d1"] - 2 / 2.718281828459045 ** 2) < 1e-6,
          f"f'(1)={res['d1']}")
    check("xe^x 求值正确", abs(res["impVal"] - 2 * 2.718281828459045 ** 2) < 1e-9,
          f'f(2)={res["impVal"]}')
    check("ln(x+1) = Math.log(2)", abs(res["lnVal"] - 0.6931471805599453) < 1e-12,
          f'f(1)={res["lnVal"]}')

    print("\n=== 4. auto-scale ===")
    print(" ", json.dumps(res["scale"], ensure_ascii=False))
    sc = res["scale"]
    check("auto-scale 有结果", sc is not None)
    check("有效采样点 > 300", sc["pts"] > 300, f'points={sc["pts"]}')
    check("纵轴远离渐近线爆炸值", sc["ymin"] > sc["fullYmin"] / 5,
          f'ymin={sc["ymin"]:.3f} 真实={sc["fullYmin"]:.3f}')
    check("纵轴跨过 0", sc["ymin"] < 0 < sc["ymax"], f'[{sc["ymin"]:.3f}, {sc["ymax"]:.3f}]')
    check("可见段高度适中（切线可见）", (sc["ymax"] - sc["ymin"]) < 20,
          f'span={sc["ymax"] - sc["ymin"]:.3f}')

    # ---------- 5. 模板实画：曲线 + 切线真的画出来了 ----------
    tpl = page.evaluate(
        """async (latexG) => {
        const { getVisualTemplate } = await import('/src/visual/templates/registry.js');
        const tpl = getVisualTemplate('derivative_tangent');
        const canvas = document.createElement('canvas');
        canvas.width = 360; canvas.height = 280;
        document.body.appendChild(canvas);
        const { getDomainPalette } = await import('/src/visual/templates/kit.js');
        const pal = getDomainPalette('math_func');
        const sliderCfg = { label:'x', min:-4, max:4, step:0.05, initial:1 };
        const inst = tpl.create(canvas, { expr: latexG }, pal, sliderCfg);
        inst.render(1);
        const ctx2 = canvas.getContext('2d');
        const data = ctx2.getImageData(0, 0, canvas.width, canvas.height).data;
        let nonBlank = 0;
        // 统计「非轴非背景」像素：曲线用的是 c1 色相
        let curvePx = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i+3] > 0) nonBlank++;
          const r = data[i], g = data[i+1], b = data[i+2];
          if (data[i+3] > 40 && g > r && g > b && r < 120) curvePx++;  // 绿色系 = c1 曲线
        }
        const desc1 = inst.describe(1);
        const desc0 = inst.describe(0);
        const kf = inst.keyframes();
        const out = { nonBlank, curvePx, desc1, desc0, kf };
        window.__canvasEl = canvas;
        return out;
        }""",
        LATEX_G,
    )
    print("\n=== 5. 模板实画 ===")
    print(" ", json.dumps(tpl, ensure_ascii=False))
    check("画布已绘制内容", tpl["nonBlank"] > 500, f'非空像素 {tpl["nonBlank"]}')
    check("原函数曲线已画出（绿色像素）", tpl["curvePx"] > 200, f'曲线像素 {tpl["curvePx"]}')
    check("describe 给出有效斜率而非「—」", "—" not in tpl["desc1"], tpl["desc1"])
    check("describe 斜率数值正确（0.27）", "0.27" in tpl["desc1"], tpl["desc1"])
    check("describe 未误判不可导", "不可导" not in tpl["desc1"], tpl["desc1"])
    check("describe 未误判递减", "递减" not in tpl["desc1"], tpl["desc1"])
    check("关键帧可计算", isinstance(tpl["kf"], list), json.dumps(tpl["kf"]))

    # ---------- 6. 定义域外不再误判「不可导」 ----------
    domain = page.evaluate(
        """async () => {
        const { getVisualTemplate } = await import('/src/visual/templates/registry.js');
        const tpl = getVisualTemplate('derivative_tangent');
        const canvas = document.createElement('canvas');
        canvas.width = 360; canvas.height = 280;
        document.body.appendChild(canvas);
        const { getDomainPalette } = await import('/src/visual/templates/kit.js');
        const pal = getDomainPalette('math_func');
        const sliderCfg = { label:'x', min:-4, max:4, step:0.05, initial:0 };
        const inst = tpl.create(canvas, { expr: '1/x' }, pal, sliderCfg);
        const d0 = inst.describe(0);
        const d1 = inst.describe(1);
        return { d0, d1 };
        }"""
    )
    print("\n=== 6. 定义域判定 ===")
    print(" ", json.dumps(domain, ensure_ascii=False))
    check("x=0 处判为「不在定义域内」而非「不可导」",
          "定义域" in domain["d0"] and "不可导" not in domain["d0"], domain["d0"])
    check("x=1 处正常给出斜率", "—" not in domain["d1"] and "不可导" not in domain["d1"],
          domain["d1"])

    # ---------- 7. 版式：读数卡不得压盖小图标题 / 遮住 y 轴 / 吞掉切线 ----------
    #   用多个表达式探测（含超长表达式——那正是会把卡片撑到压盖小图的场景）
    layout = page.evaluate(
        """async (exprs) => {
        const { getVisualTemplate } = await import('/src/visual/templates/registry.js');
        const { getDomainPalette } = await import('/src/visual/templates/kit.js');
        const tpl = getVisualTemplate('derivative_tangent');
        const pal = getDomainPalette('math_func');
        const near = (r,g,b,t) => Math.abs(r-t[0])<16 && Math.abs(g-t[1])<16 && Math.abs(b-t[2])<16;
        const TAN = [166, 82, 51];   // #A65233 切线

        const out = [];
        for (const expr of exprs) {
          const canvas = document.createElement('canvas');
          document.body.appendChild(canvas);
          const inst = tpl.create(canvas, { expr }, pal,
            { label:'x', min:-4, max:4, step:0.05, initial:1 });
          inst.render(1);
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const W = canvas.width / dpr, H = canvas.height / dpr;
          const ctx = canvas.getContext('2d');

          // 1) 小图标题「导函数 f'(x)」的字形是否可见（被读数卡压住时会接近 0）
          const panelLeft = W - 160, iw = 148, iy = 12;
          // 用 measureText 量出标题真实宽度，再按标题宽度三等分（不能按面板宽切）
          ctx.save();
          ctx.font = '600 10.5px system-ui, sans-serif';
          const titleW = Math.ceil(ctx.measureText("导函数 f'(x)").width) + 4;
          ctx.restore();
          const tx0 = Math.round((panelLeft + 8) * dpr);
          const tw = Math.round(titleW * dpr);
          const th = Math.round(20 * dpr);
          const ty0 = Math.round((iy + 2) * dpr);
          const titleData = ctx.getImageData(tx0, ty0, tw, th).data;
          // 标题分左右两段统计：卡片超宽时先压掉右段（f'(x) 的 x) ）
          const twDev = tw;
          let titleInkL = 0, titleInkR = 0;
          for (let i = 0; i < titleData.length; i += 4) {
            const lum = 0.299 * titleData[i] + 0.587 * titleData[i+1] + 0.114 * titleData[i+2];
            if (lum >= 170) continue;
            const col = Math.floor((i / 4) % twDev);
            if (col < twDev / 3) titleInkL++; else if (col > (twDev * 2) / 3) titleInkR++;
          }

          // 2) y 轴竖线是否仍可见（被读数卡盖住就会消失）
          const yAxisX = 28 + 0.5 * (W - 56);   // makeWorld(pad=28) 下 x=0 的像素位置
          const ax0 = Math.round((yAxisX - 5) * dpr);
          const axW = Math.round(10 * dpr);
          const axData = ctx.getImageData(ax0, Math.round(30 * dpr), axW, Math.round(40 * dpr)).data;
          let axisInk = 0;
          for (let i = 0; i < axData.length; i += 4) {
            const lum = 0.299 * axData[i] + 0.587 * axData[i+1] + 0.114 * axData[i+2];
            if (lum < 190) axisInk++;
          }

          // 2b) 精确定位「竖向描边列」：卡片右缘 / 小图左缘
          //     描边色 #E8E5DC，与网格色 #EFECE3 差 7，用容差 6 即可区分；
          //     文字抗锯齿像素只出现在零星行，竖向连续 25 行以上才算真描边
          // 扫描带必须落在读数卡的高度之内（卡片高约 62px），
          // 否则卡片只盖住面板左缘上半段时，会被误判成「左缘完整」
          const bTop = Math.round(14 * dpr), bH = Math.round(52 * dpr);
          const strip = ctx.getImageData(0, bTop, canvas.width, bH).data;
          const colH = new Array(canvas.width).fill(0);
          for (let y = 0; y < bH; y++) {
            for (let x = 0; x < canvas.width; x++) {
              const i = (y * canvas.width + x) * 4;
              if (Math.abs(strip[i] - 232) <= 6 && Math.abs(strip[i+1] - 229) <= 6
                  && Math.abs(strip[i+2] - 220) <= 6) colH[x]++;
            }
          }
          const tallCols = [];
          let run = [];
          for (let x = 0; x < canvas.width; x++) {
            if (colH[x] >= 25) { run.push(x / dpr); }
            else if (run.length) { tallCols.push(run); run = []; }
          }
          if (run.length) tallCols.push(run);
          const groups = tallCols.map(g => [Math.min(...g), Math.max(...g)]);

          // 3) 全画布统计切线像素（赤陶棕 #A65233），并区分是否落在小图左侧
          const all = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let tanTotal = 0, tanLeft = 0;
          for (let i = 0; i < all.length; i += 4) {
            if (near(all[i], all[i+1], all[i+2], TAN)) {
              tanTotal++;
              const px = (i / 4) % canvas.width;
              if (px / dpr < panelLeft) tanLeft++;
            }
          }
          canvas.remove();
          out.push({ expr, W, titleInkL, titleInkR, axisInk, yAxisX, tanTotal, tanLeft,
                     panelLeft, groups });
        }
        return out;
        }""",
        [LATEX_G, "0.25*x^3 - 1.5*x + 0.5 + 0.1*sin(x) + x/7"],
    )
    print("\n=== 7. 版式不压盖 ===")
    for it in layout:
        print(" ", json.dumps(it, ensure_ascii=False))
    check("读数卡未压住「导函数 f'(x)」小图标题（标题左右两段字形均可见）",
          all(it["titleInkL"] > 30 and it["titleInkR"] > 30 for it in layout),
          "标题左/右段暗像素 " + str([(it["titleInkL"], it["titleInkR"]) for it in layout]))
    check("读数卡未遮住 y 轴（坐标轴线仍可见）",
          all(it["axisInk"] > 60 for it in layout),
          "y 轴附近暗像素 " + str([it["axisInk"] for it in layout]))
    def _card_right(it):
        g = it["groups"]
        # groups[0] 是读数卡左描边，groups[1] 紧随其后即卡片右描边
        return g[1][1] if len(g) >= 2 else -1

    check("读数卡右缘严格位于小图左缘之左（几何不相交）",
          all(_card_right(it) < it["panelLeft"] - 4 for it in layout),
          "卡片右缘 " + str([_card_right(it) for it in layout])
          + " / 小图左缘 " + str([it["panelLeft"] for it in layout]))
    check("小图左描边未被读数卡覆盖（面板边界完整）",
          all(any(abs(g[0] - it["panelLeft"]) <= 2 for g in it["groups"]) for it in layout),
          "描边组 " + str([it["groups"] for it in layout]))
    check("切线未被读数卡吞掉（小图左侧仍有赤陶色像素）",
          all(it["tanLeft"] > 100 for it in layout),
          "切线像素(小图左侧) " + str([it["tanLeft"] for it in layout]))


    # ---------- 8. 截图存档 ----------
    page.evaluate(
        """async (latexG) => {
        document.querySelectorAll('canvas').forEach(c => c.remove());
        const { getVisualTemplate } = await import('/src/visual/templates/registry.js');
        const tpl = getVisualTemplate('derivative_tangent');
        const canvas = document.createElement('canvas');
        document.body.appendChild(canvas);
        const { getDomainPalette } = await import('/src/visual/templates/kit.js');
        const pal = getDomainPalette('math_func');
        const inst = tpl.create(canvas, { expr: latexG }, pal,
          { label:'x', min:-4, max:4, step:0.05, initial:1 });
        inst.render(1);
        canvas.id = 'shot-canvas';
        canvas.style.cssText = 'display:block;background:#fff';
        }""",
        LATEX_G,
    )
    page.wait_for_timeout(400)
    el = page.query_selector("#shot-canvas")
    if el:
        el.screenshot(path="tests/_shot_visual_auto.png")
        print("  已保存 tests/_shot_visual_auto.png")

    print("\n=== 控制台错误 ===")
    print(" ", errors[:8] if errors else "（无）")
    check("无未捕获页面错误", not any(e.startswith("PAGEERROR") for e in errors),
          f"{len(errors)} 条控制台消息")

    browser.close()

print(f"\n=== 结果: {passed} 通过, {failed} 失败 ===")
sys.exit(1 if failed else 0)
