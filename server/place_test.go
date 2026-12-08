package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

// The site's place names: a Samad fence first, else Google's road and town, once per cell.
func TestReverseGeocode(t *testing.T) {
	var calls atomic.Int32
	google := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(`{"status":"OK","results":[{"formatted_address":"Kampala Rd, Nairobi, Kenya","address_components":[{"long_name":"Kampala Road","types":["route"]},{"long_name":"Nairobi","types":["locality"]}]}]}`))
	}))
	defer google.Close()

	dir := t.TempDir()
	rc := newReportCache()
	rc.geoURL = google.URL
	s := &Server{cfg: Config{GoogleMapsAPIKey: "test-key"}, store: NewStore(dir), fences: NewFences(dir), reports: rc}
	if _, err := s.fences.Create(fenceBody{Name: ptr("Depot"), Purpose: ptr("yard"), Type: ptr("POLYGON"),
		PolygonCoords: depotRing()}, "Tester", fenceNow); err != nil {
		t.Fatal(err)
	}
	place := func(q string) (int, any) {
		rec := httptest.NewRecorder()
		s.reverseGeocode(rec, httptest.NewRequest(http.MethodGet, "/reverse-geocode?"+q, nil))
		var body struct {
			Data struct {
				Place any `json:"place"`
			} `json:"data"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		return rec.Code, body.Data.Place
	}

	if code, p := place("lat=-1.3100&lng=36.8520"); code != 200 || p != "Depot" || calls.Load() != 0 {
		t.Errorf("inside the depot: %d %v, %d Google calls", code, p, calls.Load())
	}
	if code, p := place("lat=-1.2900&lng=36.8300"); code != 200 || p != "Kampala Road, Nairobi" || calls.Load() != 1 {
		t.Errorf("outside: %d %v, %d Google calls", code, p, calls.Load())
	}
	// The same ~100 m cell: from what is held
	if _, p := place("lat=-1.29004&lng=36.83003"); p != "Kampala Road, Nairobi" || calls.Load() != 1 {
		t.Errorf("same cell: %v, %d Google calls", p, calls.Load())
	}
	for _, q := range []string{"lat=x&lng=1", "lat=91&lng=1", "lat=0&lng=0", ""} {
		if code, _ := place(q); code != http.StatusBadRequest {
			t.Errorf("%q: %d, want 400", q, code)
		}
	}
	// No key: no name, never an error
	s.cfg = Config{}
	if code, p := place("lat=-1.5&lng=36.5"); code != 200 || p != nil {
		t.Errorf("no key: %d %v", code, p)
	}
}
