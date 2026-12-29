//! One bounded Windows UI Automation probe. No key events, clipboard or send action.
use crate::canvas_mcp_window::{activate, active, top_window};
use windows::{
    core::BSTR,
    Win32::{
        Foundation::HWND,
        System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
        UI::Accessibility::*,
    },
};

fn chat_hint(client: &str, hint: &str) -> bool {
    let text = hint.to_lowercase();
    let forbidden = ["search", "filter", "rename", "terminal", "password", "command palette",
        "find", "replace", "address bar", "搜索", "查找", "终端", "重命名", "密码", "筛选", "替换", "地址栏"];
    if forbidden.iter().any(|word| text.contains(word)) { return false; }
    let specific: &[&str] = match client {
        "codex" => &["ask codex", "message codex", "向 codex", "让 codex", "给 codex", "添加后续", "describe a task", "描述任务"],
        "workbuddy" => &["输入任务", "派发任务", "让 workbuddy", "帮你完成什么", "帮你做什么", "今天想做什么"],
        "antigravity" => &["ask antigravity", "ask agent", "ask me anything", "向智能体", "提问或输入"],
        "claude-code" => &["message claude", "chat with claude", "reply to claude", "向 claude", "给 claude"],
        "cursor" => &["cursor-agent-input", "plan, @ for context", "ask cursor", "向 cursor"],
        "trae" => &["ask trae", "向 trae", "输入你的需求", "描述你的需求", "builder-input"],
        _ => return false,
    };
    let common = ["chat-input", "chatinput", "chat input", "chat-editor", "chat editor", "message input",
        "message-input", "send a message", "ask anything", "ask a question", "prompt-input", "prompt-textarea",
        "composer-input", "输入消息", "发送消息", "输入你的问题", "对话输入", "聊天输入", "有什么可以帮忙"];
    common.iter().chain(specific).any(|word| text.contains(word))
}

fn same_text(actual: &str, expected: &str) -> bool {
    actual.replace("\r\n", "\n").replace('\r', "\n") == expected.replace("\r\n", "\n")
}

// For launchers without a "new conversation" route, accept only one explicit
// new-chat button, never a generic action, keyboard shortcut or submit control.
fn new_chat_label(client: &str, label: &str) -> bool {
    let name = label.trim().to_lowercase();
    match client {
        "workbuddy" => matches!(name.as_str(), "新任务" | "新建任务" | "new task" | "new chat" | "新对话"),
        "antigravity" => matches!(name.as_str(), "new conversation" | "start new conversation" | "new chat" | "新建对话" | "新对话"),
        "trae" => matches!(name.as_str(), "new chat" | "new conversation" | "新建会话" | "新建对话"),
        _ => false,
    }
}

unsafe fn start_new_chat(automation: &IUIAutomation, root: &IUIAutomationElement, hwnd: HWND, client: &str)
    -> windows::core::Result<bool> {
    let condition = automation.CreatePropertyCondition(
        UIA_ControlTypePropertyId, &UIA_ButtonControlTypeId.0.into(),
    )?;
    let buttons = root.FindAll(TreeScope_Descendants, &condition)?;
    let mut target = None;
    let count = buttons.Length()?;
    if count > 180 { return Ok(false); }
    for i in 0..count {
        let button = buttons.GetElement(i)?;
        if !new_chat_label(client, &button.CurrentName()?.to_string()) ||
            button.CurrentIsOffscreen()?.as_bool() || !button.CurrentIsEnabled()?.as_bool() {
            continue;
        }
        if target.is_some() { return Ok(false); }
        target = Some(button);
    }
    let Some(button) = target else { return Ok(false) };
    let action: IUIAutomationInvokePattern = button.GetCurrentPatternAs(UIA_InvokePatternId)?;
    if !active(hwnd.0) || !new_chat_label(client, &button.CurrentName()?.to_string()) {
        return Ok(false);
    }
    action.Invoke()?;
    Ok(true)
}

