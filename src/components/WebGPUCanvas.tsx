import { useRef, useEffect, useState, useCallback, forwardRef, useImperativeHandle } from 'react';
import { useWebGPU } from '../hooks/useWebGPU';
import {
    createUniformBuffer,
    updateUniformBuffer,
    createRenderPipeline,
    renderFrame
} from '../webgpu/pipeline';
import { defaultVertexShader, defaultFragmentShader } from '../webgpu/shaders';
import { CameraControls } from '../webgpu/CameraControls';
import type { UniformData } from '../types/webgpu';
import './WebGPUCanvas.css';

export interface WebGPUCanvasHandle {
    getDevice: () => GPUDevice | null;
}

interface WebGPUCanvasProps {
    width?: number;
    height?: number;
    vertexShader?: string;
    fragmentShader?: string;
}

export const WebGPUCanvas = forwardRef<WebGPUCanvasHandle, WebGPUCanvasProps>(
    function WebGPUCanvas({
        width = 800,
        height = 600,
        vertexShader = defaultVertexShader,
        fragmentShader = defaultFragmentShader,
    }, ref) {
        const canvasRef = useRef<HTMLCanvasElement>(null);
        const { gpu, state } = useWebGPU(canvasRef);

        // Expose device for external validation
        useImperativeHandle(ref, () => ({
            getDevice: () => gpu?.device ?? null,
        }), [gpu]);

        const pipelineRef = useRef<GPURenderPipeline | null>(null);
        const uniformBufferRef = useRef<GPUBuffer | null>(null);
        const bindGroupRef = useRef<GPUBindGroup | null>(null);
        const animationFrameRef = useRef<number>(0);
        const startTimeRef = useRef<number>(performance.now());
        const cameraControlsRef = useRef<CameraControls | null>(null);

        const [mousePos, setMousePos] = useState<[number, number]>([0, 0]);

        // Handle mouse movement for shader uniforms.mouse
        const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
            const canvas = canvasRef.current;
            if (!canvas) return;

            const rect = canvas.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width;
            const y = 1 - (e.clientY - rect.top) / rect.height; // Flip Y
            setMousePos([x, y]);
        }, []);

        // Initialize camera controls when canvas is available
        useEffect(() => {
            const canvas = canvasRef.current;
            if (!canvas) return;

            cameraControlsRef.current = new CameraControls(canvas);

            return () => {
                if (cameraControlsRef.current && canvas) {
                    cameraControlsRef.current.dispose(canvas);
                    cameraControlsRef.current = null;
                }
            };
        }, []);

        // Initialize pipeline when GPU is ready
        useEffect(() => {
            if (!gpu) return;

            try {
                const { buffer, bindGroupLayout, bindGroup } = createUniformBuffer(gpu.device);
                uniformBufferRef.current = buffer;
                bindGroupRef.current = bindGroup;

                const pipeline = createRenderPipeline(
                    gpu.device,
                    gpu.format,
                    bindGroupLayout,
                    vertexShader,
                    fragmentShader
                );
                pipelineRef.current = pipeline;
            } catch (err) {
                console.error('Failed to create pipeline:', err);
            }
        }, [gpu, vertexShader, fragmentShader]);

        // Render loop
        useEffect(() => {
            if (!gpu || !pipelineRef.current || !uniformBufferRef.current || !bindGroupRef.current) {
                return;
            }

            const render = () => {
                const time = (performance.now() - startTimeRef.current) / 1000;

                // Update camera controls (handles auto-rotation)
                const camera = cameraControlsRef.current;
                if (camera) {
                    camera.update(time);
                }

                const cameraPos = camera?.getCameraPosition() ?? [4, 2, 4];
                const cameraTarget = camera?.getCameraTarget() ?? [0, 0.5, 0];

                const uniformData: UniformData = {
                    time,
                    resolution: [width, height],
                    mouse: mousePos,
                    cameraPos,
                    cameraTarget,
                };

                updateUniformBuffer(gpu.device, uniformBufferRef.current!, uniformData);
                renderFrame(gpu, pipelineRef.current!, bindGroupRef.current!);

                animationFrameRef.current = requestAnimationFrame(render);
            };

            render();

            return () => {
                if (animationFrameRef.current) {
                    cancelAnimationFrame(animationFrameRef.current);
                }
            };
        }, [gpu, width, height, mousePos]);

        if (!state.isSupported) {
            return (
                <div className="webgpu-error">
                    <h2>WebGPU Not Supported</h2>
                    <p>{state.error}</p>
                    <p>Please use a browser that supports WebGPU (Chrome 113+, Edge 113+, or Firefox Nightly).</p>
                </div>
            );
        }

        if (state.error) {
            return (
                <div className="webgpu-error">
                    <h2>WebGPU Error</h2>
                    <p>{state.error}</p>
                </div>
            );
        }

        return (
            <div className="webgpu-container">
                <canvas
                    ref={canvasRef}
                    width={width}
                    height={height}
                    onMouseMove={handleMouseMove}
                    className="webgpu-canvas"
                />
                {!state.isInitialized && (
                    <div className="webgpu-loading">
                        <div className="loading-spinner" />
                        <p>Initializing WebGPU...</p>
                    </div>
                )}
            </div>
        );
    }
);
