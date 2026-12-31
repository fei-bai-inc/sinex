//! An Android touch release can race the worker's response to the same tap.
//! Allow the real commit to wake the event loop immediately. If the handler
//! does no visual work, still clear the pressed state on a bounded timer.
use std::time::{Duration, Instant};
use winit::event_loop::ControlFlow;

#[derive(Default)]
pub struct ReleaseFrame(Option<Instant>);

impl ReleaseFrame {
    // Less than half of one refresh even at 120 Hz. This is a deadline for
    // the fallback redraw, never a sleep on the input or rendering thread.
    const MAX_WAIT: Duration = Duration::from_millis(4);

    pub fn arm(&mut self, now: Instant) {
        self.0.get_or_insert(now + Self::MAX_WAIT);
    }

    pub fn clear(&mut self) {
        self.0 = None;
    }

    pub fn poll(&mut self, now: Instant) -> (ControlFlow, bool) {
        match self.0 {
            None => (ControlFlow::Wait, false),
            Some(deadline) if now < deadline => (ControlFlow::WaitUntil(deadline), false),
            Some(_) => {
                self.clear();
                (ControlFlow::Wait, true)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commit_or_suspend_cancels_fallback() {
        let now = Instant::now();
        let mut release = ReleaseFrame::default();
        release.arm(now);
        assert_eq!(
            release.poll(now),
            (ControlFlow::WaitUntil(now + ReleaseFrame::MAX_WAIT), false)
        );
        release.clear();
        assert_eq!(
            release.poll(now + ReleaseFrame::MAX_WAIT),
            (ControlFlow::Wait, false)
        );
    }

    #[test]
    fn missing_commit_requests_one_draw_even_under_repeated_input() {
        let now = Instant::now();
        let mut release = ReleaseFrame::default();
        release.arm(now);
        release.arm(now + Duration::from_millis(3));
        let deadline = now + ReleaseFrame::MAX_WAIT;
        assert_eq!(release.poll(deadline), (ControlFlow::Wait, true));
        assert_eq!(release.poll(deadline), (ControlFlow::Wait, false));
    }
}
