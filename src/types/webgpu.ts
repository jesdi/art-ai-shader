/**
 * WebGPU type definitions and interfaces
 */

export interface WebGPUContext {
    device: GPUDevice;
    context: GPUCanvasContext;
    format: GPUTextureFormat;
}

export interface UniformData {
    time: number;
    resolution: [number, number];
    mouse: [number, number];
    cameraPos: [number, number, number];
    cameraTarget: [number, number, number];
}

export interface PipelineConfig {
    vertexShader: string;
    fragmentShader: string;
    uniformData: UniformData;
}

export interface WebGPUState {
    isSupported: boolean;
    isInitialized: boolean;
    error: string | null;
}
