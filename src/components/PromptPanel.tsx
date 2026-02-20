import { useState, useCallback, useRef } from 'react';
import './PromptPanel.css';

// ============================================
// CONFIGURATION
// ============================================
const LLM_ENDPOINT = '/api/llm/v1/chat/completions';
const MAX_RETRY_ATTEMPTS = 3;

// ============================================
// SYSTEM PROMPTS
// ============================================
const SYSTEM_PROMPT = `You are a WGSL raymarching scene generator. Generate ONLY the code that goes INSIDE the sceneSDF function body.

The function signature is: fn sceneSDF(p: vec3f) -> Material
There is already a variable: var mat: Material; (initialized to MAX_DIST, white color)
You must end by assigning to mat (it is returned automatically).

SCENE OBJECTS are created with: Material(distance, color_vec3f)
Colors use vec3f(R, G, B) with values 0.0-1.0

AVAILABLE SDF PRIMITIVES (return f32 distance):
- sdSphere(p: vec3f, radius: f32) -> f32
- sdBox(p: vec3f, size: vec3f) -> f32
- sdPlane(p: vec3f, normal: vec3f, height: f32) -> f32
- sdTorus(p: vec3f, t: vec2f) -> f32  // t.x = major radius, t.y = minor radius
- sdCylinder(p: vec3f, radius: f32, height: f32) -> f32
- sdCapsule(p: vec3f, a: vec3f, b: vec3f, radius: f32) -> f32

MATERIAL OPERATIONS (combine Material objects, preserving color):
- matUnion(a, b)            -> keeps closer surface with its color
- matSubtract(d1, d2)       -> cuts d1 out of d2
- matIntersect(a, b)        -> intersection
- matSmoothUnion(a, b, k)   -> smooth blend with color mix (k=0.1-0.5)

SCALAR OPERATIONS (still available for pure distance math):
- opUnion, opSubtract, opIntersect, opSmoothUnion, opRepeat, rotate2d

AVAILABLE UNIFORMS:
- uniforms.time: f32 (elapsed seconds, use for animation)
- uniforms.mouse: vec2f (0-1)
- uniforms.cameraPos: vec3f
- uniforms.cameraTarget: vec3f

COMMON COLORS:
- Red:    vec3f(0.9, 0.1, 0.1)
- Green:  vec3f(0.1, 0.8, 0.2)
- Blue:   vec3f(0.1, 0.3, 0.9)
- Yellow: vec3f(0.95, 0.85, 0.1)
- Orange: vec3f(0.95, 0.5, 0.05)
- Purple: vec3f(0.6, 0.1, 0.9)
- White:  vec3f(0.95, 0.95, 0.95)
- Grey floor: vec3f(0.4, 0.42, 0.45)

RULES:
1. Output ONLY WGSL code, no markdown, no explanations
2. Use Material(dist, color) to create objects
3. Use matUnion / matSmoothUnion to combine them into mat
4. Position objects: sdSphere(p - vec3f(x, y, z), r)

EXAMPLE - "red sphere and blue box on a grey floor":
let sphereDist = sdSphere(p - vec3f(0.0, 1.0, 0.0), 1.0);
let boxDist    = sdBox(p - vec3f(2.5, 0.5, 0.0), vec3f(0.5));
let planeDist  = sdPlane(p, vec3f(0.0, 1.0, 0.0), 0.0);
let sphere = Material(sphereDist, vec3f(0.9, 0.1, 0.1));
let box    = Material(boxDist,    vec3f(0.1, 0.3, 0.9));
let plane  = Material(planeDist,  vec3f(0.4, 0.42, 0.45));
mat = matUnion(matUnion(sphere, box), plane);

INCREMENTAL UPDATES:
- If provided with PREVIOUS CODE, modify it to fulfill the user request.
- Keep existing objects unless asked to remove or change them.
- Return the FULL updated function body.`;


