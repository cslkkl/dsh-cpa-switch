# 决策：多行渠道页签用宿主 Pill 原语与网格布局（2026-12-26）

状态：生效

## 问题

渠道增至十个后，宿主 `SegmentedControl` / `SegmentedTabs` 的单个滑块指示器在等宽单行之外的换行网格中无法对齐。自绘 `<button>` 和条件类名又绕过宿主 primitives 与 `data-*` 状态规则。

## 决策

渠道页签按一行四个分成多行（4/4/2），每项用宿主 `Pill` 原语：`active` 负责选中外观，primitive 自带 hover 与焦点环；选中态同时以 `data-selected={selected || undefined}` 暴露。`Panel` 只保留网格布局、文字截断、`useId` 实例隔离 id、`role="tablist"`/`tabpanel` 关联与 ←/→/Home/End 的 roving tabindex。该用法是「页签默认用 SegmentedControl」的明确例外，已写进 `src/client/README.md` 与架构文档。

## 替代方案（强制）

- 继续用 `SegmentedControl` 单控件换行：滑块位置按单行等分计算，跨行必错位；拆成每行一个控件又产生多个互斥 tablist 与空选中行。
- 保留原生 `<button>` 自绘样式：重复维护按钮外观、焦点与状态类，违反宿主 UI 规范。

## 影响

保留 4 列快捷切换与键盘可达性，外观与状态语义回归宿主原语。判据由客户端 typecheck、构建产物断言与 `tests/locales.test.ts` 覆盖；真实布局仍待页面截图复核。设计见 [架构说明](../../docs/ARCHITECTURE.md)。
