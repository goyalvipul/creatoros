package agent

import (
	"encoding/json"
	"strings"
	"testing"
)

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


func TestVoiceDesignDescriptionDetection(t *testing.T) {
	description := voiceSpeechSchema{Properties: map[string]json.RawMessage{"description": json.RawMessage(`{"type":"string"}`)}}
	instructions := voiceSpeechSchema{Properties: map[string]json.RawMessage{"instruct": json.RawMessage(`{}`), "instructions": json.RawMessage(`{}`)}}
	schemas := map[string]voiceSpeechSchema{"SpeechRequest": description}
	if !voiceHasDescription(description, schemas, 0) ||
		!voiceHasDescription(voiceSpeechSchema{Ref: "#/components/schemas/SpeechRequest"}, schemas, 0) ||
		!voiceHasDescription(voiceSpeechSchema{AllOf: []voiceSpeechSchema{{Ref: "#/components/schemas/SpeechRequest"}}}, schemas, 0) {
		t.Fatal("description must be recognized in direct, referenced, and wrapped schemas")
	}
	if voiceHasDescription(instructions, schemas, 0) ||
		voiceHasDescription(voiceSpeechSchema{Ref: "https://example.com/schema"}, schemas, 0) ||
		voiceHasDescription(voiceSpeechSchema{Ref: "#/components/schemas/Missing"}, schemas, 0) {
		t.Fatal("style instructions and unresolved schemas must not advertise voice design")
	}
	cycle := voiceSpeechSchema{Ref: "#/components/schemas/Cycle"}
	if voiceHasDescription(cycle, map[string]voiceSpeechSchema{"Cycle": cycle}, 0) {
		t.Fatal("cyclic references must fail closed")
	}
}

func TestVoiceDesignSpeechPayload(t *testing.T) {
	long := strings.Repeat("warm resonant narrator ", 500)
	p := voiceSpeechPayload(voiceJob{Mode: "design", VoiceDescription: long, Text: "Hello.", Speed: 1})
	if p["description"] != strings.TrimSpace(long) || p["voice"] != "default" || p["model"] != "voxcpm2" || p["input"] != "Hello." {
		t.Fatal("design must send the complete description separately from the spoken text")
	}
	for _, key := range []string{"instruct", "instructions", "ref_audio", "profile_id"} {
		if _, ok := p[key]; ok {
			t.Fatal("design must not send style or reference profile fields")
		}
	}
	saved := voiceSpeechPayload(voiceJob{ProfileID: "locked-voice", Text: "Hello.", Speed: 1})
	if saved["voice"] != "locked-voice" {
		t.Fatal("saved profile selection changed")
	}
	if _, ok := saved["description"]; ok {
		t.Fatal("saved profile must not receive a design description")
	}
}
