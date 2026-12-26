
import '@testing-library/jest-dom';

if (globalThis.navigator) {
  Object.defineProperty(globalThis.navigator, 'userAgentData', {
    configurable: true,
    value: { mobile: false, brands: [{ brand: 'Google Chrome' }] },
  });
  Object.defineProperty(globalThis.navigator, 'userAgent', { configurable: true, value: 'Chrome/140.0' });
}
