//! Best effort for Windows clients with no draft parameter. No keyboard or clipboard access.
use std::{ffi::c_void, time::Duration};
use windows::{
    core::BSTR,
    Win32::{
        Foundation::HWND,
        System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
        UI::Accessibility::*,
    },
};

fn chat_hint(hint: &str) -> bool {
    let hint = hint.to_lowercase();
    let forbidden = ["search", "filter", "rename", "terminal", "password", "command palette",
        "搜索", "查找", "终端", "重命名", "密码", "筛选"];
    !forbidden.iter().any(|word| hint.contains(word))
        && ["chat-input", "chatinput", "chat input", "chat-editor", "chat editor", "message input",
            "message-input", "send a message", "ask anything", "ask a question", "prompt-input",
            "prompt-textarea", "composer-input", "输入消息", "发送消息", "输入你的问题",
            "对话输入", "聊天输入", "帮你做什么", "帮你完成什么", "可以帮你", "有什么可以帮忙", "想做什么", "输入任务", "提问或输入", "输入指令"]
            .iter().any(|word| hint.contains(word))
}

// Only inspect editable controls under the matched top-level window. An ambiguous
// target, an existing draft or an inaccessible control must stay untouched.
unsafe fn candidate(
    automation: &IUIAutomation, hwnd: HWND,
) -> windows::core::Result<Option<IUIAutomationValuePattern>> {
    let root = automation.ElementFromHandle(hwnd)?;
    let condition = automation.CreatePropertyCondition(
        UIA_ControlTypePropertyId, &UIA_EditControlTypeId.0.into(),
    )?;
    let edits = root.FindAll(TreeScope_Descendants, &condition)?;
    let mut target = None;
    let count = edits.Length()?;
    if count > 64 { return Ok(None); }
    for i in 0..count {
        let field = edits.GetElement(i)?;
        if !field.CurrentIsEnabled()?.as_bool() || field.CurrentIsPassword()?.as_bool()
            || field.CurrentIsOffscreen()?.as_bool() || !field.CurrentIsKeyboardFocusable()?.as_bool() {
            continue;
        }
        let hint = format!("{} {} {} {}", field.CurrentAutomationId()?, field.CurrentName()?,
            field.CurrentHelpText()?, field.CurrentClassName()?);
        if !chat_hint(&hint) { continue; }
        if target.is_some() { return Ok(None); }
        let value: IUIAutomationValuePattern = field.GetCurrentPatternAs(UIA_ValuePatternId)?;
        if value.CurrentIsReadOnly()?.as_bool() { return Ok(None); }
        target = Some(value);
    }
    Ok(target)
}

pub fn fill_empty_chat(hwnd: *mut c_void, text: &str, active: impl Fn() -> bool) {
    // This runs on the temporary split worker, never on the application's UI thread.
    unsafe {
        if !active() || CoInitializeEx(None, COINIT_MULTITHREADED).is_err() { return; }
        if let Ok(automation) = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER) {
            for _ in 0..10 {
                if !active() { break; }
                if let Ok(Some(field)) = candidate(&automation, HWND(hwnd)) {
                    if active() && field.CurrentValue().is_ok_and(|s| s.is_empty()) {
                        let _ = field.SetValue(&BSTR::from(text));
                    }
                    break;
                }
                std::thread::sleep(Duration::from_millis(280));
            }
        }
        CoUninitialize();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_recognizes_message_editors() {
        for name in ["Chat Input", "message-input", "有什么可以帮你做的吗", "输入消息"] {
            assert!(chat_hint(name));
        }
        for name in ["Search chat input", "Terminal", "查找输入消息", "Password", "editor", ""] {
            assert!(!chat_hint(name));
        }
    }
}
