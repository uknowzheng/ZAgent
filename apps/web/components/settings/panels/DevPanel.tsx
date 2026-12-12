"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export function DevPanel({ onNavigate }: { onNavigate: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>开发面板</CardTitle>
        <CardDescription>查看每轮 token 用量、工具调用与事件 trace。</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild variant="outline" size="sm">
          <Link href="/dev" onClick={onNavigate}>
            打开开发面板
            <ArrowRight className="size-3.5" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
