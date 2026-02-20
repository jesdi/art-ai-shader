import { useState, useCallback, useRef } from 'react';
import { WebGPUCanvas, PromptPanel } from './components';
import type { WebGPUCanvasHandle } from './components';
import { createFragmentShader, validateShaderCode } from './webgpu';
import './App.css';

function App() {
  // Current shader being rendered (only updated on successful compilation)
  const [fragmentShader, setFragmentShader] = useState(() => createFragmentShader(''));

  // Last successfully compiled code (for display and reference)
  const [lastSuccessfulCode, setLastSuccessfulCode] = useState('');

  // Current compilation error (null if no error)
  const [compilationError, setCompilationError] = useState<string | null>(null);

  const canvasRef = useRef<WebGPUCanvasHandle>(null);

  // Handle shader code changes - validates and only applies if successful
  const handleShaderCodeChange = useCallback(async (code: string) => {
    const device = canvasRef.current?.getDevice();

    if (!device) {
      // Can't validate without device - apply anyway during initialization
      const newShader = createFragmentShader(code);
      setFragmentShader(newShader);
      setLastSuccessfulCode(code);
      setCompilationError(null);
      return;
    }

    // Validate the shader before applying
    const fullShader = createFragmentShader(code);
    const result = await validateShaderCode(device, fullShader);

    if (result.success) {
      // Compilation successful - update shader and save as last successful
      setFragmentShader(fullShader);
      setLastSuccessfulCode(code);
      setCompilationError(null);
    } else {
      // Compilation failed - keep showing last successful shader, show error
      setCompilationError(result.errors.join('\n'));
      // Don't update fragmentShader - keep showing the last working one
    }
  }, []);

  // Validate shader for retry loop (returns result without applying)
  const handleValidateShader = useCallback(async (code: string) => {
    const device = canvasRef.current?.getDevice();
    if (!device) {
      // Can't validate without device - assume success to not block generation
      return { success: true, errors: [] };
    }

    // Build full shader to validate
    const fullShader = createFragmentShader(code);
    return validateShaderCode(device, fullShader);
  }, []);

  return (
    <div className="app">
      <header className="header">
        <h1>LLM Shader</h1>
        <p className="subtitle">WebGPU Shader Playground</p>
      </header>

      <main className="main">
        <PromptPanel
          onShaderCodeChange={handleShaderCodeChange}
          onValidateShader={handleValidateShader}
          compilationError={compilationError}
          lastSuccessfulCode={lastSuccessfulCode}
        />
        <WebGPUCanvas
          ref={canvasRef}
          width={800}
          height={600}
          fragmentShader={fragmentShader}
        />
      </main>
    </div>
  );
}

export default App;
