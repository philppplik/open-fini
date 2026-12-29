//! What a screen reader finds in the window (AccessKit turns it into UI Automation).

use crate::{bounds, current_model, Control, Model, H, W, WM_PRESS};
use accesskit::{Action, ActionHandler, ActionRequest, ActivationHandler, Live, Node, NodeId, Rect, Role, TreeId, TreeInfo, TreeUpdate};
use accesskit_windows::SubclassingAdapter;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::PostMessageW;

const WINDOW: NodeId = NodeId(1);
const TITLE: NodeId = NodeId(2);
const LEAD: NodeId = NodeId(3);
const PROGRESS: NodeId = NodeId(4);

pub fn control(id: u64) -> Option<Control> {
    [Control::Main, Control::Minimize, Control::Close].into_iter().find(|c| *c as u64 == id)
}

pub fn tree(m: &Model) -> TreeUpdate {
    let rect = |b: [f32; 4]| {
        let [x0, y0, x1, y1] = b.map(|v| (v * m.scale) as f64);
        Rect { x0, y0, x1, y1 }
    };
    let mut nodes = Vec::new();
    let mut children = vec![TITLE, LEAD];

    let mut title = Node::new(Role::Heading);
    title.set_level(1);
    title.set_label(m.title());
    title.set_live(Live::Polite);
    title.set_bounds(rect([423.0, 72.0, 717.0, 136.0]));
    nodes.push((TITLE, title));

    let mut lead = Node::new(Role::Label);
    lead.set_value(m.lead());
    lead.set_bounds(rect([423.0, 140.0, 717.0, 190.0]));
    nodes.push((LEAD, lead));

    if let Some(p) = m.progress {
        let mut bar = Node::new(Role::ProgressIndicator);
        bar.set_label(m.title());
        // 100 only when it is done
        bar.set_numeric_value((p * 100.0).floor() as f64);
        bar.set_min_numeric_value(0.0);
        bar.set_max_numeric_value(100.0);
        bar.set_bounds(rect([44.0, 88.0, 354.0, 398.0]));
        nodes.push((PROGRESS, bar));
        children.push(PROGRESS);
    }
    for c in [Control::Main, Control::Minimize, Control::Close] {
        let mut button = Node::new(Role::Button);
        button.set_label(m.label(c));
        button.set_bounds(rect(bounds(c)));
        button.add_action(Action::Click);
        button.add_action(Action::Focus);
        nodes.push((NodeId(c as u64), button));
        children.push(NodeId(c as u64));
    }
    let mut window = Node::new(Role::Window);
    window.set_label("OpenFini");
    window.set_bounds(rect([0.0, 0.0, W, H]));
    window.set_children(children);
    nodes.push((WINDOW, window));
    TreeUpdate { nodes, tree: Some(TreeInfo::new(WINDOW)), tree_id: TreeId::ROOT, focus: NodeId(m.focus as u64) }
}

struct FirstTree;
impl ActivationHandler for FirstTree {
    fn request_initial_tree(&mut self) -> Option<TreeUpdate> {
        current_model().map(|m| tree(&m))
    }
}

/// Requests come on a thread of the screen reader's choice, so they go to the window as a message.
struct Presses(isize);
impl ActionHandler for Presses {
    fn do_action(&mut self, r: ActionRequest) {
        if r.action == Action::Click {
            let _ = unsafe { PostMessageW(Some(HWND(self.0 as _)), WM_PRESS, WPARAM(r.target_node.0 as usize), LPARAM(0)) };
        }
    }
}

pub fn attach(hwnd: HWND) -> SubclassingAdapter {
    SubclassingAdapter::new(hwnd, FirstTree, Presses(hwnd.0 as isize))
}
