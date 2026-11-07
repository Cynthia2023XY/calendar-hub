import { App, Menu, Notice, TFile } from "obsidian";

/** 文章卡片交互所需的宿主与真实文件 */
interface NoteInteractionOptions {
  /** 当前插件所属的 Obsidian 实例 */
  app: App;
  /** 当前卡片指向的笔记 */
  file: TFile;
}

/** 隔离未公开的原生文件拖拽接口，宿主升级后允许安全降级 */
interface NativeDragManager {
  /** 为真实文件生成宿主拖拽数据 */
  dragFile(event: DragEvent, file: TFile): unknown;
  /** 将文件拖拽交给宿主处理 */
  onDragStart(event: DragEvent, data: unknown): void;
}

/** 为日历和列表的文章入口统一提供原生拖拽与复制链接菜单 */
export function noteInteractions(
  node: HTMLElement,
  options: NoteInteractionOptions
): { update(next: NoteInteractionOptions): void; destroy(): void } {
  // 跟随 Svelte 更新，避免重命名或视图复用后使用旧文件。
  let current = options;
  // 拖动结束后短暂拦截浏览器派发的点击，防止索引被文章替换。
  let suppressClickUntil = 0;
  // 拖动期间也拦截点击，保持原生拖拽的焦点行为。
  let dragging = false;

  // 只发起文件拖拽，落点、链接格式和撤销均由 Obsidian 编辑器处理。
  function onDragStart(event: DragEvent): void {
    const { app, file } = current;
    // 内部接口只在这一处使用，并在调用前检测能力。
    const manager = (app as App & { dragManager?: NativeDragManager })
      .dragManager;
    if (!manager?.dragFile || !manager?.onDragStart) {
      event.preventDefault();
      new Notice("Drag unavailable. Right-click the note to copy its link.");
      return;
    }
    try {
      manager.onDragStart(event, manager.dragFile(event, file));
      dragging = true;
    } catch (error) {
      event.preventDefault();
      console.warn("[Calendar Hub] Could not start note drag", error);
      new Notice("Drag unavailable. Right-click the note to copy its link.");
    }
  }

  // 包括取消拖动在内，统一释放状态并防止紧随其后的误点击。
  function onDragEnd(): void {
    dragging = false;
    suppressClickUntil = Date.now() + 250;
  }

  // 捕获阶段阻断误点击，让组件原有的点击打开行为保持独立。
  function onClick(event: MouseEvent): void {
    if (dragging || Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  // 右键菜单也可通过系统长按访问，为无法拖动的环境提供入口。
  function onContextMenu(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const { app, file } = current;
    // 以当前索引笔记为来源生成相对链接；无活动笔记时按库根目录生成。
    const sourcePath = app.workspace.getActiveFile()?.path ?? "";
    // 使用宿主生成链接以遵循 Wikilink、同名文件和路径设置。
    const menu = new Menu();
    menu.addItem((item) =>
      item.setTitle("Copy internal link").setIcon("link").onClick(async () => {
        try {
          // 使用卡片所在窗口的剪贴板，兼容独立弹出窗口。
          const clipboard = node.ownerDocument.defaultView.navigator.clipboard;
          await clipboard.writeText(
            app.fileManager.generateMarkdownLink(file, sourcePath)
          );
          new Notice("Internal link copied");
        } catch (error) {
          console.warn("[Calendar Hub] Could not copy note link", error);
          new Notice("Could not copy internal link");
        }
      })
    );
    app.workspace.trigger("file-menu", menu, file, "calendar-hub");
    menu.showAtMouseEvent(event);
  }

  node.setAttribute("draggable", "true");
  node.addEventListener("dragstart", onDragStart);
  node.addEventListener("dragend", onDragEnd);
  node.addEventListener("click", onClick, true);
  node.addEventListener("contextmenu", onContextMenu);

  return {
    // 组件更新时同步文章与宿主。
    update(next) {
      current = next;
    },
    // 组件销毁时解除监听，避免重复触发。
    destroy() {
      node.removeAttribute("draggable");
      node.removeEventListener("dragstart", onDragStart);
      node.removeEventListener("dragend", onDragEnd);
      node.removeEventListener("click", onClick, true);
      node.removeEventListener("contextmenu", onContextMenu);
    },
  };
}
