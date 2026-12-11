"use client";

import { useEffect, useRef, useState } from "react";
import { MessageProcessor, type SurfaceModel } from "@a2ui/web_core";
import {
  basicCatalog,
  injectBasicCatalogStyles,
  type MarkdownRenderer,
} from "@a2ui/web_core/catalogs/basic/v1";
import { A2uiSurface, MarkdownComponentContext, type ReactCatalogComponent } from "@a2ui/react";

export interface A2UIActionEvent {
  surfaceId: string;
  name: string;
  payload: Record<string, unknown>;
}

interface Props {
  messages: readonly unknown[];
  onAction?: (action: A2UIActionEvent) => void;
}

type Surface = SurfaceModel<ReactCatalogComponent>;

/** 极简 Markdown 渲染：A2UI 的 Text 组件只允许纯文本 + 换行。 */
function PlainMarkdown({ markdown }: { markdown: string }) {
  return <span className="whitespace-pre-wrap">{markdown}</span>;
}

/**
 * 使用官方 @a2ui/react 渲染器渲染 A2UI 消息。
 * 组件实例拥有一个 MessageProcessor，按增量喂入 wire messages。
 */
export function A2UISurfaceList({ messages, onAction }: Props) {
  const actionRef = useRef(onAction);
  actionRef.current = onAction;

  const [processor] = useState(
    () =>
      new MessageProcessor(
        [basicCatalog],
        (action) => {
          actionRef.current?.({
            surfaceId: action.surfaceId,
            name: action.name,
            payload: (action.context ?? {}) as Record<string, unknown>,
          });
        },
        { reportErrorsOnly: true },
      ),
  );

  const processed = useRef(0);
  const [surfaces, setSurfaces] = useState<Surface[]>([]);

  useEffect(() => {
    injectBasicCatalogStyles(document);
  }, []);

  useEffect(() => {
    const sync = () => setSurfaces(Array.from(processor.model.surfacesMap.values()) as Surface[]);
    const created = processor.onSurfaceCreated(sync);
    const deleted = processor.onSurfaceDeleted(sync);
    return () => {
      created.unsubscribe();
      deleted.unsubscribe();
    };
  }, [processor]);

  useEffect(() => {
    if (messages.length < processed.current) processed.current = 0;
    if (messages.length === processed.current) return;

    const fresh = messages.slice(processed.current);
    processed.current = messages.length;
    try {
      processor.processMessages(fresh as never, { isUserActivated: true });
    } catch {
      // 单批消息失败不影响后续批次；错误已由 processor 上报
    }
    setSurfaces(Array.from(processor.model.surfacesMap.values()) as Surface[]);
  }, [messages, processor]);

  if (surfaces.length === 0) return null;

  return (
    <MarkdownComponentContext.Provider value={PlainMarkdown as unknown as React.ComponentType<{ markdown: string }>}>
      <div className="a2ui-root space-y-3 rounded-xl border border-brand-100 bg-white p-3">
        {surfaces.map((surface) => (
          <A2uiSurface key={surface.id} surface={surface} />
        ))}
      </div>
    </MarkdownComponentContext.Provider>
  );
}

export type { MarkdownRenderer };
