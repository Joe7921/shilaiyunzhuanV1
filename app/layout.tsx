import type { Metadata } from "next";
import "./globals.css";
import "./journal.css";
import "./palace.css";
import "./planner.css";
import "./table.css";
import "./sharing.css";
import "./food-shell.css";
import "./meal-reading.css";
import "./kitchen-directory.css";
import "./food-notebook.css";
import "./scene-sections.css";
import "./recipe-composer.css";
import "./recipe-ritual.css";
import "./recipe-chat.css";

export const metadata: Metadata = {
  title: "食来运转 · 今天吃什么",
  description: "写下食材和想法，和 AI 一起做菜谱。也可以先抽一张食签，再决定今天吃什么。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
