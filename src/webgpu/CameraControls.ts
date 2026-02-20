/**
 * CameraControls - Handles mouse-based camera interaction
 * 
 * Controls:
 * - Scroll: Zoom in/out (changes distance from target)
 * - Left click + drag: Orbit (rotate camera around target)
 * - Click (without drag): Stop auto-rotation
 */

export interface CameraState {
    /** Spherical coordinate: azimuth angle in radians */
    theta: number;
    /** Spherical coordinate: elevation angle in radians */
    phi: number;
    /** Distance from target */
    distance: number;
    /** Camera look-at target */
    target: [number, number, number];
    /** Whether auto-rotation is active */
    autoRotate: boolean;
}

export class CameraControls {
    private theta: number;
    private phi: number;
    private distance: number;
    private target: [number, number, number];
    private autoRotate: boolean;

    // Interaction state
    private isDragging = false;
    private lastMouseX = 0;
    private lastMouseY = 0;
    private hasMoved = false;

    // Sensitivity
    private readonly orbitSpeed = 0.005;
    private readonly zoomSpeed = 0.1;
    private readonly minDistance = 1.0;
    private readonly maxDistance = 50.0;
    private readonly minPhi = 0.05;              // Prevent flipping at poles
    private readonly maxPhi = Math.PI - 0.05;

    // Bound handlers (for cleanup)
    private boundOnMouseDown: (e: MouseEvent) => void;
    private boundOnMouseMove: (e: MouseEvent) => void;
    private boundOnMouseUp: (e: MouseEvent) => void;
    private boundOnWheel: (e: WheelEvent) => void;
    private boundOnContextMenu: (e: Event) => void;

    constructor(canvas: HTMLCanvasElement, initialState?: Partial<CameraState>) {
        this.theta = initialState?.theta ?? 0;
        this.phi = initialState?.phi ?? Math.PI / 4;  // 45° elevation
        this.distance = initialState?.distance ?? 6.0;
        this.target = initialState?.target ?? [0, 0.5, 0];
        this.autoRotate = initialState?.autoRotate ?? true;

        // Bind handlers
        this.boundOnMouseDown = this.onMouseDown.bind(this);
        this.boundOnMouseMove = this.onMouseMove.bind(this);
        this.boundOnMouseUp = this.onMouseUp.bind(this);
        this.boundOnWheel = this.onWheel.bind(this);
        this.boundOnContextMenu = (e: Event) => e.preventDefault();

        // Attach to canvas
        canvas.addEventListener('mousedown', this.boundOnMouseDown);
        window.addEventListener('mousemove', this.boundOnMouseMove);
        window.addEventListener('mouseup', this.boundOnMouseUp);
        canvas.addEventListener('wheel', this.boundOnWheel, { passive: false });
        canvas.addEventListener('contextmenu', this.boundOnContextMenu);
    }

    /** Remove all event listeners */
    dispose(canvas: HTMLCanvasElement): void {
        canvas.removeEventListener('mousedown', this.boundOnMouseDown);
        window.removeEventListener('mousemove', this.boundOnMouseMove);
        window.removeEventListener('mouseup', this.boundOnMouseUp);
        canvas.removeEventListener('wheel', this.boundOnWheel);
        canvas.removeEventListener('contextmenu', this.boundOnContextMenu);
    }

    // ==========================================
    // Event Handlers
    // ==========================================

    private onMouseDown(e: MouseEvent): void {
        this.isDragging = true;
        this.hasMoved = false;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
    }

    private onMouseMove(e: MouseEvent): void {
        if (!this.isDragging) return;

        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;

        // Only count as "moved" if we've dragged more than a few pixels
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
            this.hasMoved = true;
        }

        // Orbit: left-click drag
        if (e.buttons & 1) {
            this.theta -= dx * this.orbitSpeed;
            this.phi = Math.max(this.minPhi, Math.min(this.maxPhi, this.phi + dy * this.orbitSpeed));
            this.autoRotate = false; // Stop auto-rotation on interaction
        }

        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
    }

    private onMouseUp(_e: MouseEvent): void {
        // If user clicked without dragging, toggle auto-rotation off
        if (!this.hasMoved && this.isDragging) {
            this.autoRotate = !this.autoRotate;
        }
        this.isDragging = false;
    }

    private onWheel(e: WheelEvent): void {
        e.preventDefault();
        const delta = e.deltaY > 0 ? 1 : -1;
        this.distance = Math.max(
            this.minDistance,
            Math.min(this.maxDistance, this.distance * (1 + delta * this.zoomSpeed))
        );
    }

    // ==========================================
    // Update & Getters
    // ==========================================

    /** Call once per frame to update auto-rotation */
    update(time: number): void {
        if (this.autoRotate) {
            this.theta = time * 0.3; // Matches original rotation speed
        }
    }

    /** Get camera position in world space (spherical → Cartesian) */
    getCameraPosition(): [number, number, number] {
        const x = this.target[0] + this.distance * Math.sin(this.phi) * Math.sin(this.theta);
        const y = this.target[1] + this.distance * Math.cos(this.phi);
        const z = this.target[2] + this.distance * Math.sin(this.phi) * Math.cos(this.theta);
        return [x, y, z];
    }

    /** Get camera target */
    getCameraTarget(): [number, number, number] {
        return [...this.target];
    }

    /** Get current state (for debugging or serialization) */
    getState(): CameraState {
        return {
            theta: this.theta,
            phi: this.phi,
            distance: this.distance,
            target: [...this.target],
            autoRotate: this.autoRotate,
        };
    }
}