unsafe fn probe(automation: &IUIAutomation, hwnd: HWND, client: &str, prompt: &str, verify_only: bool, new_chat: bool)
    -> windows::core::Result<&'static str> {
    let root = automation.ElementFromHandle(hwnd)?;
    let condition = automation.CreatePropertyCondition(
        UIA_ControlTypePropertyId, &UIA_EditControlTypeId.0.into(),
    )?;
    let edits = root.FindAll(TreeScope_Descendants, &condition)?;
    let mut target = None;
    let count = edits.Length()?;
    if count > 64 { return Ok("failed"); }
    for i in 0..count {
        let field = edits.GetElement(i)?;
        if !field.CurrentIsEnabled()?.as_bool() || field.CurrentIsPassword()?.as_bool()
            || field.CurrentIsOffscreen()?.as_bool() || !field.CurrentIsKeyboardFocusable()?.as_bool() {
            continue;
        }
        let hint = format!("{} {} {} {}", field.CurrentAutomationId()?, field.CurrentName()?,
            field.CurrentHelpText()?, field.CurrentClassName()?);
        if !chat_hint(client, &hint) { continue; }
        if target.is_some() { return Ok("failed"); }
        let value: IUIAutomationValuePattern = field.GetCurrentPatternAs(UIA_ValuePatternId)?;
        if value.CurrentIsReadOnly()?.as_bool() { return Ok("failed"); }
        target = Some((field,value));
    }
    if new_chat && !verify_only && matches!(client, "antigravity" | "workbuddy" | "trae") {
        if let Some((_, value)) = &target {
            let actual = value.CurrentValue()?.to_string();
            if same_text(&actual, prompt) { return Ok("filled"); }
            if !actual.is_empty() { return Ok("occupied"); }
        }
        if start_new_chat(automation, &root, hwnd, client).unwrap_or(false) { return Ok("opened"); }
    }
    let Some((field, value)) = target else {return Ok("waiting")};
    let actual = value.CurrentValue()?.to_string();
    if same_text(&actual, prompt) { return Ok("filled"); }
    if !actual.is_empty() { return Ok("occupied"); }
    if verify_only { return Ok("waiting"); }
    // Recheck immediately before writing. Never replace even a whitespace-only draft.
    if !active(hwnd.0) || field.CurrentIsOffscreen()?.as_bool() || !field.CurrentIsEnabled()?.as_bool() {
        return Ok("failed");
    }
    if !value.CurrentValue()?.is_empty() { return Ok("occupied"); }
    if !active(hwnd.0) || value.SetValue(&BSTR::from(prompt)).is_err() {return Ok("failed");}
    // A successful request alone does not mean that an Electron editor accepted it.
    Ok(if value.CurrentValue().is_ok_and(|s| same_text(&s.to_string(), prompt)) {"filled"} else {"failed"})
}

pub fn fill(client: &str, prompt: &str, retry: bool, verify_only: bool, new_chat: bool) -> &'static str {
    let Some(hwnd) = top_window(client) else {return "waiting"};
    if retry { activate(hwnd); }
    if !active(hwnd) { return "waiting"; }
    unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() { return "failed"; }
        let status = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
            .and_then(|automation| probe(&automation, HWND(hwnd), client, prompt, verify_only, new_chat))
            .unwrap_or("waiting");
        CoUninitialize();
        status
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_new_chat_labels_never_match_send_controls() {
        for client in ["workbuddy", "antigravity", "trae"] {
            for title in ["发送", "Submit", "Start", "Send new chat", "新建对话并发送"] {
                assert!(!new_chat_label(client, title));
            }
        }
        assert!(new_chat_label("workbuddy", "新任务"));
        assert!(new_chat_label("antigravity", "New conversation"));
        assert!(new_chat_label("trae", "新建会话"));
    }

    #[test]
    fn recognizes_only_message_editors_for_the_requested_client() {
        for (id, name) in [("codex","Ask Codex"),("antigravity","Ask anything"),("workbuddy","输入任务"),
            ("cursor","Ask Cursor"),("claude-code","Message Claude"),("trae","输入你的需求")] {
            assert!(chat_hint(id,name));
            for prefix in ["Search ", "Terminal ", "查找", "密码", "重命名"] {
                assert!(!chat_hint(id,&format!("{prefix}{name}")));
            }
            assert!(!chat_hint(id,"editor"));
        }
        assert!(!chat_hint("more","chat input"));
        assert!(!chat_hint("workbuddy","Ask Codex"));
        assert!(same_text("空界\r\n当前画布", "空界\n当前画布"));
        assert!(!same_text(" ", ""));
    }
}
