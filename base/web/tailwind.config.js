import preset, { content } from 'frappe-ui/tailwind';

// Paths are relative to the project root, where every npm script runs.
export default { presets: [preset], content: [...content, './base/web/**/*.{html,vue,js}', './modules/*/web/**/*.{vue,js}'] };