const ERROR_FIX_PROMPT = `The previous WGSL code you generated has compilation errors. Please fix them.

COMPILATION ERRORS:
{errors}

PREVIOUS CODE:
{code}

Generate ONLY the corrected WGSL code. No markdown, no explanations. Just the fixed code.`;

// ============================================
// TYPES
// ============================================
interface PromptPanelProps {
    onShaderCodeChange: (code: string) => void;
    onValidateShader?: (code: string) => Promise<{ success: boolean; errors: string[] }>;
    compilationError?: string | null;
    lastSuccessfulCode?: string;
}

interface RetryState {
    attempt: number;
    maxAttempts: number;
    isRetrying: boolean;
    lastErrors: string[];
}

// ============================================
// COMPONENT
// ============================================
export function PromptPanel({
    onShaderCodeChange,
    onValidateShader,
    compilationError,
    lastSuccessfulCode,
}: PromptPanelProps) {
    const [prompt, setPrompt] = useState('');
    const [generatedCode, setGeneratedCode] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isStreaming, setIsStreaming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [retryState, setRetryState] = useState<RetryState>({
        attempt: 0,
        maxAttempts: MAX_RETRY_ATTEMPTS,
        isRetrying: false,
        lastErrors: [],
    });

    // Ref to track abort controller for cancelling streams
    const abortControllerRef = useRef<AbortController | null>(null);

    // Clean up markdown code blocks from LLM response
    const cleanCode = (code: string): string => {
        return code
            .replace(/^```(?:wgsl)?\n?/gm, '')
            .replace(/```$/gm, '')
            .trim();
    };

    // Parse SSE data from streaming response
    const parseSSEData = (line: string): string | null => {
        if (line.startsWith('data: ')) {
            const data = line.slice(6);
            if (data === '[DONE]') return null;
            try {
                const parsed = JSON.parse(data);
                return parsed.choices?.[0]?.delta?.content || '';
            } catch {
                return null;
            }
        }
        return null;
    };

    // Streaming LLM API call
    const callLLMStreaming = async (
        messages: Array<{ role: string; content: string }>,
        onToken: (token: string, fullText: string) => void
    ): Promise<string> => {
        // Cancel any existing request
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
        }
        abortControllerRef.current = new AbortController();

        const response = await fetch(LLM_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'qwen2.5',
                messages,
                temperature: 0.7,
                max_tokens: 512,
                stream: true, // Enable streaming
            }),
            signal: abortControllerRef.current.signal,
        });

        if (!response.ok) {
            throw new Error(`LLM request failed: ${response.status} ${response.statusText}`);
        }

        if (!response.body) {
            throw new Error('No response body for streaming');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let fullText = '';
        let buffer = '';

        setIsStreaming(true);

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });

                // Process complete lines from buffer
                const lines = buffer.split('\n');
                buffer = lines.pop() || ''; // Keep incomplete line in buffer

                for (const line of lines) {
                    const trimmedLine = line.trim();
                    if (!trimmedLine) continue;

                    const token = parseSSEData(trimmedLine);
                    if (token) {
                        fullText += token;
                        onToken(token, fullText);
                    }
                }
            }

            // Process any remaining data in buffer
            if (buffer.trim()) {
                const token = parseSSEData(buffer.trim());
                if (token) {
                    fullText += token;
                    onToken(token, fullText);
                }
            }
        } finally {
            setIsStreaming(false);
        }

        return fullText;
    };

    // Non-streaming fallback (for retries or if streaming fails)
    const callLLM = async (messages: Array<{ role: string; content: string }>): Promise<string> => {
        const response = await fetch(LLM_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'qwen2.5',
                messages,
                temperature: 0.7,
                max_tokens: 512,
                stream: false,
            }),
        });

        if (!response.ok) {
            throw new Error(`LLM request failed: ${response.status} ${response.statusText}`);
        }

        const data = await response.json();
        return data.choices?.[0]?.message?.content?.trim() || '';
    };

    // Main generation with streaming and self-healing retry loop
    const generateWithRetry = useCallback(async (
        userPrompt: string,
        previousCode: string = '',
        errors: string[] = [],
        attempt: number = 1
    ): Promise<{ code: string; success: boolean; finalErrors: string[] }> => {
        // Update retry state for UI feedback
        setRetryState({
            attempt,
            maxAttempts: MAX_RETRY_ATTEMPTS,
            isRetrying: attempt > 1,
            lastErrors: errors,
        });

        // Build messages based on whether this is initial or retry
        let messages: Array<{ role: string; content: string }>;

        if (attempt === 1) {
            if (generatedCode) {
                // Incremental update: modify existing scene
                messages = [
                    { role: 'system', content: SYSTEM_PROMPT },
                    {
                        role: 'user',
                        content: `Here is the current scene code:\n\n${generatedCode}\n\nUSER REQUEST: ${userPrompt}\n\nModify the scene to fulfill the request. Return the FULL updated code.`
                    },
                ];
            } else {
                // Fresh generation
                messages = [
                    { role: 'system', content: SYSTEM_PROMPT },
                    { role: 'user', content: userPrompt },
                ];
            }
        } else {
            // Retry with error context
            const errorFixContent = ERROR_FIX_PROMPT
                .replace('{errors}', errors.join('\n'))
                .replace('{code}', previousCode);

            messages = [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: userPrompt }, // Original prompt context
                { role: 'assistant', content: previousCode }, // usage of previous attempt
                { role: 'user', content: errorFixContent },
            ];
        }

        let rawCode: string;

        // Use streaming for initial request, non-streaming for retries
        if (attempt === 1) {
            rawCode = await callLLMStreaming(messages, (_token, fullText) => {
                const cleanedPartial = cleanCode(fullText);
                setGeneratedCode(cleanedPartial);
                // Update shader in real-time (may cause flicker but gives immediate feedback)
                onShaderCodeChange(cleanedPartial);
            });
        } else {
            rawCode = await callLLM(messages);
        }

        const cleanedCode = cleanCode(rawCode);
        setGeneratedCode(cleanedCode);
        onShaderCodeChange(cleanedCode);

        // Validate shader if validator provided
        if (onValidateShader) {
            const validationResult = await onValidateShader(cleanedCode);

            if (!validationResult.success) {
                // Shader compilation failed
                if (attempt < MAX_RETRY_ATTEMPTS) {
                    // Retry with error feedback
                    return generateWithRetry(
                        userPrompt,
                        cleanedCode,
                        validationResult.errors,
                        attempt + 1
                    );
                } else {
                    // Max retries reached
                    return {
                        code: cleanedCode,
                        success: false,
                        finalErrors: validationResult.errors,
                    };
                }
            }
        }

        // Success or no validator
        return { code: cleanedCode, success: true, finalErrors: [] };
    }, [onShaderCodeChange, onValidateShader, generatedCode]);

    // Handle form submission
    const handleSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        setIsLoading(true);
        setError(null);
        // Do NOT clear generatedCode here, as we want to keep it for incremental updates
        // setGeneratedCode(''); 
        setRetryState({ attempt: 0, maxAttempts: MAX_RETRY_ATTEMPTS, isRetrying: false, lastErrors: [] });

        try {
            const result = await generateWithRetry(prompt);

            if (!result.success && result.finalErrors.length > 0) {
                setError(`Shader compilation failed after ${MAX_RETRY_ATTEMPTS} attempts:\n${result.finalErrors.join('\n')}`);
            }
            // Clear prompt on success for next command
            if (result.success) {
                setPrompt('');
            }
        } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') {
                // Request was cancelled, don't show error
                return;
            }
            const message = err instanceof Error ? err.message : 'Failed to generate shader';
            setError(message);
            console.error('LLM error:', err);
        } finally {
            setIsLoading(false);
            setRetryState(prev => ({ ...prev, isRetrying: false }));
        }
    }, [prompt, generateWithRetry]);

    // Handle manual code changes
    const handleCodeChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const newCode = e.target.value;
        setGeneratedCode(newCode);
        onShaderCodeChange(newCode);
    }, [onShaderCodeChange]);

    // Cancel ongoing generation
    const handleCancel = useCallback(() => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        setIsLoading(false);
        setIsStreaming(false);
    }, []);

    // Render streaming/retry status message
    const renderStatus = () => {
        if (isStreaming) {
            return (
                <div className="streaming-status">
                    <div className="streaming-indicator" />
                    <span>Generating shader...</span>
                </div>
            );
        }

        if (retryState.isRetrying) {
            return (
                <div className="retry-status">
                    <div className="retry-spinner" />
                    <span>
                        Fixing shader errors... (Attempt {retryState.attempt}/{retryState.maxAttempts})
                    </span>
                </div>
            );
        }

        return null;
    };

    return (
        <div className="prompt-panel">
            <h2>Shader Prompt</h2>

            <form onSubmit={handleSubmit} className="prompt-form">
                <textarea
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="Describe the shader effect you want to create... (e.g. 'Add a red sphere')"
                    className="prompt-input"
                    rows={4}
                    disabled={isLoading}
                />
                <div className="button-row">
                    <button
                        type="submit"
                        className="submit-button"
                        disabled={isLoading || !prompt.trim()}
                    >
                        {isLoading ? (isStreaming ? 'Streaming...' : 'Fixing...') : 'Generate Shader'}
                    </button>
                    {isLoading && (
                        <button
                            type="button"
                            className="cancel-button"
                            onClick={handleCancel}
                        >
                            Cancel
                        </button>
                    )}
                </div>
            </form>

            {renderStatus()}

            {retryState.lastErrors.length > 0 && retryState.isRetrying && (
                <div className="retry-errors">
                    <strong>Compilation errors being fixed:</strong>
                    <ul>
                        {retryState.lastErrors.slice(0, 3).map((err, i) => (
                            <li key={i}>{err}</li>
                        ))}
                    </ul>
                </div>
            )}

            {compilationError && !retryState.isRetrying && !isLoading && (
                <div className="compilation-error">
                    <div className="compilation-error-header">
                        <strong>⚠️ Compilation Error</strong>
                        {lastSuccessfulCode && (
                            <span className="fallback-badge">Showing last working shader</span>
                        )}
                    </div>
                    <pre className="compilation-error-details">{compilationError}</pre>
                </div>
            )}

            {error && (
                <div className="error-message">
                    <strong>Error:</strong> {error}
                </div>
            )}

            <div className="code-section">
                <h3>
                    Generated WGSL Code
                    {isStreaming && <span className="live-badge">LIVE</span>}
                </h3>
                <textarea
                    value={generatedCode}
                    onChange={handleCodeChange}
                    placeholder="// LLM-generated shader code will appear here..."
                    className={`code-editor ${isStreaming ? 'streaming' : ''}`}
                    rows={10}
                    spellCheck={false}
                    disabled={isStreaming}
                />
                <p className="hint">
                    Edit the code above to hot-reload the shader
                </p>
            </div>

            <div className="docs-section">
                <h3>SDF Primitives</h3>
                <ul>
                    <li><code>sdSphere(p, r)</code></li>
                    <li><code>sdBox(p, size)</code></li>
                    <li><code>sdTorus(p, t)</code></li>
                    <li><code>sdPlane(p, n, h)</code></li>
                </ul>
                <h3>Operations</h3>
                <ul>
                    <li><code>opUnion</code> / <code>opSmoothUnion</code></li>
                    <li><code>opSubtract</code> / <code>opIntersect</code></li>
                </ul>
            </div>
        </div>
    );
}
