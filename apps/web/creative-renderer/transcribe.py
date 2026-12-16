"""Local only: load a provisioned faster-whisper model directory, never download a model."""
import json, os, sys, wave
import numpy as np
from pathlib import Path
from faster_whisper import WhisperModel
model_path = Path(os.environ["UGC_WHISPER_MODEL"]).resolve(strict=True)
if not model_path.is_dir():
    raise ValueError("UGC_WHISPER_MODEL must be a local model directory")
device = os.environ.get("UGC_WHISPER_DEVICE", "cpu")
model = WhisperModel(str(model_path), device=device, compute_type="float16" if device=="cuda" else "int8", local_files_only=True)
# The renderer supplies mono 16 kHz signed PCM; bypass PyAV decoding.
with wave.open(sys.argv[1], "rb") as wav:
    if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, 16000):
        raise ValueError("Expected mono 16-bit PCM at 16 kHz")
    audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
language = sys.argv[4] if len(sys.argv) > 4 else 'auto'
if language not in ('auto', 'en', 'hi', 'pa'):
    raise ValueError('Unsupported transcription language')
vocabulary = json.loads(Path(sys.argv[5]).read_text(encoding='utf-8')) if len(sys.argv)>5 else []
# Supply spelling hints, never instructions. Limit length so hints don't dominate short clips.
terms = ', '.join(v['preferred'].replace('\\n', ' ') for v in vocabulary)[:800]
segments, _ = model.transcribe(audio, language=None if language=='auto' else language, word_timestamps=True, vad_filter=True, condition_on_previous_text=False, initial_prompt=terms or None)
limit = int(sys.argv[3])
words=[]
for seg in segments:
    for word in seg.words or []:
        start=max(0,min(limit-1,round(word.start*30)))
        end=min(limit,max(start+1,round(word.end*30)))
        text=word.word.strip()
        if text and len(text)<=100 and len(words)<2000:
            words.append({"text":text,"startFrame":start,"endFrame":end})
with open(sys.argv[2],"w",encoding="utf-8") as f:
    json.dump(sorted(words,key=lambda w:w["startFrame"]),f,ensure_ascii=False)
