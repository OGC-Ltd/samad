package main

import (
	"net/http"
	"strconv"
)

// GET /reverse-geocode?lat=&lng=
//
// A point in words, for the site's place names (src/hooks/usePlaceName): the
// vehicle panel's "Started at …", its header, the unit cards. The name of the
// fence drawn in Samad the point is in, else the road and town Google names
// (reportCache.lookUp, which the Movements report uses: one lookup per ~100 m
// cell, kept 7 days). `place` is null when neither is known; the site then
// leaves the name out. Until this route the site read Samad's catch-all empty
// list and never had a name (operator, 2026-12-08: "location name not
// coordinates").
func (s *Server) reverseGeocode(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	lat, e1 := strconv.ParseFloat(q.Get("lat"), 64)
	lng, e2 := strconv.ParseFloat(q.Get("lng"), 64)
	if e1 != nil || e2 != nil || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat == 0 && lng == 0) {
		writeError(w, http.StatusBadRequest, "lat and lng should be a point")
		return
	}
	var place any
	if s.fences != nil {
		if name := fenceAt(s.fences.Live(), lat, lng); name != "" {
			place = name
		}
	}
	if place == nil && s.reports != nil {
		if key := s.cfg.GoogleKey(); key != "" {
			if name := s.reports.lookUp(r.Context(), key, lat, lng); name != "" {
				place = name
			}
		}
	}
	writeData(w, map[string]any{"place": place})
}
