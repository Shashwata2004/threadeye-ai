# Implementation plan

Use calibrated frame positions to find the nearest view center, including the accumulated line-scan strips. Keep the inspection checkpoint separate from the preview seek. Snapshot prior reviews only when the roll and the source hashes match. Reuse their roll coordinates to avoid double-counting current detections and preserve the detector's original output in the event log. Exclude reused labels from training exports.
