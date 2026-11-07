/** @jest-environment jsdom */

import type { App, TFile } from "obsidian";
import { Notice } from "obsidian";
import { noteInteractions } from "./noteInteractions";

jest.mock("obsidian", () => ({
  Notice: jest.fn(),
  Menu: class {
    /** 用于验证菜单项触发后的复制结果 */
    addItem(configure: (item: unknown) => void): void {
      // 记录复制菜单的行为，避免依赖宿主菜单 DOM。
      const item = {
        setTitle: () => item,
        setIcon: () => item,
        onClick: (callback: () => Promise<void>) => {
          menuClick = callback;
          return item;
        },
      };
      configure(item);
    }
    /** 测试中不实际绘制宿主菜单 */
    showAtMouseEvent(): void { /* 由宿主负责显示菜单 */ }
  },
}));

/** 当前菜单的复制动作，用于模拟用户选择 */
let menuClick: () => Promise<void>;

/** 为卡片构造宿主能力，测试不需要启动 Obsidian */
function setup() {
  // 实际文件对象由宿主提供，此处仅需要验证对象身份。
  const file = { path: "文章.md" } as TFile;
  // 原生拖拽数据应完整传回宿主。
  const data = { type: "file", file };
  // 模拟可编辑索引与原生文件接口。
  const app = {
    dragManager: { dragFile: jest.fn(() => data), onDragStart: jest.fn() },
    workspace: { getActiveFile: () => ({ path: "索引/工作.md" }), trigger: jest.fn() },
    fileManager: { generateMarkdownLink: jest.fn(() => "[[文章]]") },
  };
  // 在捕获事件的真实 DOM 节点上安装 Svelte action。
  const node = document.createElement("button");
  // 剪贴板属于当前窗口，记录最终写入内容。
  const writeText = jest.fn(() => Promise.resolve());
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
  // 使用统一参数避免测试遗漏视图中的接线方式。
  const action = noteInteractions(node, { app: app as unknown as App, file });
  return { app, file, data, node, action, writeText };
}

describe("note card interactions", () => {
  beforeEach(() => jest.clearAllMocks());

  it("delegates the actual file to native drag and suppresses the trailing click", () => {
    // 正常点击仍然打开文章，拖动期间和刚结束时的误点击被阻断。
    const { app, file, data, node } = setup();
    // 组件的 click 监听在 action 后挂载，符合实际事件顺序。
    const open = jest.fn();
    node.addEventListener("click", open);
    node.click();
    expect(open).toHaveBeenCalledTimes(1);
    // 使用普通 DOM 事件，避免依赖 jsdom 未实现的 DragEvent。
    const event = new Event("dragstart", { cancelable: true });
    node.dispatchEvent(event);
    expect(app.dragManager.dragFile).toHaveBeenCalledWith(event, file);
    expect(app.dragManager.onDragStart).toHaveBeenCalledWith(event, data);
    node.click();
    node.dispatchEvent(new Event("dragend"));
    node.click();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("cancels unsupported native drag and offers the copy fallback", () => {
    // 老版本或宿主变化时，不退化为拖动标题文本。
    const { app, node } = setup();
    delete app.dragManager;
    // 可取消事件用于断言浏览器默认拖动已关闭。
    const event = new Event("dragstart", { cancelable: true });
    node.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(Notice).toHaveBeenCalledWith(expect.stringContaining("Right-click"));
  });

  it("uses updated files and removes its event handlers on destroy", () => {
    // 日期切换或重命名后，拖动必须使用更新后的文件。
    const { app, node, action } = setup();
    // 使用不同路径确认没有闭包引用旧文件。
    const next = { path: "另一个目录/文章.md" } as TFile;
    action.update({ app: app as unknown as App, file: next });
    node.dispatchEvent(new Event("dragstart"));
    expect(app.dragManager.dragFile).toHaveBeenLastCalledWith(expect.any(Event), next);
    action.destroy();
    node.dispatchEvent(new Event("dragstart"));
    expect(app.dragManager.dragFile).toHaveBeenCalledTimes(1);
    expect(node.hasAttribute("draggable")).toBe(false);
  });

  it("copies a host-generated link relative to the active index", async () => {
    // 交给宿主处理同名文件及 Wikilink/Markdown 设置。
    const { app, file, node, writeText } = setup();
    node.dispatchEvent(new MouseEvent("contextmenu", { cancelable: true }));
    await menuClick();
    expect(app.fileManager.generateMarkdownLink).toHaveBeenCalledWith(file, "索引/工作.md");
    expect(writeText).toHaveBeenCalledWith("[[文章]]");
  });
});
