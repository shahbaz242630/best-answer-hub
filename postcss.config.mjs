import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

// Tailwind 3 runs as a plain PostCSS plugin: @astrojs/tailwind stops at Astro 5.
export default { plugins: [tailwindcss(), autoprefixer()] };
