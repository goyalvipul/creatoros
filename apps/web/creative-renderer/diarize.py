"""Offline speaker diarization. Models are administrator-provisioned; no downloads."""
import json
import os
import sys
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx

segmentation = Path(os.environ["UGC_DIARIZATION_SEGMENTATION"]).resolve(strict=True)
embedding = Path(os.environ["UGC_DIARIZATION_EMBEDDING"]).resolve(strict=True)
if not segmentation.is_file() or not embedding.is_file():
    raise ValueError("Configure local diarization ONNX models.")
expected = int(sys.argv[4]) if len(sys.argv) > 4 else 0
if not 0 <= expected <= 8:
    raise ValueError("Expected speaker count must be auto or 1–8.")
config = sherpa_onnx.OfflineSpeakerDiarizationConfig(
    segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
        pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(
            model=str(segmentation)
        )
    ),
    embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(embedding)),
    clustering=sherpa_onnx.FastClusteringConfig(num_clusters=expected or -1, threshold=0.5),
    min_duration_on=0.3,
    min_duration_off=0.5,
)
if not config.validate():
    raise ValueError("Invalid local speaker diarization configuration.")
diarizer = sherpa_onnx.OfflineSpeakerDiarization(config)
with wave.open(sys.argv[1], "rb") as wav:
    if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, diarizer.sample_rate):
        raise ValueError("Expected mono PCM at diarizer sample rate.")
    samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768
limit = int(sys.argv[3])
if not 1 <= limit <= 3600:
    raise ValueError("Invalid source duration.")
segments = diarizer.process(samples).sort_by_start_time()
labels = {}
output = []
for item in segments:
    start = max(0, min(limit, round(item.start * 30)))
    end = max(0, min(limit, round(item.end * 30)))
    if end <= start:
        continue
    if item.speaker not in labels:
        labels[item.speaker] = len(labels)
    speaker = labels[item.speaker]
    if speaker >= 8:
        raise ValueError("More than eight detected speakers; split the video or label manually.")
    output.append({"speaker": speaker, "startFrame": start, "endFrame": end})
    if len(output) > 1200:
        raise ValueError("Too many speaker segments.")
Path(sys.argv[2]).write_text(json.dumps(output), encoding="utf-8")
