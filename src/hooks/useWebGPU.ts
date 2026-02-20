import { useEffect, useState } from 'react';
import type { WebGPUContext, WebGPUState } from '../types/webgpu';

/**
 * Hook to initialize WebGPU device and context
 */
export function useWebGPU(canvasRef: React.RefObject<HTMLCanvasElement | null>): {
    gpu: WebGPUContext | null;
    state: WebGPUState;
} {
    const [gpu, setGpu] = useState<WebGPUContext | null>(null);
    const [state, setState] = useState<WebGPUState>({
        isSupported: true,
        isInitialized: false,
        error: null,
    });

    useEffect(() => {
        const initWebGPU = async () => {
            // Check for WebGPU support
            if (!navigator.gpu) {
                setState({
                    isSupported: false,
                    isInitialized: false,
                    error: 'WebGPU is not supported in this browser',
                });
                return;
            }

            const canvas = canvasRef.current;
            if (!canvas) {
                setState((prev) => ({ ...prev, error: 'Canvas element not found' }));
                return;
            }

            try {
                // Request adapter
                const adapter = await navigator.gpu.requestAdapter({
                    powerPreference: 'high-performance',
                });

                if (!adapter) {
                    throw new Error('Failed to get GPU adapter');
                }

                // Request device
                const device = await adapter.requestDevice({
                    requiredFeatures: [],
                    requiredLimits: {},
                });

                // Handle device loss
                device.lost.then((info: GPUDeviceLostInfo) => {
                    console.error('WebGPU device lost:', info.message);
                    setState({
                        isSupported: true,
                        isInitialized: false,
                        error: `Device lost: ${info.message}`,
                    });
                });

                // Configure canvas context
                const context = canvas.getContext('webgpu');
                if (!context) {
                    throw new Error('Failed to get WebGPU context from canvas');
                }

                const format = navigator.gpu.getPreferredCanvasFormat();
                context.configure({
                    device,
                    format,
                    alphaMode: 'premultiplied',
                });

                setGpu({ device, context, format });
                setState({
                    isSupported: true,
                    isInitialized: true,
                    error: null,
                });
            } catch (err) {
                setState({
                    isSupported: true,
                    isInitialized: false,
                    error: err instanceof Error ? err.message : 'Unknown error initializing WebGPU',
                });
            }
        };

        initWebGPU();

        // Cleanup on unmount
        return () => {
            if (gpu?.device) {
                gpu.device.destroy();
            }
        };
    }, [canvasRef]);

    return { gpu, state };
}
