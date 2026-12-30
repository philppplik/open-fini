//! What a screen reader finds in the window (AccessKit turns it into UI Automation).

use crate::page::{Id, Item, Kind, Model, Screen, H, W};
use crate::{first_tree, WM_PRESS};
use accesskit::{Action, ActionHandler, ActionRequest, ActivationHandler, Live, Node, NodeId, Rect, Role, Toggled, TreeId, TreeInfo, TreeUpdate};
use accesskit_windows::SubclassingAdapter;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::PostMessageW;

const WINDOW: NodeId = NodeId(1);

pub fn tree(m: &Model, page: &[Item]) -> TreeUpdate {
    let rect = |b: [f32; 4]| {
        let [x0, y0, x1, y1] = b.map(|v| (v * m.scale) as f64);
        Rect { x0, y0, x1, y1 }
    };
    let mut nodes = Vec::new();
    for i in page {
        let mut n = Node::new(match i.kind {
            Kind::Title => Role::Heading,
            Kind::Text { .. } | Kind::Folder => Role::Label,
            Kind::Link => Role::Link,
            Kind::Check(_) => Role::CheckBox,
            _ => Role::Button,
        });
        match i.kind {
            Kind::Title => {
                n.set_level(1);
                n.set_label(i.text.as_str());
            }
            Kind::Text { .. } | Kind::Folder => n.set_value(i.text.as_str()),
            _ => n.set_label(i.text.as_str()),
        }
        // a new page and a new step are read out; megabytes are not
        if i.kind == Kind::Title || i.id == Id::Text0 {
            n.set_live(Live::Polite);
        }
        if let Kind::Check(on) = i.kind {
            n.set_toggled(if on { Toggled::True } else { Toggled::False });
        }
        if let Kind::Fold(open) = i.kind {
            n.set_expanded(open);
            n.add_action(if open { Action::Collapse } else { Action::Expand });
        }
        if i.kind.active() {
            n.add_action(Action::Click);
            n.add_action(Action::Focus);
        }
        n.set_bounds(rect(i.at));
        nodes.push((NodeId(i.id as u64), n));
    }
    if matches!(m.screen, Screen::Working | Screen::Removing) {
        let mut bar = Node::new(Role::ProgressIndicator);
        bar.set_label(page[0].text.as_str());
        // 100 only when it is done
        bar.set_numeric_value((m.line * 100.0).floor() as f64);
        bar.set_min_numeric_value(0.0);
        bar.set_max_numeric_value(100.0);
        bar.set_bounds(rect([500.0, 62.0, 770.0, 332.0]));
        nodes.push((NodeId(Id::Progress as u64), bar));
    }
    let mut window = Node::new(Role::Window);
    window.set_label("OpenFini");
    window.set_bounds(rect([0.0, 0.0, W, H]));
    window.set_children(nodes.iter().map(|n| n.0).collect::<Vec<_>>());
    nodes.push((WINDOW, window));
    let focus = if page.iter().any(|i| i.id == m.focus) { NodeId(m.focus as u64) } else { WINDOW };
    TreeUpdate { nodes, tree: Some(TreeInfo::new(WINDOW)), tree_id: TreeId::ROOT, focus }
}

struct FirstTree;
impl ActivationHandler for FirstTree {
    fn request_initial_tree(&mut self) -> Option<TreeUpdate> {
        first_tree()
    }
}

/// Requests come on a thread of the screen reader's choice, so they go to the window as a message.
struct Presses(isize);
impl ActionHandler for Presses {
    fn do_action(&mut self, r: ActionRequest) {
        if matches!(r.action, Action::Click | Action::Focus | Action::Expand | Action::Collapse) {
            let click = LPARAM((r.action != Action::Focus) as isize);
            let _ = unsafe { PostMessageW(Some(HWND(self.0 as _)), WM_PRESS, WPARAM(r.target_node.0 as usize), click) };
        }
    }
}

pub fn attach(hwnd: HWND) -> SubclassingAdapter {
    SubclassingAdapter::new(hwnd, FirstTree, Presses(hwnd.0 as isize))
}
