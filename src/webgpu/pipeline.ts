import type { WebGPUContext, UniformData } from '../types/webgpu';

/**
 * Result of shader compilation validation
 */
export interface ShaderCompilationResult {
    success: boolean;
    errors: string[];
}

/**
 * Validates shader code by attempting to compile it
 * Returns compilation errors if any
 */
export async function validateShaderCode(
    device: GPUDevice,
    shaderCode: string
): Promise<ShaderCompilationResult> {
    try {
        const module = device.createShaderModule({ code: shaderCode });
        const compilationInfo = await module.getCompilationInfo();

        const errors = compilationInfo.messages
            .filter(msg => msg.type === 'error')
            .map(msg => {
                const location = msg.lineNum ? `Line ${msg.lineNum}:${msg.linePos}` : '';
                return `${location} ${msg.message}`.trim();
            });

        return {
            success: errors.length === 0,
            errors,
        };
    } catch (err) {
        return {
            success: false,
            errors: [err instanceof Error ? err.message : 'Unknown compilation error'],
        };
    }
}

/**
 * Creates the uniform buffer layout and bind group layout
 */
export function createUniformBuffer(device: GPUDevice): {
    buffer: GPUBuffer;
    bindGroupLayout: GPUBindGroupLayout;
    bindGroup: GPUBindGroup;
} {
    // Uniform buffer layout (WGSL std140-like alignment):
    //   Offset  0: time (f32)         = 4 bytes
    //   Offset  4: padding            = 4 bytes
    //   Offset  8: resolution (vec2f) = 8 bytes
    //   Offset 16: mouse (vec2f)      = 8 bytes
    //   Offset 24: padding            = 8 bytes  (align cameraPos to 16)
    //   Offset 32: cameraPos (vec3f)  = 12 bytes
    //   Offset 44: padding            = 4 bytes  (align cameraTarget to 16)
    //   Offset 48: cameraTarget (vec3f) = 12 bytes
    //   Offset 60: padding            = 4 bytes
    //   Total = 64 bytes
    const uniformBufferSize = 64;

    const buffer = device.createBuffer({
        size: uniformBufferSize,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const bindGroupLayout = device.createBindGroupLayout({
        entries: [
            {
                binding: 0,
                visibility: GPUShaderStage.FRAGMENT,
                buffer: { type: 'uniform' },
            },
        ],
    });

    const bindGroup = device.createBindGroup({
        layout: bindGroupLayout,
        entries: [
            {
                binding: 0,
                resource: { buffer },
            },
        ],
    });

    return { buffer, bindGroupLayout, bindGroup };
}

/**
 * Updates the uniform buffer with new data
 */
export function updateUniformBuffer(
    device: GPUDevice,
    buffer: GPUBuffer,
    data: UniformData
): void {
    const uniformData = new Float32Array([
        data.time,
        0, // padding
        data.resolution[0],
        data.resolution[1],
        data.mouse[0],
        data.mouse[1],
        0, // padding (align to 16 for vec3f)
        0, // padding
        data.cameraPos[0],
        data.cameraPos[1],
        data.cameraPos[2],
        0, // padding (align cameraTarget to 16)
        data.cameraTarget[0],
        data.cameraTarget[1],
        data.cameraTarget[2],
        0, // padding
    ]);

    device.queue.writeBuffer(buffer, 0, uniformData);
}

/**
 * Creates the render pipeline
 */
export function createRenderPipeline(
    device: GPUDevice,
    format: GPUTextureFormat,
    bindGroupLayout: GPUBindGroupLayout,
    vertexShader: string,
    fragmentShader: string
): GPURenderPipeline {
    const pipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: [bindGroupLayout],
    });

    const pipeline = device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
            module: device.createShaderModule({ code: vertexShader }),
            entryPoint: 'main',
        },
        fragment: {
            module: device.createShaderModule({ code: fragmentShader }),
            entryPoint: 'main',
            targets: [{ format }],
        },
        primitive: {
            topology: 'triangle-list',
        },
    });

    return pipeline;
}

/**
 * Renders a frame
 */
export function renderFrame(
    gpu: WebGPUContext,
    pipeline: GPURenderPipeline,
    bindGroup: GPUBindGroup
): void {
    const commandEncoder = gpu.device.createCommandEncoder();

    const textureView = gpu.context.getCurrentTexture().createView();

    const renderPassDescriptor: GPURenderPassDescriptor = {
        colorAttachments: [
            {
                view: textureView,
                clearValue: { r: 0, g: 0, b: 0, a: 1 },
                loadOp: 'clear',
                storeOp: 'store',
            },
        ],
    };

    const passEncoder = commandEncoder.beginRenderPass(renderPassDescriptor);
    passEncoder.setPipeline(pipeline);
    passEncoder.setBindGroup(0, bindGroup);
    passEncoder.draw(3); // Full-screen triangle
    passEncoder.end();

    gpu.device.queue.submit([commandEncoder.finish()]);
}
