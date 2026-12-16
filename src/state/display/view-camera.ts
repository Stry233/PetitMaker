
// The camera pose of each view as the editor hands it between views, sessions and the next
// installed map. A save writes the same fields through its own wire shape (`PersistedCamera`).

/** The 2D viewport's pan offset and zoom, as the viewport reports them, and its heading in radians
 *  (absent at the home heading). */
export interface View2dCamera { x: number; y: number; zoom: number; rotation?: number }

/** A pose for either view, each optional. */
export interface ViewCameras { view2d?: View2dCamera; view3d?: CameraAngle }

/** A saved 3D camera pose: azimuth and elevation in degrees, distance as a multiple of the scene's
 *  base distance, and the orbit target's X/Z offset from the scene centre. */
export interface CameraAngle { az: number; el: number; dist: number; tx?: number; tz?: number }

/** A world-space point — the three-free shape of THREE.Vector3, so the scene passes its camera and
 *  orbit-target vectors straight into the pose helpers (`view/map3d/camera/camera-pose.ts`). */
export interface WorldPoint { x: number; y: number; z: number }

/** What a live view of a map showed in part of its canvas, for a still of exactly that part from a
 *  scene of the same map: the camera's place and the point it looked at in world terms, the canvas's
 *  width over its height, and the part as shares of the canvas's width and height from its top left. */
export interface SeenView {
  eye: WorldPoint;
  target: WorldPoint;
  aspect: number;
  part: { x: number; y: number; w: number; h: number };
}
