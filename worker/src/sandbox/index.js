import { config } from '../config.js';
import { logger } from '../logger.js';
import { isDockerAvailable, runDockerSandbox } from './dockerDriver.js';
import { runInlineSandbox } from './inlineDriver.js';

export async function executeInSandbox({
  targetDir,
  sandboxMode = config.SANDBOX_MODE,
  sandboxImage = config.SANDBOX_IMAGE,
  timeoutMs = config.SANDBOX_TIMEOUT_MS
}) {
  if (sandboxMode === 'docker') {
    const available = await isDockerAvailable();
    if (!available) {
      logger.warn('Docker socket unavailable; falling back to inline sandbox');
      const result = await runInlineSandbox({ targetDir });
      return {
        ...result,
        fallbackDetail: 'sandbox: inline (docker unavailable)'
      };
    }

    try {
      const result = await runDockerSandbox({
        targetDir,
        image: sandboxImage,
        timeoutMs
      });
      return {
        ...result,
        fallbackDetail: null
      };
    } catch (err) {
      logger.warn({ err: err.message }, 'Docker sandbox execution failed; falling back to inline sandbox');
      const result = await runInlineSandbox({ targetDir });
      return {
        ...result,
        fallbackDetail: 'sandbox: inline (docker unavailable)'
      };
    }
  }

  const result = await runInlineSandbox({ targetDir });
  return {
    ...result,
    fallbackDetail: null
  };
}
