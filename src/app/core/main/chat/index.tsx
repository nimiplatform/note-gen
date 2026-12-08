'use client'
import { isTauri } from '@tauri-apps/api/core'
import { ChatHeader } from './chat-header'
import { ChatInput } from "./chat-input";
import ChatContent from "./chat-content";
import { ClipboardListener } from "./clipboard-listener";

export default function Chat() {
  return <div id="record-chat" className="flex-col flex-1 flex relative overflow-x-hidden items-center h-full overflow-hidden">
    <ChatHeader />
    <ChatContent />
    {isTauri() && <ClipboardListener />}
    <ChatInput />
  </div>
}
