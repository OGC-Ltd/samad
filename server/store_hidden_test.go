package main

import "testing"

// Lane departures are kept but never handed out: not to the pages and
// reports (Events) nor to the pop-ups (AddEvents' fresh list).
func TestHiddenTypesKeptButNotShown(t *testing.T) {
	st := NewStore(t.TempDir())
	fresh := st.AddEvents([]PEvent{
		{EventID: "sb", Source: "device", Type: "no_seatbelt"},
		{EventID: "ln", Source: "device", Type: "lane_departure"},
	}, "")
	if len(fresh) != 1 || fresh[0].EventID != "sb" {
		t.Fatalf("fresh: got %v, want only sb", fresh)
	}
	if ev := st.Events(); len(ev) != 1 || ev[0].EventID != "sb" {
		t.Fatalf("events: got %v, want only sb", ev)
	}

	// Still stored, so taking the type off the list brings it back.
	if len(st.p.Events) != 2 {
		t.Fatalf("stored: got %d, want 2", len(st.p.Events))
	}
	delete(hiddenTypes, "lane_departure")
	defer func() { hiddenTypes["lane_departure"] = true }()
	if len(st.Events()) != 2 {
		t.Fatal("not shown again once off the list")
	}
	// A replay of the same event is not new.
	if again := st.AddEvents([]PEvent{{EventID: "ln", Type: "lane_departure"}}, ""); len(again) != 0 {
		t.Fatalf("replay: got %v", again)
	}
}
