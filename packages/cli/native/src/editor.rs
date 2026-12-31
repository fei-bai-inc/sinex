//! Single-line control model. All indices here are UTF-8 byte positions; platform
//! offsets are converted at the boundary. A draft is independent of React latency.
use crate::{
    scene::{Node, Scene},
    worker::Input,
};
use std::{ops::Range, sync::mpsc::Sender};
use unicode_segmentation::UnicodeSegmentation;
use winit::keyboard::{Key, ModifiersState, NamedKey};

#[derive(Default, Clone, Debug, PartialEq)]
pub struct Draft {
    pub id: u32,
    pub text: String,
    pub anchor: usize,
    pub cursor: usize,
    pub marked: Option<Range<usize>>,
}

impl Draft {
    #[cfg(any(target_os = "android", target_os = "ios", test))]
    pub fn from_utf16(id: u32, text: String, a: i32, b: i32, start: i32, end: i32) -> Self {
        let byte = |offset: i32| {
            let mut count = 0;
            for (i, ch) in text.char_indices() {
                count += ch.len_utf16() as i32;
                if count > offset {
                    return i;
                }
            }
            text.len()
        };
        let anchor = byte(a);
        let cursor = byte(b);
        let marked = if start >= 0 && end > start {
            Some(byte(start)..byte(end))
        } else {
            None
        };
        Self {
            id,
            text,
            anchor,
            cursor,
            marked,
        }
    }
    pub fn selection(&self) -> Range<usize> {
        self.anchor.min(self.cursor)..self.anchor.max(self.cursor)
    }

    fn before(&self) -> usize {
        self.text[..self.cursor]
            .grapheme_indices(true)
            .next_back()
            .map_or(0, |(i, _)| i)
    }

    fn after(&self) -> usize {
        self.cursor
            + self.text[self.cursor..]
                .graphemes(true)
                .next()
                .map_or(0, str::len)
    }

    fn replace(&mut self, insert: &str) {
        let range = self.selection();
        let caret = range.start + insert.len();
        self.text.replace_range(range, insert);
        self.cursor = caret;
        self.anchor = caret;
        self.marked = None;
    }
}

#[derive(Default)]
pub struct Editor {
    pub draft: Draft,
    seq: u32,
    saved: Option<Draft>,
}
impl Editor {
    pub fn active(&self) -> bool {
        self.draft.id != 0
    }

    pub fn open(&mut self, node: &Node, at: Option<usize>) {
        let Some(field) = node.field.as_ref() else {
            return;
        };
        if self.draft.id != node.id {
            self.draft = Draft {
                id: node.id,
                text: node.text.clone(),
                ..Draft::default()
            };
            self.seq = field.sequence;
            self.saved = None;
        }
        let pos = at
            .filter(|i| self.draft.text.is_char_boundary(*i))
            .unwrap_or(self.draft.text.len());
        self.draft.anchor = pos;
        self.draft.cursor = pos;
    }

    pub fn reconcile(&mut self, scene: &Scene) {
        if !self.active() {
            return;
        }
        let Some(n) = scene
            .nodes
            .get(&self.draft.id)
            .filter(|n| n.interactive() && n.field.is_some())
        else {
            *self = Self::default();
            return;
        };
        let field = n.field.as_ref().unwrap();
        if field.sequence < self.seq || self.saved.is_some() {
            return;
        }
        self.seq = field.sequence;
        if n.text != self.draft.text {
            let p = self.draft.cursor.min(n.text.len());
            let mut p = p;
            while !n.text.is_char_boundary(p) {
                p -= 1;
            }
            self.draft.text.clone_from(&n.text);
            self.draft.cursor = p;
            self.draft.anchor = p;
        }
    }

    fn cancel_marked(&mut self) {
        if let Some(draft) = self.saved.take() {
            self.draft = draft
        }
    }

