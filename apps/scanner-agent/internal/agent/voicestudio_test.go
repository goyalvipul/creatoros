package agent

import "testing"

func TestVoiceStudioGPUReadiness(t *testing.T) {
	free := 11184
	r := voiceReport{Available: true, FreeMiB: &free}
	if !voiceReady(r) {
		t.Fatal("idle GPU should be eligible")
	}
	r.Resident = true
	if voiceReady(r) {
		t.Fatal("resident model must prevent dispatch")
	}
	r.Resident = false
	r.Blocked = true
	if voiceReady(r) {
		t.Fatal("unresolved claim must prevent dispatch")
	}
	r.Blocked = false
	free = 5397
	if voiceReady(r) {
		t.Fatal("insufficient memory must prevent dispatch")
	}
}

func TestVoiceStudioCleanup(t *testing.T) {
	if !voiceCleanupOK(11184, 11184) || voiceCleanupOK(11184, 5397) || voiceCleanupOK(11184, 10000) {
		t.Fatal("cleanup must recover the measured baseline")
	}
}
