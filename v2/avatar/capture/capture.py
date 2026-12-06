import sys, json, cv2, numpy as np, mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
src, out = sys.argv[1], sys.argv[2]
pose = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
    base_options=BaseOptions(model_asset_path='pose_landmarker_heavy.task'), running_mode=vision.RunningMode.VIDEO, num_poses=1))
hands = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
    base_options=BaseOptions(model_asset_path='hand_landmarker.task'), running_mode=vision.RunningMode.VIDEO, num_hands=2,
    min_hand_detection_confidence=0.3, min_hand_presence_confidence=0.3, min_tracking_confidence=0.3))
cap = cv2.VideoCapture(src); fps = cap.get(cv2.CAP_PROP_FPS) or 25; frames = []; i = 0
W = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)); H = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
while True:
    ok, img = cap.read()
    if not ok: break
    ts = int(i * 1000 / fps); rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    im = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
    p = pose.detect_for_video(im, ts); h = hands.detect_for_video(im, ts)
    fr = {'t': ts / 1000}
    if p.pose_landmarks:
        fr['pose2d'] = [[l.x, l.y, l.z, l.visibility] for l in p.pose_landmarks[0]]
        fr['pose3d'] = [[l.x, l.y, l.z] for l in p.pose_world_landmarks[0]]
    fr['hands'] = []
    for k, lm in enumerate(h.hand_landmarks):
        side = h.handedness[k][0].category_name  # « Left » / « Right » tels que vus sur l'image
        fr['hands'].append({'cote_image': side, 'score': h.handedness[k][0].score,
                            'pts2d': [[l.x, l.y, l.z] for l in lm], 'pts3d': [[l.x, l.y, l.z] for l in h.hand_world_landmarks[k]]})
    frames.append(fr); i += 1
json.dump({'fps': fps, 'w': W, 'h': H, 'frames': frames}, open(out, 'w'))
n = len(frames); print(n, 'images ;', sum('pose3d' in f for f in frames), 'avec corps ;',
      sum(len(f['hands']) == 2 for f in frames), 'avec 2 mains ;', sum(len(f['hands']) == 1 for f in frames), 'avec 1 main')