    pub fn preedit(&mut self, text: String, cursor: Option<(usize, usize)>) {
        self.cancel_marked();
        if text.is_empty() {
            return;
        }
        self.saved = Some(self.draft.clone());
        let start = self.draft.selection().start;
        self.draft.replace(&text);
        self.draft.marked = Some(start..start + text.len());
        if let Some((a, b)) =
            cursor.filter(|&(a, b)| text.is_char_boundary(a) && text.is_char_boundary(b))
        {
            self.draft.anchor = start + a;
            self.draft.cursor = start + b;
        }
    }
    pub fn insert(&mut self, text: &str, tx: &Sender<Input>) {
        self.cancel_marked();
        let text: String = text
            .chars()
            .filter(|c| !c.is_control() && *c != '\u{2028}' && *c != '\u{2029}')
            .collect();
        if text.is_empty() && self.draft.selection().is_empty() {
            return;
        }
        self.draft.replace(&text);
        self.seq += 1;
        let _ = tx.send(Input::Edit(
            self.draft.id,
            self.draft.text.clone(),
            self.seq,
        ));
    }

    pub fn key(&mut self, key: &Key, text: Option<&str>, mods: ModifiersState, tx: &Sender<Input>) {
        if self.saved.is_some() {
            return;
        }
        let shift = mods.shift_key();
        let command = mods.super_key() || mods.control_key();
        let selection = self.draft.selection();
        let mut pos = match key {
            Key::Named(NamedKey::Enter) => {
                let _ = tx.send(Input::Submit(self.draft.id));
                return;
            }
            Key::Named(NamedKey::Backspace | NamedKey::Delete) => {
                if selection.is_empty() {
                    self.draft.anchor = if *key == Key::Named(NamedKey::Backspace) {
                        self.draft.before()
                    } else {
                        self.draft.after()
                    }
                }
                self.insert("", tx);
                return;
            }
            Key::Named(NamedKey::ArrowLeft) => {
                if command {
                    0
                } else if !shift && !selection.is_empty() {
                    selection.start
                } else {
                    self.draft.before()
                }
            }
            Key::Named(NamedKey::ArrowRight) => {
                if command {
                    self.draft.text.len()
                } else if !shift && !selection.is_empty() {
                    selection.end
                } else {
                    self.draft.after()
                }
            }
            Key::Named(NamedKey::Home) => 0,
            Key::Named(NamedKey::End) => self.draft.text.len(),
            Key::Character(c) if command && c.eq_ignore_ascii_case("a") => {
                self.draft.anchor = 0;
                self.draft.cursor = self.draft.text.len();
                return;
            }
            _ => {
                if !command {
                    if let Some(text) = text {
                        self.insert(text, tx)
                    }
                }
                return;
            }
        };
        pos = pos.min(self.draft.text.len());
        self.draft.cursor = pos;
        if !shift {
            self.draft.anchor = pos;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_utf16_selection_does_not_split_utf8() {
        let draft = Draft::from_utf16(1, "新🌊A".to_owned(), 1, 3, 1, 3);
        assert_eq!(&draft.text[draft.selection()], "🌊");
        assert_eq!(draft.marked, Some(3..7));
        let incomplete = Draft::from_utf16(1, "🌊".to_owned(), 1, 100, -1, -1);
        assert_eq!(incomplete.selection(), 0..4);
    }
    #[test]
    fn composition_is_local_backspace_deletes_one_grapheme() {
        let mut editor = Editor::default();
        editor.draft.id = 2;
        let (tx, rx) = std::sync::mpsc::channel();
        editor.preedit("pin".into(), Some((1, 1)));
        editor.preedit("pinyin".into(), Some((6, 6)));
        assert_eq!(editor.draft.text, "pinyin");
        assert!(rx.try_recv().is_err());
        editor.insert("拼音", &tx);
        assert!(matches!(rx.recv(),Ok(Input::Edit(2,text,1)) if text=="拼音"));
        editor.insert("👨‍👩‍👦", &tx);
        editor.key(
            &Key::Named(NamedKey::Backspace),
            None,
            ModifiersState::empty(),
            &tx,
        );
        assert_eq!(editor.draft.text, "拼音");
        editor.key(
            &Key::Named(NamedKey::ArrowLeft),
            None,
            ModifiersState::SHIFT,
            &tx,
        );
        editor.insert("字", &tx);
        assert_eq!(editor.draft.text, "拼字");
        editor.key(
            &Key::Character("a".into()),
            None,
            ModifiersState::CONTROL,
            &tx,
        );
        editor.insert("ok", &tx);
        assert_eq!(editor.draft.text, "ok");
    }
}
