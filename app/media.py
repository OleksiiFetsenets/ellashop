# Face detection (OpenCV YuNet) and background removal (rembg in a short-lived helper process).
# The model file, idle timeout and translated errors are injected by server.configure_media(), so this
# module owns no paths and can be unit-tested without the application's data folder.

import multiprocessing
import threading

# One shared detector, created on first use; FACE_LOCK because OpenCV's detector is not thread-safe.
FACE_LOCK = threading.Lock()
FACE_DETECTOR = None
# Set by configure(): this install's model file, the helper's idle timeout and the translation function.
FACE_MODEL = None
BG_IDLE_SECONDS = 120
_translate = lambda text: text


def configure(app_dir, idle_seconds, translate):
    """Point the module at this install's model, helper lifetime and translations (server.py calls this)."""
    global FACE_MODEL, BG_IDLE_SECONDS, _translate
    FACE_MODEL, BG_IDLE_SECONDS, _translate = (
        app_dir / "models" / "face_detection_yunet_2023mar.onnx", idle_seconds, translate)


def _yunet(image, longest, pad):
    """Run YuNet on `image` padded by `pad`·size on each side and scaled to `longest` px.
    Returns raw rows mapped back to the unpadded image's pixel coordinates."""
    import cv2
    import numpy as np
    height, width = image.shape[:2]
    px, py = round(width * pad), round(height * pad)
    if pad:
        image = cv2.copyMakeBorder(image, py, py, px, px, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    ph, pw = image.shape[:2]
    scale = min(1.0, longest / max(pw, ph))
    small = cv2.resize(image, (max(1, round(pw * scale)), max(1, round(ph * scale)))) if scale < 1 else image
    sh, sw = small.shape[:2]
    global FACE_DETECTOR
    with FACE_LOCK:
        if FACE_DETECTOR is None:
            # Arguments: score threshold 0.6, NMS (overlap) threshold 0.3, keep at most 50 candidates.
            FACE_DETECTOR = cv2.FaceDetectorYN.create(str(FACE_MODEL), "", (sw, sh), 0.6, 0.3, 50)
        FACE_DETECTOR.setInputSize((sw, sh))
        _, found = FACE_DETECTOR.detect(small)
    # Each row has 15 values: x, y, w, h, five landmark (x, y) pairs, then the score.
    if found is None:
        return np.zeros((0, 15))
    rows = found.copy()
    rows[:, 0:14:2] = rows[:, 0:14:2] * pw / sw - px   # x, w (w offset fixed below), landmark xs
    rows[:, 1:14:2] = rows[:, 1:14:2] * ph / sh - py   # y, h, landmark ys
    rows[:, 2] += px; rows[:, 3] += py                  # w/h are sizes, not positions
    return rows


# Decode the image, retry weak close-up detections with padding, and return face landmarks.
# The browser uses these coordinates to place print crops and passport heads.
def detect_faces(image_bytes):
    import cv2
    import numpy as np
    image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError(_translate('server_decode_image'))
    height, width = image.shape[:2]
    # First pass: scaled to at most 1280 px, no padding.
    found = _yunet(image, 1280, 0)
    # YuNet misses faces that fill most of the frame (close-up passport selfies):
    # retry on a padded copy so the face looks smaller, and keep the more confident result.
    # Column 14 is the confidence score; below 0.8 counts as weak. The retry pads 50% on each side.
    if not len(found) or found[:, 14].max() < 0.8:
        padded = _yunet(image, 800, 0.5)
        if len(padded) and (not len(found) or padded[:, 14].max() > found[:, 14].max()):
            found = padded
    faces = []
    for face in found:
        x, y, w, h = (float(v) for v in face[:4])
        faces.append({"x": x, "y": y, "w": w, "h": h, "score": float(face[14]),
                      # YuNet landmarks 4..7: the person's right eye, then left eye
                      "eyes": [[float(face[4]), float(face[5])], [float(face[6]), float(face[7])]]})
    return {"width": width, "height": height, "faces": faces}


# Background-removal model: best edges and hair, ~16 s/photo on an M1.
BG_MODEL = "birefnet-portrait"


# Keep the removal model loaded in a child process and return each cutout over a pipe.
# Messages over the pipe: bytes in; ("ok", png_bytes) or ("error", text) out.
def _bg_worker(conn, model):
    """Helper process: load the background-removal model once, then cut out every image sent over the pipe."""
    import onnxruntime
    import rembg
    # No memory arena: the helper then holds ~2.4 GB between photos instead of
    # 5–7 GB, and runs slightly faster (measured on an M1, 3000×3000 photos).
    options = onnxruntime.SessionOptions()
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    session = rembg.new_session(model, sess_opts=options)
    while True:
        try:
            data = conn.recv_bytes()
        except EOFError:
            return
        try:
            conn.send(("ok", rembg.remove(data, session=session)))
        except Exception as e:  # bad image etc.: report it, keep the model loaded
            conn.send(("error", str(e)))


class BackgroundRemover:
    """Runs rembg in a separate process that is stopped after BG_IDLE_SECONDS without work.
    The model needs 2–5 GB of RAM while loaded; stopping the process gives all of it back,
    so the server sits at ~20 MB between customers. Requests are handled one at a time."""

    def __init__(self):
        self.lock = threading.Lock()
        self.proc = self.conn = self.timer = None
        self.generation = 0
        self.model = None

    # Serialize requests so one helper session serves all cutouts.
    # Reset the idle deadline after each job; a dead helper is recreated on the next request.
    def remove(self, data):
        with self.lock:
            # generation counts requests; the idle timer only stops the helper if no newer request arrived.
            self.generation += 1
            if self.timer:
                self.timer.cancel()
            try:
                model = BG_MODEL
                if self.proc is None or not self.proc.is_alive():
                    self.model = model
                    ctx = multiprocessing.get_context("spawn")
                    self.conn, child = ctx.Pipe()
                    self.proc = ctx.Process(target=_bg_worker, args=(child, model), daemon=True)
                    self.proc.start()
                    child.close()
                self.conn.send_bytes(data)
                status, result = self.conn.recv()
            except (EOFError, OSError):  # helper died (e.g. out of memory): start fresh next time
                self._stop()
                raise RuntimeError(_translate('server_background_stopped'))
            generation = self.generation
            self.timer = threading.Timer(BG_IDLE_SECONDS, self._stop_if_idle, args=(generation,))
            self.timer.daemon = True
            self.timer.start()
        if status != "ok":
            raise RuntimeError(result)
        return result

    # Stop only if no newer request has superseded this timer.
    def _stop_if_idle(self, generation):
        with self.lock:
            if generation == self.generation:  # no request arrived since this timer was set
                self._stop()

    def stop(self):
        """Release the helper process when the application closes."""
        with self.lock:
            if self.timer:
                self.timer.cancel()
                self.timer = None
            self._stop()

    def _stop(self):
        if self.conn:
            self.conn.close()
        if self.proc:
            self.proc.join(5)
            if self.proc.is_alive():
                self.proc.kill()
        self.proc = self.conn = None


BACKGROUND_REMOVER = BackgroundRemover()
